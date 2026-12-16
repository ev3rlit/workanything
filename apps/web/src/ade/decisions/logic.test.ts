import { expect, it, describe } from "vitest";
import {
  compileDecision,
  readDecision,
  type Decision,
} from "@workanything/ade-sdk/decision";
import { domain, evaluate, numericFields, states, threshold } from "./logic";
const fields = domain(numericFields, states);
const rules: Decision = {
  rules: [
    {
      id: "hold",
      from: "high",
      all: [{ field: "a", op: "gt", value: 12 }],
      then: "high",
    },
    {
      id: "raise",
      all: [
        { field: "a", op: "ge", value: 20 },
        { field: "b", op: "ne", value: 0 },
      ],
      then: "high",
    },
    { id: "lower", all: [{ field: "a", op: "lt", value: 2 }], then: "low" },
  ],
  otherwise: "neutral",
};
describe("ordered transitions", () => {
  it("uses previous state, first matching branch, strict boundaries, conjunction and fallback", () => {
    const compiled = compileDecision(rules, fields);
    const state = (a: number, b = 1) => compiled.decide({ a, b });
    expect(state(20)).toEqual({ index: 1, action: "high" });
    expect(state(20, 0)).toEqual({ index: 3, action: "neutral" });
    expect(state(1)).toEqual({ index: 2, action: "low" });
    expect(state(2)).toEqual({ index: 3, action: "neutral" });
    expect(compiled.decide({ a: 13, b: 1 }, "high")).toEqual({
      index: 0,
      action: "high",
    });
    expect(compiled.decide({ a: 12, b: 1 }, "high")).toEqual({
      index: 3,
      action: "neutral",
    });
    expect(() => compiled.decide({ a: 1 })).toThrow();
    expect(() => compiled.decide({ a: NaN, b: 2 })).toThrow();
  });
  it("refuses bad shapes, unknown actions, ambiguous and out of range guards", () => {
    const r = rules.rules[1];
    for (const value of [
      { ...r, id: "" },
      { ...r, all: [] },
      { ...r, from: "unknown" },
      { ...r, then: "$$" },
      { ...r, handler: "no" },
      ...[{ field: "constructor" }, { op: "no" }, { value: 1e12 }].map((t) => ({
        ...r,
        all: [{ ...r.all[0], ...t }],
      })),
    ])
      expect(() =>
        readDecision({ ...rules, rules: [value] }, fields),
      ).toThrow();
    expect(() => readDecision({ ...rules, rules: [r, r] }, fields)).toThrow();
    expect(() =>
      readDecision({ ...rules, rules: Array(25).fill(r) }, fields),
    ).toThrow();
    expect(() => threshold(rules)).toThrow();
  });
  it("holds back output when an input is missing and otherwise emits exact configured numbers", () => {
    expect(evaluate(null, { high: 32 }, { a: 1.5 }).value).toBe(32);
    expect(evaluate(null, { high: 32 }, { a: 0.5 }).value).toBe(0);
    expect(() => evaluate(null, { high: NaN }, { a: 1 })).toThrow();
    expect(() => evaluate(null, {}, {})).toThrow(/A 입력/);
  });
});
