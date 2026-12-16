import {
  compileDecision,
  readDecision,
  type DecisionDomain,
  type Decision,
  type Choice,
} from "@workanything/ade-sdk/decision";
export type Field = {
  label: string;
  range: readonly [number, number];
  initial: number;
  step: number;
  unit?: string;
};
export type Fields = Record<string, Field>;
export const domain = (
  fields: Fields,
  labels: Record<string, string>,
): DecisionDomain => ({
  fields: Object.fromEntries(
    Object.entries(fields).map(([key, f]) => [key, f.range]),
  ),
  actions: Object.keys(labels),
});
export const numericFields: Fields = Object.fromEntries(
  ["a", "b", "c"].map((k) => [
    k,
    { label: k.toUpperCase(), range: [-1e9, 1e9], initial: 1, step: 0.01 },
  ]),
);
export const states = { high: "높음", neutral: "기본", low: "낮음" };
export const outputs = { high: 1, neutral: 0, low: -1 };
export const defaultTable: Decision = {
  rules: [
    { id: "first", all: [{ field: "a", op: "ge", value: 1 }], then: "high" },
  ],
  otherwise: "neutral",
};
export const symbols = { lt: "<", le: "≤", eq: "=", ge: "≥", gt: ">", ne: "≠" };
export const number = (v: number) =>
  v.toLocaleString("ko-KR", { maximumFractionDigits: 4 });
export function threshold(raw: unknown) {
  const table = readDecision(
    raw ?? defaultTable,
    domain(numericFields, states),
  );
  if (table.rules.some((r) => r.from !== undefined))
    throw Error("상태가 없는 규칙입니다.");
  return table;
}
export type Evaluation = {
  arguments: Record<string, number>;
  choice: Choice;
  value: number;
};
export function evaluate(
  raw: unknown,
  values: unknown,
  input: Record<string, number>,
): Evaluation {
  const table = threshold(raw);
  const program = compileDecision(table, domain(numericFields, states));
  const missing = program.fields.filter((key) => !Object.hasOwn(input, key));
  if (missing.length)
    throw Error(
      missing.map((k) => numericFields[k].label).join(", ") + " 입력 대기",
    );
  const choice = program.decide(input);
  const key = choice.action as keyof typeof outputs;
  const value =
    values && typeof values === "object" && Object.hasOwn(values, key)
      ? (values as Record<string, unknown>)[key]
      : outputs[key];
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error("출력값을 확인하세요.");
  return { arguments: input, choice, value };
}
