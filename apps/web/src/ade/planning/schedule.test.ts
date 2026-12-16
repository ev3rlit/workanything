import { describe, it, expect } from "vitest";
import {
  capacity,
  conditions,
  entry,
  forecast,
  requirements,
  schedule,
  workday,
} from "./schedule";
const rows = requirements([
  { id: "a", title: "조사", effort: 3 },
  { id: "b", title: "검사", depends: ["a"], effort: 2 },
  { id: "c", title: "인터뷰", effort: 4 },
]);
const baseline = capacity.parse({
  start: "2026-12-11",
  people: 2,
  rate: 50000,
  fixed: 1200,
});
describe("product plan", () => {
  it("respects prerequisites and weekends and charges person-days only once", () => {
    const result = schedule(rows, baseline);
    expect(result.days).toBe(5);
    expect(result.finish).toBe("2026-12-17");
    expect(result.cost).toBe(451200);
    expect(result.slots.find((t) => t.id === "b")?.start).toBe(3);
    expect(workday("2026-12-12", 5)).toBe("2026-12-21");
    expect(
      forecast({ requirements: rows, capacity: baseline }, { people: 1 }).days,
    ).toBe(9);
    expect(
      forecast({ requirements: rows, capacity: baseline }, { buffer: 50 })
        .effort,
    ).toBe(14);
    expect(rows[0].effort).toBe(3);
  });
  it("excludes double booking and rejects invalid capacities, dangling parents and duplicates", () => {
    const same = rows.map((r) => ({ ...r, owner: "담당" }));
    expect(schedule(same, baseline).days).toBe(9);
    expect(() => conditions(baseline, { people: 0.5 })).toThrow();
    expect(() => requirements([...rows, rows[0]])).toThrow();
    expect(() =>
      requirements([
        entry.parse({ id: "z", title: "A", depends: ["missing"] }),
      ]),
    ).toThrow();
    expect(() =>
      requirements([{ ...rows[0], depends: ["b"] }, rows[1]]),
    ).toThrow(/순환/);
  });
});
