import { expect, it } from "vitest";
import { asCsv, netlist, solve } from "./solve";

it("RC filter conserves loop voltage, approaches the source after a step and discharges with signed current", () => {
  const circuit = solve("rc", {});
  const { constant, samples, current, cutoff } = circuit.values;
  expect(constant).toBe(10);
  expect(cutoff).toBeCloseTo(100 / (2 * Math.PI), 8);
  expect((samples as number[])[100]).toBeCloseTo(5 * (1 - 1 / Math.E), 12);
  expect(
    (samples as number[]).every(
      (v, i) => Math.abs(v + (current as number[])[i] - 5) < 1e-11,
    ),
  ).toBe(true);
  const down = solve("rc", { initial: 3, voltage: 0, end: 30 });
  expect(down.values.final).toBeCloseTo(3 * Math.exp(-3), 12);
  expect((down.values.current as number[])[0]).toBe(-3);
  expect(asCsv(down).split("\r\n")).toHaveLength(502);
  expect(netlist(down.params)).toContain("C1 out 0 10u IC=3");
});
it("uses only bounded numeric inputs and integer sample counts", () => {
  expect(() => netlist({ capacity: "0\n.shell" })).toThrow();
  expect(() => solve("rc", { resistance: 0 })).toThrow();
  expect(() => solve("flow", { months: 0.25 })).toThrow();
  expect(() => solve("chance", { trials: 1, target: 5 })).toThrow();
  expect(() => solve("fall", {}, { gravity: Infinity })).toThrow();
});
it("matches energy conservation and independent closed-form cash flows", () => {
  const drop = solve("fall", { height: 15, gravity: 9.81 });
  expect(Number(drop.values.final) ** 2 / 2).toBeCloseTo(15 * 9.81, 9);
  const deposits = solve("flow", {
    deposit: 500,
    rate: 12,
    monthly: 50,
    months: 60,
  });
  expect(deposits.values.final).toBeCloseTo(
    500 * 1.01 ** 60 + (50 * (1.01 ** 60 - 1)) / 0.01,
    8,
  );
  expect(
    solve("flow", { deposit: 500, rate: 0, monthly: -50, months: 12 }).values
      .final,
  ).toBe(-100);
});
it("replays seeded events and compares the observed distribution to the binomial", () => {
  const base = { chance: 0.5, trials: 3, target: 2, count: 10000, seed: 4444 };
  const run = solve("chance", base);
  expect(run.values.expected).toBeCloseTo(0.5, 10);
  expect(Math.abs(Number(run.values.observed) - 0.5)).toBeLessThan(0.03);
  expect(solve("chance", base).values.samples).toEqual(run.values.samples);
  expect(solve("chance", base, { seed: 14 }).values.samples).not.toEqual(
    run.values.samples,
  );
});
