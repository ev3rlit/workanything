import { describe, it, expect } from "vitest";
import { parseCsv } from "../workflow/sheet";
import { analyse, capture, recipe, reproduce } from "./study";
const source = parseCsv("series,owner,time\nA,q,1\nA,w,2\nB,e,\nB,r,3\nB,t,8");
const r = recipe.parse({
  column: "time",
  group: "series",
  filterHigh: 5,
  formula: "a*x+b",
  a: 3,
  b: -1,
});
describe("versioned data reports", () => {
  it("reads only requested columns, tracks row identity and separates source filtering from postconditions", () => {
    const study = analyse(source, r);
    expect(study.input.columns).toEqual(["time", "series"]);
    expect(study.values).toEqual([2, 5, 8]);
    expect(study.summary.issues).toEqual(["오류 1행"]);
    expect(
      study.rows.filter((row) => row.note).map((row) => [row.n, row.note]),
    ).toEqual([
      [3, "누락"],
      [5, "조건 제외"],
    ]);
    expect(study.summary.groups.map((g) => [g.label, g.mean])).toEqual([
      ["A", 3.5],
      ["B", 8],
    ]);
    const accepted = analyse(source, {
      ...r,
      missing: "omit",
      min: 2,
      max: 8,
      expected: 5,
    });
    expect(accepted.summary.issues).toEqual([]);
    expect(accepted.summary.stats?.sd).toBeCloseTo(Math.sqrt(6));
    expect(
      analyse({ ...source, truncated: true }, { ...r, missing: "omit" }).summary
        .issues,
    ).toContain("잘린 원본");
  });
  it("distinguishes a missing cell from invalid text and records duplicate/out-of-range values", () => {
    expect(analyse(source, { ...r, missing: "zero" }).values).toEqual([
      2, 5, -1, 8,
    ]);
    const result = analyse(parseCsv("series,time\nA,12abc\nB,1\nC,1"), {
      ...r,
      missing: "omit",
      unique: true,
      min: 3,
    });
    expect(result.summary.errors).toBe(3);
    expect(result.rows[0].note).toBe("숫자 오류");
    expect(result.rows[2].note).toContain("중복");
    expect(() => analyse(source, { ...r, formula: "x.f()" })).toThrow();
  });
  it("recomputes hashes and separately verifies numerical agreement and the recorded verdict", async () => {
    const snapshot = await capture(analyse(source, { ...r, missing: "omit" }));
    expect(await reproduce(snapshot)).toMatchObject({
      identical: true,
      consistent: true,
      passed: true,
    });
    expect(await reproduce(await capture(analyse(source, r)))).toMatchObject({
      identical: true,
      consistent: true,
      passed: false,
    });
    const other = structuredClone(snapshot);
    other.input.rows[0][0] = "4";
    expect((await reproduce(other)).identical).toBe(false);
    expect((await reproduce({ ...snapshot, summary: {} })).identical).toBe(
      false,
    );
    expect(
      (await reproduce({ ...snapshot, outputHash: "0".repeat(64) })).identical,
    ).toBe(false);
    await expect(reproduce({ ...snapshot, method: "next" })).rejects.toThrow();
  });
});
