import { z } from "zod";
import { median, mean, std } from "mathjs/number";
import { expression } from "../math/expression";
import { validateSheet, statistics, type Sheet } from "../workflow/data";
import { canonical, sha256 } from "../model";

const bound = z.number().nullable().default(null);
export const recipe = z
  .strictObject({
    column: z.string().trim().max(200).default(""),
    group: z.string().max(200).default(""),
    missing: z.enum(["fail", "omit", "zero"]).default("fail"),
    filterLow: bound,
    filterHigh: bound,
    formula: z.string().trim().min(1).max(500).default("x"),
    a: z.number().default(1),
    b: z.number().default(0),
    min: bound,
    max: bound,
    unique: z.boolean().default(false),
    expected: bound,
    tolerance: z.number().min(0).default(0.000001),
  })
  .superRefine((r, ctx) => {
    if (
      (r.max !== null && r.min !== null && r.min > r.max) ||
      (r.filterLow !== null &&
        r.filterHigh !== null &&
        r.filterLow > r.filterHigh)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "범위의 하한이 상한보다 큽니다.",
      });
    }
    if (r.group && r.group === r.column)
      ctx.addIssue({ code: "custom", message: "다른 분류 열을 선택하세요." });
  });
export type Recipe = z.infer<typeof recipe>;
export type Row = {
  n: number;
  raw: Sheet["rows"][number][number];
  group: string;
  x: number | null;
  y: number | null;
  note: string;
  failed: boolean;
};
export function selectData(source: Sheet, r: Recipe): Sheet {
  const parts = [r.column, ...(r.group ? [r.group] : [])];
  const indices = parts.map((key) => {
    const idx = source.columns.indexOf(key);
    if (idx < 0) throw Error("원본에 열이 없습니다 · " + key);
    return idx;
  });
  return validateSheet({
    columns: parts,
    rows: source.rows.map((row) => indices.map((i) => row[i])),
    truncated: !!source.truncated,
  });
}
function number(raw: Row["raw"]) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (
    typeof raw === "string" &&
    /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(raw.trim()) &&
    Number.isFinite(Number(raw))
  )
    return Number(raw);
  return null;
}
const outside = (n: number, lo: number | null, hi: number | null) =>
  (lo !== null && n < lo) || (hi !== null && n > hi);
export function analyse(sheet: Sheet, settings: Recipe) {
  const r = recipe.parse(settings);
  const input = selectData(sheet, r);
  const transform = expression(r.formula);
  const values: number[] = [];
  const seen = new Set<number>();
  const groups = new Map<string, number[]>();
  const rows = input.rows.map(([raw, g], index): Row => {
    const n = index + 1;
    const empty = raw === null || (typeof raw === "string" && !raw.trim());
    const x = empty && r.missing === "zero" ? 0 : number(raw);
    const group = String(g ?? "");
    const row = { n, raw, group, x, y: null, failed: false, note: "" };
    if (x === null)
      return {
        ...row,
        note: empty ? "누락" : "숫자 오류",
        failed: !empty || r.missing === "fail",
      };
    if (outside(x, r.filterLow, r.filterHigh))
      return { ...row, note: "조건 제외" };
    let y: number;
    try {
      y = transform.value({ x, n, a: r.a, b: r.b });
    } catch {
      return { ...row, note: "수식 오류", failed: true };
    }
    values.push(y);
    const list = groups.get(group) ?? [];
    list.push(y);
    groups.set(group, list);
    const issues = [
      outside(y, r.min, r.max) ? "범위 밖" : "",
      r.unique && seen.has(y) ? "중복" : "",
      r.group && !group.trim() ? "분류 누락" : "",
    ].filter(Boolean);
    seen.add(y);
    return {
      ...row,
      y,
      failed: !!issues.length,
      note: issues.join(" · ") || (empty ? "0 대입" : ""),
    };
  });
  if (groups.size > 512) throw Error("분류는 512개까지 비교할 수 있습니다.");
  const stats = values.length ? statistics(values) : null;
  const errors = rows.filter((v) => v.failed).length;
  const issues = [
    input.truncated ? "잘린 원본" : "",
    !stats ? "분석할 값 없음" : "",
    errors ? "오류 " + errors + "행" : "",
    stats &&
    r.expected !== null &&
    Math.abs(stats.mean - r.expected) > r.tolerance
      ? "기대 평균 불일치"
      : "",
  ].filter(Boolean);
  const summary = {
    stats,
    total: rows.length,
    errors,
    excluded: rows.length - values.length,
    issues,
    groups: r.group
      ? [...groups.entries()].map(([label, ns]) => ({
          label,
          ...statistics(ns),
        }))
      : [],
  };
  return { input, settings: r, rows, values, summary };
}
export type Study = ReturnType<typeof analyse>;
export const method = "wa.analysis/v1";
export function transformed(result: Study): Sheet {
  return {
    columns: ["행", "원본", "분류", "x", "결과", "판정", "비고"],
    rows: result.rows.map((r) => [
      r.n,
      r.raw,
      r.group,
      r.x,
      r.y,
      r.failed ? "실패" : r.y === null ? "제외" : "통과",
      r.note,
    ]),
  };
}
export async function capture(result: Study) {
  const { input, settings, summary } = result;
  const [inputHash, outputHash] = await Promise.all([
    sha256(canonical(input)),
    sha256(canonical(transformed(result))),
  ]);
  return { method, input, settings, summary, inputHash, outputHash };
}
export async function reproduce(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("method" in raw) ||
    raw.method !== method
  )
    throw Error("알 수 없는 데이터 분석 형식입니다.");
  const data = raw as Awaited<ReturnType<typeof capture>>;
  const result = analyse(
    validateSheet(data.input),
    recipe.parse(data.settings),
  );
  const repeat = await capture(result);
  const identical = canonical(data) === canonical(repeat);
  const {
    values,
    summary: { stats, issues },
  } = result;
  const close = (x: number, y: number) =>
    Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  const independent = values.length
    ? {
        mean: mean(values),
        median: median(values),
        sd: std(values, "uncorrected") as number,
      }
    : undefined;
  const consistent =
    !!stats &&
    !!independent &&
    close(stats.mean, independent.mean) &&
    close(stats.median, independent.median) &&
    close(stats.sd, independent.sd);
  return {
    identical,
    consistent,
    independent,
    result,
    passed: identical && consistent && !issues.length,
  };
}
export function reportText(result: Study) {
  const { settings: r, summary: s } = result;
  const count = s.stats?.count ?? 0;
  const bound = (a: number | null, b: number | null) =>
    String(a ?? "−∞") + " ~ " + String(b ?? "∞");
  const fmt = (v: number) => Number(v.toPrecision(9));
  return [
    r.column + " · " + (s.issues.length ? s.issues.join(", ") : "통과"),
    "원본 " + s.total + "행 · 분석 " + count + "행 · 제외 " + s.excluded + "행",
    "입력 " +
      bound(r.filterLow, r.filterHigh) +
      " · 누락 " +
      { fail: "오류", omit: "제외", zero: "0 대입" }[r.missing],
    "y = " + r.formula + " · a = " + r.a + " · b = " + r.b,
    "결과 " +
      bound(r.min, r.max) +
      (r.unique ? " · 중복 거부" : "") +
      (r.expected === null
        ? ""
        : " · 기대 평균 " + r.expected + " ± " + r.tolerance),
    ...(s.stats
      ? [
          "평균 " +
            fmt(s.stats.mean) +
            " · 중앙값 " +
            fmt(s.stats.median) +
            " · 모표준편차 " +
            fmt(s.stats.sd),
          "최소 " + s.stats.min + " · 최대 " + s.stats.max,
        ]
      : []),
    ...s.groups
      .slice(0, 16)
      .map((g) => g.label + " · " + g.count + "건 · 평균 " + fmt(g.mean)),
    ...(s.groups.length > 16
      ? ["외 " + (s.groups.length - 16) + "개 분류"]
      : []),
  ].join("\n");
}
