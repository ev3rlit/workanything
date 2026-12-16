import { describe, expect, it } from "vitest";
import { proposals, readPlan } from "./proposals";

const base = {
  keeper: { hp: 1200, atk: 150, def: 80, speed: 3.2 },
  echo: { hp: 980, atk: 162, def: 72, speed: 1.85 },
};
const settings = { seed: 7341, count: 10000, hp: 1230, atk: 155, def: 83 };
describe("simulation plan review", () => {
  it("changes exactly one property for each variation without accepting unrelated instructions", () => {
    const plan = readPlan(JSON.stringify(settings))!;
    const rows = proposals(plan, base, 7341);
    expect(rows.map((r) => r.balance.keeper)).toEqual([
      { ...base.keeper, hp: 1230 },
      { ...base.keeper, atk: 155 },
      { ...base.keeper, def: 83 },
    ]);
    expect(rows.every((r) => r.balance.echo === base.echo)).toBe(true);
    const full = readPlan(JSON.stringify(rows))!;
    expect(proposals(full, base, 7341)).toEqual(rows);
    expect(() => proposals(plan, base, 21)).toThrow("시드");
    expect(() => proposals({ ...settings, def: 80 }, base, 7341)).toThrow(
      "서로 다른",
    );
    expect(() => proposals([rows[0], rows[1], rows[1]], base, 7341)).toThrow(
      "서로 다른",
    );
  });
  it("refuses partial, unknown and over-budget result formats", () => {
    for (const patch of [
      { script: "extra" },
      { count: 100001 },
      { atk: 0 },
      { hp: NaN },
      { reason: "" },
      { seed: 0 },
      { def: 400.05 },
    ]) {
      expect(
        readPlan(JSON.stringify({ ...settings, ...patch })),
      ).toBeUndefined();
    }
    expect(readPlan("[1,2,3]")).toBeUndefined();
    expect(readPlan("no")).toBeUndefined();
  });
});
