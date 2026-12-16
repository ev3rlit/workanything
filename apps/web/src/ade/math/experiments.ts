import { z } from "zod";
import { det, inv, transpose } from "mathjs";
import { vars, type Calculator } from "./settings";
import { expression, series } from "./expression";
import { binomial } from "../generator/compute";
import { numeric, rules } from "../verification/checks";

const finite = z.number().min(-1e9).max(1e9);
const points = z.tuple([finite, finite]);
const label = z.string().min(1).max(80);
export const modes = {
  plot: "함수 그래프",
  surface: "3D 함수",
  equation: "LaTeX 수식",
  algebra: "기호 계산",
  geometry: "기하",
  matrix: "행렬",
  sweep: "매개변수 비교",
  probability: "확률 실험",
  notebook: "노트북",
  counter: "반례",
  proof: "증명 그래프",
  lean: "Lean 4",
  paper: "논문과 인용",
  history: "실험 기록",
} as const;
export type Mode = keyof typeof modes;
export function mode(raw: unknown): Mode {
  return typeof raw === "string" && Object.hasOwn(modes, raw)
    ? (raw as Mode)
    : "plot";
}
export { vars, type Calculator };
export const coefficients = ["a", "b", "c"] as const;
export const triangle = z.tuple([points, points, points]).default([
  [-3, -1],
  [2, -2],
  [1, 2],
]);
export const gridSchema = z
  .array(z.array(finite).min(1).max(8))
  .min(1)
  .max(8)
  .refine(
    (rows) => rows.every((r) => r.length === rows[0].length),
    "행별 원소 수가 다릅니다.",
  )
  .default([
    [1, 2],
    [-1, 1],
  ]);
export const sweepSchema = z
  .object({
    key: z.enum(coefficients).default("a"),
    first: finite.default(-1),
    last: finite.default(1),
    steps: z.number().int().min(2).max(32).default(5),
    at: finite.default(2),
  })
  .refine((p) => p.first < p.last, "최솟값과 최댓값을 확인하세요.");
export const probabilitySchema = z
  .object({
    seed: z.number().int().min(1).max(2147483646).default(7621),
    chance: z.number().min(0).max(1).default(0.3),
    trials: z.number().int().min(1).max(100).default(12),
    count: z.number().int().min(10).max(50000).default(10000),
    target: z.number().int().min(0).max(100).default(5),
  })
  .refine((p) => p.target <= p.trials, "목표가 시행 수를 초과합니다.");
export const counterSchema = z.object({
  compare: z.string().min(1).max(500).default("0"),
  relation: z.enum(["ge", "eq", "le"]).default("ge"),
  tolerance: z.number().nonnegative().max(1e6).default(1e-8),
});
export const codeSchema = z
  .array(z.object({ id: label, code: z.string().max(14000) }))
  .min(1)
  .max(24)
  .default([
    {
      id: "value",
      code: "return inputs.a * inputs.x ** 2 + inputs.b * inputs.x + inputs.c",
    },
    { id: "scaled", code: "return inputs.previous * 2" },
  ]);
export type Point = z.infer<typeof points>;
export type Triangle = z.infer<typeof triangle>;
export type Probability = z.infer<typeof probabilitySchema>;
export type Sweep = z.infer<typeof sweepSchema>;
export type Counter = z.infer<typeof counterSchema>;
export type Code = z.infer<typeof codeSchema>;
export type Shape = ReturnType<typeof triangleStats>;

export function samples(p: Calculator) {
  return Array.from(
    { length: p.count },
    (_, i) => p.from + ((p.to - p.from) * i) / (p.count - 1),
  );
}
export function plot(p: Calculator, x = samples(p)) {
  const y = series(p.formula, x, vars(p));
  return { x, y, min: Math.min(...y), max: Math.max(...y) };
}
export function sweep(p: Calculator, input: Sweep) {
  const rule = sweepSchema.parse(input);
  const values = samples(p);
  const f = expression(p.formula);
  return Array.from({ length: rule.steps }, (_, i) => {
    const value =
      rule.first + ((rule.last - rule.first) * i) / (rule.steps - 1);
    const v = { ...vars(p), [rule.key]: value };
    const y = values.map((x) => f.value({ ...v, x }));
    return {
      value,
      observed: f.value({ ...v, x: rule.at }),
      min: Math.min(...y),
      max: Math.max(...y),
      y,
    };
  });
}
export function counterexample(p: Calculator, check: Counter) {
  return numeric(
    rules.parse({
      ...counterSchema.parse(check),
      expression: p.formula,
      from: p.from,
      to: p.to,
      count: p.count,
    }),
    vars(p),
  );
}
export function probability(input: Probability) {
  const { trials, chance, seed, count, target } =
    probabilitySchema.parse(input);
  let s = seed;
  const buckets = Array<number>(trials + 1).fill(0);
  let total = 0,
    sumSquares = 0,
    success = 0;
  // Park–Miller minimal standard. Product is below 2^53.
  for (let i = 0; i < count; i++) {
    let n = 0;
    for (let j = 0; j < trials; j++) {
      s = (s * 16807) % 2147483647;
      if (s / 2147483647 < chance) n++;
    }
    buckets[n]++;
    total += n;
    sumSquares += n * n;
    if (n >= target) success++;
  }
  const exact = binomial(trials, chance);
  const estimate = success / count,
    expected = Math.min(
      1,
      exact.slice(target).reduce((a, b) => a + b, 0),
    );
  return {
    buckets,
    exact,
    success,
    estimate,
    expected,
    mean: total / count,
    variance: Math.max(0, sumSquares / count - (total / count) ** 2),
  };
}
export function matrix(input: number[][]) {
  const rows = gridSchema.parse(input);
  const cols = transpose(rows) as number[][];
  const determinant = rows.length === rows[0].length ? Number(det(rows)) : null;
  if (determinant !== null && !Number.isFinite(determinant))
    throw Error("행렬식이 유한 범위를 벗어났습니다.");
  const inverse =
    determinant !== null && determinant !== 0
      ? (inv(rows) as number[][])
      : null;
  if (inverse?.some((row) => row.some((v) => !Number.isFinite(v))))
    throw Error("역행렬을 계산할 수 없습니다.");
  return {
    determinant,
    inverse:
      inverse?.map((row) => row.map((n) => (Object.is(n, -0) ? 0 : n))) ?? null,
    transpose: cols,
  };
}
export function triangleStats(input: Triangle) {
  const [a, b, c] = triangle.parse(input);
  const [x, y] = a,
    [u, v] = b,
    [i, j] = c;
  const area = Math.abs((u - x) * (j - y) - (v - y) * (i - x)) / 2;
  const distance = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const sides = [distance(a, b), distance(b, c), distance(c, a)];
  const center: Point = [(x + u + i) / 3, (y + v + j) / 3];
  return { area, sides, perimeter: sides.reduce((d, n) => d + n, 0), center };
}
export const fmt = (x: number) =>
  Number.isFinite(x)
    ? Number(x.toPrecision(6)).toLocaleString("ko-KR", {
        maximumSignificantDigits: 6,
      })
    : "—";
