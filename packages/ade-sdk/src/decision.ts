/** Deterministic, ordered transitions over the numeric fields exposed by a tool.
 * Each invocation checks one snapshot, returns at the first match, and never
 * updates its inputs. The owner decides when to advance the current state.
 */
export const comparisons = ["lt", "le", "eq", "ge", "gt", "ne"] as const;
export type Comparison = (typeof comparisons)[number];
export type Condition = { field: string; op: Comparison; value: number };
export type Transition<Action extends string = string> = {
  id: string;
  from?: Action;
  all: Condition[];
  then: Action;
};
export type Decision<Action extends string = string> = {
  rules: Transition<Action>[];
  otherwise: Action;
};
export type DecisionDomain<Action extends string = string> = {
  fields: Readonly<Record<string, readonly [number, number]>>;
  actions: readonly Action[];
};
export type Choice<Action extends string = string> = {
  index: number;
  action: Action;
};
export class DecisionError extends Error {
  constructor(
    readonly code:
      "schema" | "range" | "field" | "action" | "duplicate" | "size",
    readonly id?: string,
  ) {
    super("Invalid decision: " + code + (id ? " (" + id + ")" : ""));
  }
}
function valid(x: unknown): x is string {
  return typeof x === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(x);
}
function shape(row: unknown, keys: string[], from = false) {
  if (
    !row ||
    typeof row !== "object" ||
    Array.isArray(row) ||
    keys.some((key) => !Object.hasOwn(row, key)) ||
    Object.keys(row).some(
      (key) => !keys.includes(key) && (!from || key !== "from"),
    )
  )
    throw new DecisionError("schema");
}
export function matchesCondition(x: number, { op, value: y }: Condition) {
  switch (op) {
    case "lt":
      return x < y;
    case "le":
      return x <= y;
    case "eq":
      return x === y;
    case "ge":
      return x >= y;
    case "gt":
      return x > y;
    case "ne":
      return x !== y;
  }
}
export function readDecision<A extends string>(
  raw: unknown,
  domain: DecisionDomain<A>,
): Decision<A> {
  const actions = new Set(domain.actions);
  if (!actions.size || actions.size > 64 || [...actions].some((k) => !valid(k)))
    throw new DecisionError("action");
  const fields = Object.entries(domain.fields);
  if (
    !fields.length ||
    fields.length > 64 ||
    fields.some(
      ([k, v]) =>
        !valid(k) ||
        !Array.isArray(v) ||
        v.length !== 2 ||
        !v.every(Number.isFinite) ||
        v[0] > v[1],
    )
  )
    throw new DecisionError("field");
  shape(raw, ["rules", "otherwise"]);
  const { rules, otherwise } = raw as Decision<A>;
  if (!Array.isArray(rules) || rules.length > 24)
    throw new DecisionError("size");
  if (!actions.has(otherwise)) throw new DecisionError("action");
  const seen = new Set<string>();
  const rows = Array.from(rules, (row) => {
    shape(row, ["id", "then", "all"], true);
    if (!valid(row.id)) throw new DecisionError("schema");
    if (seen.has(row.id)) throw new DecisionError("duplicate", row.id);
    seen.add(row.id);
    if (
      !actions.has(row.then) ||
      (row.from !== undefined && !actions.has(row.from))
    )
      throw new DecisionError("action", row.id);
    if (!Array.isArray(row.all) || row.all.length < 1 || row.all.length > 6)
      throw new DecisionError("size", row.id);
    const all = Array.from(row.all, (test) => {
      shape(test, ["field", "op", "value"]);
      const { field, op, value } = test;
      if (!valid(field) || !Object.hasOwn(domain.fields, field))
        throw new DecisionError("field", row.id);
      if (!comparisons.includes(op)) throw new DecisionError("schema", row.id);
      const [lo, hi] = domain.fields[field];
      if (!Number.isFinite(value) || value < lo || value > hi)
        throw new DecisionError("range", row.id);
      return { field, op, value };
    });
    return {
      id: row.id,
      all,
      then: row.then,
      ...(row.from === undefined ? {} : { from: row.from }),
    };
  });
  return { rules: rows, otherwise };
}
export function compileDecision<A extends string>(
  raw: Decision<A>,
  domain: DecisionDomain<A>,
) {
  const { rules, otherwise } = readDecision(raw, domain);
  const fields = Array.from(
    new Set(rules.flatMap((row) => row.all.map((c) => c.field))),
  );
  const actions = domain.actions.slice();
  const choices = rules.map((row, index) =>
    Object.freeze({ index, action: row.then }),
  );
  const fallback = Object.freeze({ index: rules.length, action: otherwise });
  function decide(
    input: Readonly<Record<string, number>>,
    from?: A,
  ): Readonly<Choice<A>> {
    if (from !== undefined && !actions.includes(from))
      throw new DecisionError("action");
    for (const name of fields) {
      if (
        !input ||
        !Object.hasOwn(input, name) ||
        !Number.isFinite(input[name])
      )
        throw new DecisionError("field", name);
    }
    outer: for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule.from !== undefined && rule.from !== from) continue;
      for (const test of rule.all)
        if (!matchesCondition(input[test.field], test)) continue outer;
      return choices[i];
    }
    return fallback;
  }
  return { decide, fields: Object.freeze(fields) };
}
