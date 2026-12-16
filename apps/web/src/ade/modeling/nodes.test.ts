import { describe, it, expect } from "vitest";
import {
  compileScalarGraph,
  scalarGraph,
  type ScalarGraph,
} from "@workanything/ade-sdk/graph";
import { satin, field, finish, fragment } from "./appearance";
import {
  appendNode,
  arcs,
  candidates,
  changeInput,
  changeOperation,
  removeNode,
  presetGraph,
} from "./nodes";

describe("scalar fields", () => {
  it("preserves preset samples after exposing the editable nodes", () => {
    for (const pattern of ["solid", "ribbon", "dots"] as const) {
      const before = { ...satin, frequency: 3, pattern };
      const after = { ...before, graph: presetGraph(pattern) };
      const a = field(before),
        b = field(after);
      for (let x = 0; x < 64; x++)
        expect(a(x / 65, 1 - x / 64)).toBeCloseTo(b(x / 65, 1 - x / 64), 9);
      expect(fragment(after)).toContain("float waMask");
    }
  });
  it("rejects missing input, cycle in an unused branch, bad literal, wrong arity and shader text", () => {
    for (const row of [
      { id: "k", op: "invert", inputs: ["absent"] },
      { id: "k", op: "square", inputs: ["k"] },
      { id: "k", op: "number", value: NaN },
      { id: "k", op: "u", value: 1 },
      { id: "k", op: "add", inputs: ["u"] },
      { id: "k", op: "u;discard;" },
      { id: "k", op: "hasOwnProperty" },
      { id: "u", op: "u" },
    ]) {
      const graph = { nodes: [{ id: "u", op: "u" }, row], output: "u" };
      expect(() => scalarGraph.parse(graph)).toThrow();
      expect(finish.safeParse({ ...satin, graph }).success).toBe(false);
    }
  });
  it("reuses subgraphs without exponential expression growth or overflow", () => {
    const graph: ScalarGraph = {
      nodes: [{ id: "x0", op: "number", value: 99 }],
      output: "x31",
    };
    for (let i = 1; i <= 31; i++)
      graph.nodes.push({
        id: "x" + i,
        op: "multiply",
        inputs: ["x" + (i - 1), "x" + (i - 1)],
      });
    const program = compileScalarGraph(graph);
    expect(program.glsl.length).toBeLessThan(2700);
    expect(program.sample(0.1, 0.2)).toBe(1);
    expect(arcs(graph)).toHaveLength(31);
    expect(() => appendNode(graph, "more", "v", "x0")).toThrow();
  });
  it("keeps edits reversible and refuses loops and dangling references", () => {
    const graph = presetGraph("dots");
    expect(candidates(graph, "x").some((o) => o.id === "bands")).toBe(false);
    expect(() => changeInput(graph, "x", "bands")).toThrow();
    expect(() => removeNode(graph, "u")).toThrow();
    const a = appendNode(graph, "neg", "invert", "bands");
    expect(compileScalarGraph(a).sample(0.25, 0.25)).toBe(0);
    expect(removeNode(a, "neg")).toEqual(graph);
    expect(
      compileScalarGraph(changeOperation(a, "bands", "min")).sample(0.25, 0.5),
    ).toBeCloseTo(1);
    const b = changeInput(a, "bands", "x", 1);
    expect(compileScalarGraph(b).sample(0.25, 0.5)).toBeCloseTo(0);
    expect(compileScalarGraph(graph).sample(0.25, 0.25)).toBe(1);
    expect(compileScalarGraph(b).active).not.toContain("y");
  });
});
