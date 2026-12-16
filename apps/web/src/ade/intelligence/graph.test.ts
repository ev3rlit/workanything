import { describe, it, expect } from "vitest";
import { ade, block, link, sha256 } from "../model";
import { literal } from "../agent/context";
import { buildIndex, queryProject } from "./graph";
import { versions, outdated } from "../versions";
import { remapObjects } from "../../importExport";

describe("project evidence", () => {
  it("walks directed dependencies once and never crosses unavailable nodes", async () => {
    const a = block("formula", 1, 2, 0),
      b = block("metric", 2, 2, 1),
      c = block("metric", 3, 2, 2);
    const hidden = block("model", 4, 2, 1);
    hidden.data.private = true;
    const child = block("model", 4, 2, 2);
    child.parentId = hidden.id;
    const graph = buildIndex([
      a,
      b,
      c,
      hidden,
      child,
      link(a, b, "input"),
      link(b, a, "output"),
      link(b, hidden, "reference"),
      link(hidden, c, "derived"),
      link(a, child, "output"),
    ]);
    const found = await queryProject(graph, { subject: a.id, query: "impact" });
    expect(found.map((h) => h.item.id)).toEqual([b.id]);
    expect(graph.index.has(child.id)).toBe(false);
    expect(
      await queryProject(graph, { subject: a.id, query: "reason" }),
    ).toEqual([]);
  });
  it("marks indirect readers only, survives loss, and ignores geometry changes", async () => {
    const root = block("parameter", 0, 0, 1, { value: 8 });
    const result = block("record", 0, 0, 2, {
      sourceVersions: await versions([root]),
    });
    const doc = block("record", 0, 0, 3, {
      sourceVersions: await versions([result]),
    });
    const note = block("agent", 0, 0, 4);
    const list = [root, result, doc, note, link(result, note, "reference")];
    const stale = () =>
      queryProject(buildIndex(list), { subject: "", query: "stale" });
    root.y = 150;
    expect(await stale()).toEqual([]);
    ade(root)!.value = 7;
    expect((await stale()).map((h) => h.item.id)).toEqual([result.id, doc.id]);
    expect(await outdated([result, doc], await versions([result]))).toEqual([
      root.id,
    ]);
    ade(root)!.value = 8;
    expect(await stale()).toEqual([]);
    list.shift();
    expect(await stale()).toHaveLength(2);
  });
  it("follows an explicit second-canvas receipt, keeps identical local IDs apart, and checks published bytes only", async () => {
    const local = block("formula", 10, 10, 0, { formula: "x" });
    const external = structuredClone(local);
    external.title = "단위";
    const digest = await sha256(literal(external));
    const result = block("record", 0, 0, 2, {
      runId: "abc",
      inputs: [{ id: local.id, canvas: "measurements", digest }],
    });
    const downstream = block("record", 0, 0, 3, {
      sourceVersions: await versions([result]),
    });
    const current = [local, result, downstream];
    const page = {
      canvas: "measurements",
      title: "단위 표",
      objects: [external],
    };
    const graph = () => buildIndex(current, "report", [page]);
    const target = graph().nodes.find((o) => o.title === external.title)!;
    expect(target.id).not.toBe(local.id);
    expect(graph().origins.get(target.id)).toEqual({
      canvas: page.canvas,
      id: local.id,
      label: "단위 표 / 단위",
    });
    expect(
      await queryProject(graph(), { subject: local.id, query: "impact" }),
    ).toEqual([]);
    expect(
      (
        await queryProject(graph(), { subject: target.id, query: "impact" })
      ).map((o) => o.item.id),
    ).toEqual([result.id, downstream.id]);
    const stale = () => queryProject(graph(), { subject: "", query: "stale" });
    expect(await stale()).toEqual([]);
    ade(external)!.formula = "2*x";
    expect((await stale()).map((v) => v.item.id)).toEqual([
      result.id,
      downstream.id,
    ]);
    external.data.private = true;
    expect(graph().origins.has(target.id)).toBe(false);
    expect((await stale())[0].message).not.toContain("단위");
    expect(
      await queryProject(buildIndex(current, "report"), {
        subject: "",
        query: "stale",
      }),
    ).toEqual([]);
  });
  it("compares the actual workflow literal and remaps live bindings without rewriting archived evidence", async () => {
    const input = block("record", 0, 0, 1);
    input.text = "한글";
    const hash = await sha256(literal(input));
    const flow = block("record", 0, 0, 2, {
      kind: "workflow-run",
      sourceVersions: [{ objectId: input.id, hash }],
      payload: { objectId: input.id },
    });
    expect(
      await queryProject(buildIndex([input, flow]), {
        subject: "",
        query: "stale",
      }),
    ).toHaveLength(0);
    const check = block("verification", 0, 0, 3, {
      check: { subject: input.id, baseline: flow.id },
    });
    const edge = link(input, check, "validate");
    edge.data.checker = check.id;
    const [a, b, c, d] = remapObjects([input, flow, check, edge]);
    expect(ade(b)?.sourceVersions).toEqual([{ objectId: a.id, hash }]);
    expect(ade(b)?.payload).toEqual({ objectId: input.id });
    expect(ade(c)?.check).toEqual({ subject: a.id, baseline: b.id });
    expect(d.data.checker).toBe(c.id);
    a.text = "Changed";
    expect(
      await queryProject(buildIndex([a, b]), { subject: a.id, query: "stale" }),
    ).toHaveLength(1);
  });
});
