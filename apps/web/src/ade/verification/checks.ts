import { z } from "zod";
import { expression, type Vars } from "../math/expression";
import { statistics, values, type Sheet } from "../workflow/data";
export const rules = z.object({
  column: z.string().max(200).default("hp"),
  unique: z.boolean().default(false),
  min: z.number().default(0),
  max: z.number().default(10000),
  triangles: z.number().int().positive().default(25000),
  requireUV: z.boolean().default(true),
  noFlat: z.boolean().default(false),
  transparent: z.enum(["either", "required", "opaque"]).default("either"),
  width: z.number().int().positive().default(256),
  height: z.number().int().positive().default(256),
  tolerance: z.number().min(0).max(255).default(0),
  metric: z.enum(["ms", "cpu", "gpu", "memory"]).default("ms"),
  p95: z.number().nonnegative().default(33.4),
  expected: z.string().max(12000).default("true"),
  requirements: z.string().max(12000).default(""),
  expression: z.string().max(500).default("x^2"),
  relation: z.enum(["ge", "eq", "le"]).default("ge"),
  compare: z.string().max(500).default("0"),
  from: z.number().default(-10),
  to: z.number().default(10),
  count: z.number().int().min(2).max(12000).default(201),
  outcome: z.enum(["any", "won", "lost", "timeout"]).default("any"),
});
export type CheckOptions = z.infer<typeof rules>;
export const names = {
  static: "TypeScript 진단",
  unit: "단위 테스트",
  play: "자동 플레이",
  replay: "리플레이 대조",
  trial: "실험 재현",
  performance: "성능 예산",
  reproduce: "데이터 보고서 재현",
  trace: "요구사항 추적",
  lean: "Lean 진단 대조",
  mesh: "메시 · UV",
  image: "이미지",
  pixel: "픽셀 비교",
  style: "스타일 기준",
  numeric: "수치 반례",
  coverage: "요구사항",
  data: "데이터",
  human: "사람 검토",
};
export type Method = keyof typeof names;
export type Status = "passed" | "failed" | "skipped" | "pending" | "cancelled";
export type Verdict = { status: Status; message: string; details?: unknown };
export const decision = (
  ok: boolean,
  message: string,
  details?: unknown,
): Verdict => ({ status: ok ? "passed" : "failed", message, details });
export function numeric(p: CheckOptions, vars: Vars = {}) {
  if (p.from >= p.to) throw Error("탐색 구간을 확인하세요.");
  const f = expression(p.expression),
    g = expression(p.compare);
  let checked = 0;
  const failures: { x: number; left: number; right: number }[] = [];
  const undefinedAt: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.from + ((p.to - p.from) * i) / (p.count - 1);
    try {
      const left = f.value({ ...vars, x }),
        right = g.value({ ...vars, x });
      const accepted =
        p.relation === "ge"
          ? left >= right - p.tolerance
          : p.relation === "le"
            ? left <= right + p.tolerance
            : Math.abs(left - right) <= p.tolerance;
      checked++;
      if (!accepted && failures.length < 20) failures.push({ x, left, right });
    } catch {
      if (undefinedAt.length < 10) undefinedAt.push(x);
    }
  }
  return decision(
    !failures.length && checked === p.count,
    failures.length
      ? "반례 x = " + failures[0].x
      : checked !== p.count
        ? "정의되지 않은 값"
        : "표본 " + checked + "개 일치 · 수치 관측",
    { checked, vars, failures, undefinedAt },
  );
}
export function integrity(sheet: Sheet, p: CheckOptions) {
  if (p.min > p.max) throw Error("상한과 하한을 확인하세요.");
  const numbers = values(sheet, p.column);
  const stats = statistics(numbers);
  const unique = new Set(numbers).size === numbers.length;
  const empty = sheet.rows.reduce(
    (sum, row) =>
      sum +
      row.filter((v) => v === null || (typeof v === "string" && !v.trim()))
        .length,
    0,
  );
  const outside = numbers.flatMap((x, i) =>
    x > p.max || x < p.min ? [i + 1] : [],
  );
  return decision(
    !sheet.truncated && !empty && !outside.length && (!p.unique || unique),
    stats.count +
      "행 · 평균 " +
      Number(stats.mean.toPrecision(7)) +
      " · 누락 " +
      empty +
      " · 범위 밖 " +
      outside.length,
    {
      stats,
      truncated: !!sheet.truncated,
      empty,
      outside: outside.slice(0, 50),
      unique,
    },
  );
}
export function coverage(text: string, requirements: string) {
  const lines = requirements
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 200)
    throw Error("확인할 문구를 한 줄씩 입력하세요.");
  const required = [
    ...new Set(
      lines
        .filter((x) => !x.startsWith("-"))
        .map((x) => x.replace(/^\+\s*/, "")),
    ),
  ];
  const excluded = [
    ...new Set(
      lines.filter((x) => x.startsWith("-")).map((x) => x.slice(1).trim()),
    ),
  ];
  if ([...required, ...excluded].some((s) => !s))
    throw Error("검사할 문구가 비었습니다.");
  const conflict = required.filter((r) => excluded.some((e) => r.includes(e)));
  const missing = required.filter((r) => !text.includes(r));
  const unwanted = excluded.filter((e) => text.includes(e));
  return decision(
    !missing.length && !unwanted.length && !conflict.length,
    "누락 " +
      missing.length +
      " · 금지 문구 " +
      unwanted.length +
      " · 모순 " +
      conflict.length,
    { missing, unwanted, conflict },
  );
}
export function performanceCheck(raw: unknown, p: CheckOptions): Verdict {
  if (!Array.isArray(raw) || !raw.length)
    return { status: "skipped", message: "실측 자료 없음" };
  const n = raw
    .map((o) => o?.[p.metric])
    .filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (!n.length) return { status: "skipped", message: p.metric + " 측정 불가" };
  const p95 = n.slice().sort((a, b) => a - b)[Math.ceil(0.95 * n.length) - 1];
  return decision(
    p95 <= p.p95,
    p.metric +
      " p95 " +
      p95.toFixed(2) +
      (p.metric === "memory" ? " MiB" : " ms") +
      " · " +
      n.length +
      "/" +
      raw.length +
      "개",
    { stats: statistics(n), p95 },
  );
}
