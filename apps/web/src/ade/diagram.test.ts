import { describe, it, expect } from "vitest";
import { checkGraph, placement, related } from "./graphLayout";
describe("interactive dependency diagrams", () => {
  const nodes = ["prototype", "__proto__", "assumption", "claim", "proof"].map(
    (id) => ({ id, title: id }),
  );
  const paths = [
    { from: "__proto__", to: "claim" },
    { from: "assumption", to: "claim" },
    { from: "claim", to: "proof" },
  ];
  it("keeps all prerequisites, orders a proof and highlights both directions", () => {
    checkGraph(nodes, paths);
    const placed = placement(nodes, paths, "LR");
    expect(placed.nodes.length).toBe(5);
    expect(placed.nodes[3].x).toBeGreaterThan(placed.nodes[2].x);
    expect(
      placed.links.every(
        (a) => a.curve.startsWith("M") && !a.curve.includes("NaN"),
      ),
    ).toBe(true);
    const { before, after } = related(paths, "claim");
    expect([...before]).toEqual(["__proto__", "assumption"]);
    expect([...after]).toEqual(["proof"]);
  });
  it("disallows cycles for prerequisites but permits reciprocal citations", () => {
    const loop = [...paths, { from: "proof", to: "assumption" }];
    expect(() => checkGraph(nodes, loop)).toThrow(/순환/);
    checkGraph(nodes, loop, true);
    expect(placement(nodes, loop, "TB").nodes.length).toBe(5);
    expect(() => checkGraph(nodes, [...paths, paths[0]])).toThrow(/중복/);
    expect(() => checkGraph(nodes, [{ from: "other", to: "claim" }])).toThrow();
  });
});
