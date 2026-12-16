import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  insertObject,
  LOCAL_ORIGIN,
  objectFromMap,
  type DocumentSession,
} from "../../document";
import { block, ade, canonical, current } from "../model";
import { gameProject } from "../template";
import { compareVersion, projectMerge, merge } from "./merge";
import { branch, capture, checkpoint, historyContent } from "./snapshots";
import { remapObjects } from "../../importExport";

function fixture() {
  const doc = new Y.Doc(),
    objects = doc.getMap<Y.Map<unknown>>("objects");
  const all = gameProject();
  const history = block("history", 300, 990, 9);
  const hidden = {
    ...all[0],
    id: "secret",
    text: "private test marker",
    data: { private: true },
  };
  for (const item of [...all, history, hidden]) insertObject(doc, item);
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  const session = {
    doc,
    objects,
    undoManager,
    auth: { user: { id: "a" } },
    editable: true,
    personal: true,
    transact: (f: () => void) => doc.transact(f, LOCAL_ORIGIN),
    snapshot: () => ({
      objects: [...objects.values()].map(objectFromMap),
      connection: "online",
    }),
  } as unknown as DocumentSession;
  return { session, all, history, hidden };
}
describe("ADE history", () => {
  it("excludes protected sources and captures the linked entry and table for each independent game branch", async () => {
    const { session, all, history, hidden } = fixture();
    const objects = session.snapshot().objects;
    expect(canonical(capture(objects))).not.toContain(hidden.text);
    expect(() => capture(objects, [hidden.id])).toThrow();
    const point = await checkpoint(session, history, undefined, "버전 1", [
      all[3].id,
    ]);
    const item = current(session, point);
    const content = await historyContent(session, item);
    expect(content.map((o) => o.id)).toEqual(
      expect.arrayContaining([all[1].id, all[3].id, all[5].id]),
    );
    const copies = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const id = await branch(session, item, "실험 " + i, history.id);
      const refs = new Map(
        ade(current(session, id))!.pairs as [string, string][],
      );
      const game = ade(current(session, refs.get(all[3].id)!))!;
      expect(game.sourceId).toBe(refs.get(all[1].id));
      expect(game.entryId).toBe(refs.get(all[5].id));
      copies.add(String(game.entryId));
    }
    expect(copies.size).toBe(5);
    const payload = ade(item)!.payload as { content: string };
    payload.content += " ";
    await expect(historyContent(session, item)).rejects.toThrow(/해시/);
  });
  it("round-trips local dependencies through a copied workflow without rewriting evidence, labels or grants", () => {
    const input = block("parameter", 0, 0, 1),
      wf = block("workflow", 350, 0, 2);
    const params = { responseId: input.id, contains: input.id };
    Object.assign(ade(wf)!, {
      runs: { old: { state: "waiting" } },
      config: params,
      payload: { sourceId: input.id },
      definition: {
        namespace: "workanything.ade.program.v1",
        root: wf.id,
        nodes: [
          { id: input.id, params },
          { id: wf.id, params },
        ],
        wires: [{ from: input.id, to: wf.id }],
      },
    });
    const map = new Map<string, string>();
    const [copy, candidate] = remapObjects([input, wf], 0, map);
    expect(ade(candidate)?.runs).toBeUndefined();
    expect(ade(candidate)?.config).toEqual({
      responseId: copy.id,
      contains: input.id,
    });
    expect(ade(candidate)?.payload).toEqual({ sourceId: input.id });
    const reverse = new Map([...map].map(([a, b]) => [b, a]));
    const change = compareVersion(wf, candidate, wf, reverse);
    expect(change.deltas).toHaveLength(0);
    const definition = ade(candidate)!.definition as {
      nodes: { params: { contains: string } }[];
    };
    definition.nodes[0].params.contains = "land";
    const edited = compareVersion(wf, candidate, wf, reverse);
    expect(edited.deltas).toHaveLength(1);
    const accepted = projectMerge(
      edited,
      edited.deltas.map((i) => i.key),
    );
    expect(ade(accepted)?.definition).toMatchObject({
      nodes: [
        { id: input.id, params: { contains: "land", responseId: input.id } },
        { id: wf.id },
      ],
    });
    expect(ade(accepted)?.runs).toEqual(ade(wf)?.runs);
  });
  it("uses independent code hunks, keeps collaborator fields and refuses overlapping text", () => {
    const { all } = fixture();
    const a = {
      ...all[5],
      text: Array.from({ length: 25 }, (_, i) => "line " + i + "\n").join(""),
    };
    const next = {
      ...a,
      text: a.text.replace("line 2\n", "part A\n").replace("line 19", "part B"),
    };
    const live = { ...a, title: "동료가 변경", text: a.text + "new line\n" };
    const c = compareVersion(a, next, live);
    expect(c.deltas.length).toBe(2);
    const accepted = projectMerge(c, ["text.0"]);
    expect(accepted.text).toContain("part A");
    expect(accepted.text).not.toContain("part B");
    expect(accepted.text).toContain("new line");
    expect(accepted.title).toBe(live.title);
    const conflict = compareVersion(a, next, {
      ...a,
      text: a.text.replace("line 2\n", "edit C\n"),
    });
    expect(conflict.deltas[0].conflict).toBe(true);
    expect(() => projectMerge(conflict, ["text.0"])).toThrow(/충돌/);
  });
  it("protects review, locks, metadata, scoped atomic restore and one local undo", async () => {
    const { session, history, all } = fixture();
    const original = current(session, all[0].id);
    const next = {
      ...original,
      title: "새 기획",
      data: {
        ...original.data,
        locked: true,
        review: { token: "never" },
        private: true,
      },
    };
    const c = compareVersion(original, next, original);
    expect(c.deltas.map((d) => d.path)).toEqual([["title"]]);
    await merge(
      session,
      history,
      undefined,
      [{ comparison: c, fields: [c.deltas[0].key], force: false }],
      "원본 복원",
      true,
    );
    expect(current(session, original.id).title).toBe(next.title);
    expect(current(session, original.id).data).toEqual(original.data);
    session.undoManager.undo();
    expect(current(session, original.id)).toEqual(original);
    session.objects.get(original.id)!.set("title", "another user");
    await expect(
      merge(
        session,
        history,
        undefined,
        [{ comparison: c, fields: [c.deltas[0].key], force: false }],
        "stale",
        true,
      ),
    ).rejects.toThrow(/원본/);
    expect(current(session, original.id).title).toBe("another user");
  });
});
