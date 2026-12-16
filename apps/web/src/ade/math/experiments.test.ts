import { expect, describe, it } from "vitest";
import { calculatorSettings } from "../channels/contracts";
import { algebra } from "./algebra";
import {
  triangleStats,
  probability,
  probabilitySchema,
  matrix,
  sweep,
  sweepSchema,
  counterexample,
  counterSchema,
  plot,
} from "./experiments";
const p = calculatorSettings.parse({ a: 2, b: 3, c: -1 });
describe("math workspace", () => {
  it("checks the antiderivative symbolically and the derivative by central differences", () => {
    const out = algebra(p);
    expect(out.residual).toBe("0");
    expect(out.worst).toBeLessThan(1e-8);
    for (const point of out.probes)
      expect(point.symbolic).toBeCloseTo(4 * point.x + 3, 9);
    expect(() => algebra({ ...p, formula: "import(foo)" })).toThrow();
  });
  it("keeps samples separate from proof and respects coefficients for each arm", () => {
    const curve = plot(p);
    expect(curve.y[120]).toBe(-1);
    const check = counterexample(p, counterSchema.parse({}));
    expect(check.status).toBe("failed");
    const arms = sweep(p, sweepSchema.parse({}));
    expect(arms.map((a) => a.observed)).toEqual([1, 3, 5, 7, 9]);
    expect(p.a).toBe(2);
    expect(() =>
      sweep(p, { ...sweepSchema.parse({}), steps: 10000 }),
    ).toThrow();
  });
  it("preserves integer seeded trials, endpoints and theoretical mass", () => {
    const r = probabilitySchema.parse({});
    const a = probability(r);
    expect(probability(r)).toEqual(a);
    expect(probability({ ...r, seed: r.seed + 1 }).buckets).not.toEqual(
      a.buckets,
    );
    expect(a.buckets.reduce((n, b) => n + b, 0)).toBe(10000);
    expect(a.expected).toBeCloseTo(0.27634453047, 9);
    expect(Math.abs(a.expected - a.estimate)).toBeLessThan(0.02);
    expect(probability({ ...r, chance: 1 }).success).toBe(10000);
    expect(probability({ ...r, chance: 0 }).success).toBe(0);
  });
  it("uses the actual basis vectors, handles a singular transform and collinear points", () => {
    expect(
      matrix([
        [1, 2],
        [2, 4],
      ]).inverse,
    ).toBeNull();
    expect(
      matrix([
        [2, 0],
        [0, 4],
      ]),
    ).toMatchObject({
      determinant: 8,
      inverse: [
        [0.5, 0],
        [0, 0.25],
      ],
    });
    expect(matrix([[1, 2, 3]]).transpose).toEqual([[1], [2], [3]]);
    expect(() => matrix([[1], [2, 3]])).toThrow();
    expect(
      triangleStats([
        [0, 0],
        [0, 4],
        [3, 0],
      ]),
    ).toMatchObject({ area: 6, perimeter: 12, center: [1, 4 / 3] });
    expect(
      triangleStats([
        [0, 0],
        [1, 1],
        [2, 2],
      ]).area,
    ).toBe(0);
  });
});
