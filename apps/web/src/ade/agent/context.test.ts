import { describe, expect, it } from "vitest";
import { ade, canonical, link, sha256 } from "../model";
import { gameProject } from "../template";
import {
  candidates,
  selectedInputs,
  prepare,
  receipt,
  response,
  sourceKey,
  type ContextOptions,
  type Rights,
  type Settings,
} from "./context";
import { tablePatch } from "../edits";
import type { TableData } from "../../dataObjects";

const settings: Settings = {
  role: "분석",
  model: "Qwen",
  goal: "승률",
  criteria: "시드",
  instructions: "",
  memory: "",
  skills: "",
  minutes: 10,
  budget: 1,
};
const allow: Rights = { read: true, send: true, write: false, execute: false };
function setup() {
  const objects = gameProject(),
    [plan, table, agent, game] = objects;
  const hidden = {
    ...plan,
    id: "secret",
    title: "비공개",
    text: "private control sample",
    data: { private: true },
  };
  const section = { ...plan, id: "section", kind: "section" };
  plan.parentId = section.id;
  hidden.parentId = section.id;
  plan.data = {
    deviceSession: "never forward",
    review: { comments: { sensitive: "private comment" } },
  };
  objects.push(
    hidden,
    section,
    link(plan, table, "derived"),
    link(game, plan, "reference"),
  );
  const sources = [
    { canvas: "one", objects },
    {
      canvas: "two",
      objects: [{ ...plan, parentId: undefined, text: "다른 문서" }],
    },
  ];
  const options: ContextOptions = {
    scope: "selection",
    anchors: [plan.id, table.id],
    direction: "both",
    canvas: "one",
    depth: 1,
  };
  const grants = new Map(
    options.anchors.map((id) => [sourceKey("one", id), allow]),
  );
  return {
    objects,
    hidden,
    plan,
    table,
    game,
    agent,
    options,
    grants,
    sources,
  };
}
describe("ADE external boundary", () => {
  it("uses the same CSV as the game and never includes metadata, parents, hidden or adjacent notes", async () => {
    const s = setup();
    const ctx = selectedInputs(s.sources, s.options, s.grants);
    expect(ctx.inputs).toHaveLength(2);
    expect(ctx.inputs[1].text).toContain("1200");
    expect(ctx.edges).toHaveLength(1);
    const request = await prepare(s.agent.id, s.options, settings, ctx, 100);
    expect(canonical(request)).not.toMatch(
      /never forward|private|다른 문서|section|secret/,
    );
    expect(request.inputs[0].digest).toEqual(await sha256(s.plan.text));
    expect(ade(s.game)?.sourceId).toBe(s.table.id);
    expect(() => selectedInputs(s.sources, s.options, new Map())).toThrow();
    s.grants.set(sourceKey("one", s.hidden.id), allow);
    expect(() => selectedInputs(s.sources, s.options, s.grants)).toThrow(
      /변경/,
    );
  });
  it("distinguishes frame membership, cycles, direction, history and project-wide ID collisions", () => {
    const s = setup();
    const available = (patch: Partial<ContextOptions>) =>
      candidates(s.sources, { ...s.options, ...patch })
        .filter((c) => c.available)
        .map((c) => c.object.id);
    expect(available({ scope: "frame", anchors: ["section"] })).toEqual([
      s.plan.id,
    ]);
    expect(
      available({
        scope: "connected",
        anchors: [s.plan.id],
        direction: "down",
      }),
    ).toEqual([s.plan.id, s.table.id]);
    expect(
      available({ scope: "connected", anchors: [s.plan.id], direction: "up" }),
    ).toEqual([s.plan.id, s.game.id]);
    expect(
      available({
        scope: "connected",
        anchors: [s.plan.id],
        direction: "down",
        depth: 16,
      }),
    ).toEqual([s.plan.id, s.table.id, s.game.id]);
    const entry = s.objects.find((o) => o.kind === "code")!;
    expect(available({ scope: "canvas" })).toEqual([
      s.plan.id,
      s.table.id,
      s.game.id,
      entry.id,
    ]);
    expect(available({ scope: "project" })).toEqual([
      s.plan.id,
      s.table.id,
      s.game.id,
      entry.id,
      s.plan.id,
    ]);
    s.objects.push({ ...s.plan, id: "decision", kind: "decision" });
    expect(available({ scope: "history" })).toEqual(["decision"]);
    s.objects.find((o) => o.id === "section")!.data.private = true;
    expect(available({ scope: "frame", anchors: ["section"] })).toEqual([]);
  });
  it("excludes private connections and files whose IDE ancestor or project cannot be shared", async () => {
    const s = setup();
    const wire = s.objects.find(
      (o) => o.data.fromId === s.plan.id && o.data.toId === s.table.id,
    )!;
    wire.data.private = true;
    expect(selectedInputs(s.sources, s.options, s.grants).edges).toEqual([]);
    const opt: ContextOptions = {
      ...s.options,
      scope: "connected",
      anchors: [s.plan.id],
      direction: "down",
    };
    expect(
      candidates(s.sources, opt)
        .filter((row) => row.available)
        .map((row) => row.object.id),
    ).toEqual([s.plan.id]);
    const project = {
      ...s.plan,
      id: "repo",
      kind: "ide-project",
      data: {},
      parentId: "section",
    };
    const file = {
      ...s.plan,
      id: "child",
      kind: "ide-file",
      parentId: undefined,
      data: {
        ideFile: { path: "lib/api.ts", encoding: "utf-8", projectId: "repo" },
      },
    };
    s.objects.push(file);
    const allowed = () =>
      candidates(s.sources, { ...s.options, scope: "canvas" }).some(
        (row) => row.object === file && row.available,
      );
    expect(allowed()).toBe(false);
    s.objects.push(project);
    expect(allowed()).toBe(true);
    s.objects.find((o) => o.id === "section")!.data.private = true;
    expect(allowed()).toBe(false);
  });
  it("keeps image data outside the shared receipt", async () => {
    const s = setup(),
      p = await prepare(
        s.agent.id,
        s.options,
        settings,
        selectedInputs(s.sources, s.options, s.grants),
      );
    p.illustrations = [
      {
        canvas: "one",
        id: s.plan.id,
        width: 20,
        height: 16,
        sourceHash: "original",
        mime: "image/webp",
        digest: "sha",
        base64: "PRIVATE_IMAGE_BYTES",
      },
    ];
    const stored = await receipt(p, "alice");
    expect(canonical(stored)).not.toMatch(/PRIVATE_IMAGE_BYTES|base64/);
    expect(stored.illustrations?.[0]).toMatchObject({
      digest: "sha",
      sourceHash: "original",
      width: 20,
    });
  });
  it("binds a result to one receipt and refuses stopped, late, over-budget and unapproved writes", async () => {
    const s = setup();
    const ctx = selectedInputs(s.sources, s.options, s.grants);
    const run = await receipt(
      await prepare(s.agent.id, s.options, settings, ctx, 100),
      "alice",
    );
    const packet = {
      namespace: "workanything.ade.response.v1",
      id: run.id,
      agent: run.agent,
      canvas: run.canvas,
      requestHash: run.hash,
      status: "complete",
      text: "관측",
      cost: 1,
    };
    const raw = JSON.stringify(packet);
    expect(response(raw, run, "alice", 200).text).toBe("관측");
    for (const actor of ["bob", ""])
      expect(() => response(raw, run, actor, 200)).toThrow();
    for (const state of ["paused", "stopped", "complete", "failed"] as const)
      expect(() => response(raw, { ...run, state }, "alice", 200)).toThrow();
    expect(() => response(raw, run, "alice", run.expires)).toThrow();
    for (const change of [
      { cost: 2 },
      { requestHash: "wrong" },
      { changes: [{ id: s.plan.id, text: "비인가" }] },
      { agent: "other" },
    ])
      expect(() =>
        response(JSON.stringify({ ...packet, ...change }), run, "alice", 200),
      ).toThrow();
  });
  it("preserves stable table keys and rejects column drift", () => {
    const s = setup(),
      t = s.table.data.table as TableData;
    const csv = selectedInputs(s.sources, s.options, s.grants).inputs[1].text;
    const diff = tablePatch(t, csv.replace("1200", "1201"));
    expect(Object.keys(diff.rows)).toEqual(Object.keys(t.rows));
    expect(JSON.stringify(t)).not.toContain("1201");
    expect(() => tablePatch(t, csv.replace("atk", "shield"))).toThrow(/열/);
  });
});
