import { describe, expect, it } from "vitest";
import { ade, block, canonical, link, sha256 } from "../model";
import { gameProject } from "../template";
import { expression } from "../math/expression";
import { graph, order, subgraph, type Op } from "./graph";
import { review, reviewerInput, runFlow } from "./run";
import { published, statistics, values } from "./data";
import { literal } from "../agent/context";

const step = (op: Op, config: Record<string, unknown> = {}) =>
  block("workflow", 0, 0, 1, { op, config }, op);
const [plan, table, agent] = gameProject();
const csv = step("formula", { formula: "x * 2" }),
  plot = step("plot");
const program = [
  table,
  csv,
  plot,
  link(table, csv, "input"),
  link(csv, plot, "transform"),
];
describe("canvas programs", () => {
  it("applies input/transform once, ignores reference and derived cycles, reuses the selected function", async () => {
    const objects = [
      ...program,
      plan,
      link(plot, csv, "reference"),
      link(plan, plot, "derived"),
    ];
    const p = graph(objects, plot.id);
    expect(order(p).map((n) => n.op)).toEqual(["source", "formula", "plot"]);
    const planned = await review(p, objects, "a");
    expect(canonical(planned)).not.toContain(plan.text);
    const result = await runFlow(planned, new AbortController().signal);
    expect(result.output).toEqual({ kind: "plot", numbers: [2400, 1960] });
    const fn = subgraph(p, table.id, csv.id);
    const other = {
      ...table,
      id: "new",
      kind: "database",
      data: {
        snapshot: { columns: ["hp"], rows: [[8], [42]], query: "private sql" },
        dsn: "never forward",
      },
    };
    const rerun = await review(fn, [...objects, other], "a", {
      [table.id]: other.id,
    });
    expect(canonical(rerun)).not.toMatch(/private sql|never forward/);
    expect((await runFlow(rerun, new AbortController().signal)).output).toEqual(
      { kind: "series", numbers: [16, 84] },
    );
  });
  it("checks dependencies, emits failed validation, skips triggers and aborts work without exporting", async () => {
    const validation = step("test", { upper: 100 }),
      out = step("export", { trigger: "passed" });
    const objects = [
      ...program,
      validation,
      out,
      link(plot, validation, "validate"),
      link(plot, out, "output"),
      link(table, out, "depends"),
      link(validation, out, "trigger"),
    ];
    const p = graph(objects, out.id);
    expect(order(p).filter((n) => n.id === table.id)).toHaveLength(1);
    const frozen = await review(p, objects, "a");
    const ctrl = new AbortController();
    const failed = await runFlow(frozen, ctrl.signal);
    expect(failed.status).toBe("failed");
    expect(failed.output).toBeUndefined();
    expect(failed.steps.at(-1)?.state).toBe("skipped");
    ctrl.abort();
    expect(
      (await runFlow(frozen, ctrl.signal)).steps.every(
        (v) => v.state === "cancelled",
      ),
    ).toBe(true);
  });
  it("blocks malformed wires, duplicates, cycles, unapproved inputs and invalid numeric values", async () => {
    expect(() =>
      graph([...program, link(plot, csv, "depends")], plot.id),
    ).toThrow(/순환/);
    expect(() =>
      graph([...program, link(csv, plot, "transform")], plot.id),
    ).toThrow(/중복/);
    expect(() =>
      graph([plot, table, link(table, plot, "validate")], plot.id),
    ).toThrow(/검증/);
    const frozen = graph(program, plot.id);
    await expect(
      review(frozen, [{ ...table, data: { private: true } }], "a"),
    ).rejects.toThrow(/공유/);
    expect(() => values({ columns: ["x"], rows: [[null]] }, "x")).toThrow();
    expect(() =>
      published({ ...table, kind: "database", data: { query: "private" } }),
    ).toThrow();
    expect(() => statistics([Infinity])).toThrow();
    expect(() => expression("bad(x)")).toThrow();
    expect(() => expression("x=1")).toThrow();
    expect(() => expression("x.constructor")).toThrow();
    expect(expression("a*x^2+b*x+c").value({ a: 1, b: 2, c: 3, x: 5 })).toBe(
      38,
    );
  });
  it("binds analysis after a transform to the exact approved rows and output", async () => {
    const source = step("analyze"),
      out = block("record", 100, 0, 10, {
        sourceId: agent.id,
        runId: "approved",
        status: "complete",
      });
    const execute = step("agent", { responseId: out.id });
    const p = [
        table,
        source,
        execute,
        link(table, source, "input"),
        link(source, execute, "transform"),
      ],
      plan = graph(p, execute.id);
    const prepared = await reviewerInput(plan, execute.id, p, "a");
    expect(prepared.text).toContain("평균 1090");
    const stage = block("record", 0, 0, 2, {
      inputHash: prepared.hash,
      kind: "agent-input",
    });
    stage.text = prepared.text;
    out.text = "독립 해석";
    const reviewer = structuredClone(agent);
    ade(reviewer)!.runs = {
      approved: {
        id: "approved",
        state: "complete",
        agent: agent.id,
        canvas: "a",
        output: out.id,
        outputHash: await sha256(out.text),
        inputs: [
          { id: stage.id, canvas: "a", digest: await sha256(stage.text) },
        ],
      },
    };
    const all = [...p, stage, out, reviewer, { ...table, id: "equal-values" }];
    expect((await review(plan, all, "a")).approvals[execute.id].text).toEqual(
      out.text,
    );
    await expect(
      review(plan, all, "a", { [table.id]: "equal-values" }),
    ).rejects.toThrow(/버전/);
    out.text = "edited after approval";
    await expect(review(plan, all, "a")).rejects.toThrow(/변경/);
    expect(() =>
      graph(
        [
          ...p.slice(0, -1),
          { ...p.at(-1)!, data: { ...p.at(-1)!.data, noExport: true } },
        ],
        execute.id,
      ),
    ).toThrow(/입력/);
    expect(() =>
      order({
        ...plan,
        wires: [...plan.wires, { ...plan.wires[0], relation: "derived" }],
      }),
    ).toThrow(/중복/);
  });
  it("binds external responses to the input revision, runs the actual art-to-model data path", async () => {
    const output = block("record", 0, 0, 0, {
      sourceId: agent.id,
      runId: "r",
      status: "complete",
    });
    output.text = "accepted agent answer";
    const original = structuredClone(agent);
    ade(original)!.runs = {
      r: {
        id: "r",
        agent: agent.id,
        canvas: "a",
        state: "complete",
        output: output.id,
        inputs: [
          { canvas: "a", id: plan.id, digest: await sha256(literal(plan)) },
        ],
      },
    };
    const analysis = step("agent", { responseId: output.id }),
      report = step("report");
    const objs = [
      plan,
      original,
      output,
      analysis,
      report,
      link(plan, analysis, "input"),
      link(analysis, report, "output"),
    ];
    const p = graph(objs, report.id);
    const input = await review(p, objs, "a");
    expect(
      (await runFlow(input, new AbortController().signal)).output,
    ).toMatchObject({ text: expect.stringContaining(output.text) });
    await expect(
      review(p, [...objs.slice(1), { ...plan, text: "changed" }], "a"),
    ).rejects.toThrow(/버전/);
    const image = block("art", 0, 0, 1, { concept: 2 }),
      process = step("sculpt"),
      view = step("view");
    const objects = [
      image,
      process,
      view,
      link(image, process, "input"),
      link(process, view, "output"),
    ];
    expect(
      (
        await runFlow(
          await review(graph(objects, view.id), objects, "a"),
          new AbortController().signal,
        )
      ).output,
    ).toMatchObject({ kind: "view", design: { concept: 2 } });
  });
});
