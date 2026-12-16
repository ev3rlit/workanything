/** Editable scalar fields shared by canvas renderers, tools and offline clients.
 * User data never names a shader variable or contributes executable code.
 * A node evaluates once per sample. Cycles in inactive branches are rejected. */
export const arity = Object.freeze({
  u: 0,
  v: 0,
  number: 0,
  wave: 1,
  absolute: 1,
  invert: 1,
  square: 1,
  smooth: 1,
  add: 2,
  subtract: 2,
  multiply: 2,
  min: 2,
  max: 2,
} as const);
export type ScalarKind = keyof typeof arity;
export type ScalarNode =
  | { id: string; op: "u" | "v" }
  | { id: string; op: "number"; value: number }
  | {
      id: string;
      op: "wave" | "absolute" | "invert" | "square" | "smooth";
      inputs: [string];
    }
  | {
      id: string;
      op: "add" | "subtract" | "multiply" | "min" | "max";
      inputs: [string, string];
    };
export type ScalarGraph = { nodes: ScalarNode[]; output: string };
type Problem = "limit" | "cycle" | "missing" | "duplicate" | "shape" | "number";
export class ScalarGraphError extends Error {
  constructor(
    readonly code: Problem,
    readonly node?: string,
  ) {
    super("Invalid scalar graph: " + code);
  }
}
const fail = (code: Problem, node?: string): never => {
  throw new ScalarGraphError(code, node);
};
function exact(input: unknown, keys: string[]) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    keys.length !== Object.keys(input).length ||
    keys.some((key) => !Object.hasOwn(input, key))
  )
    fail("shape");
}
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value);
export const inputsOf = (node: ScalarNode): readonly string[] =>
  "inputs" in node ? node.inputs : [];
function valueOf(raw: unknown) {
  if (typeof raw !== "number" || !Number.isFinite(raw) || Math.abs(raw) > 1000)
    return fail("number");
  return Math.round(raw * 1e6) / 1e6;
}
function parseNode(raw: unknown): ScalarNode {
  const { id, op, inputs, value } = (raw ?? {}) as Record<string, unknown>;
  if (!validId(id) || typeof op !== "string" || !Object.hasOwn(arity, op))
    return fail("shape");
  if (op === "number") {
    exact(raw, ["id", "op", "value"]);
    return { id, op, value: valueOf(value) };
  }
  if (op === "u" || op === "v") {
    exact(raw, ["id", "op"]);
    return { id, op };
  }
  exact(raw, ["id", "op", "inputs"]);
  if (
    !Array.isArray(inputs) ||
    inputs.length !== arity[op as ScalarKind] ||
    !Array.from(inputs).every(validId)
  )
    return fail("shape", id);
  return { id, op, inputs: [...inputs] } as ScalarNode;
}
function inspect(raw: unknown) {
  exact(raw, ["nodes", "output"]);
  const { nodes, output } = raw as ScalarGraph;
  if (
    !Array.isArray(nodes) ||
    !nodes.length ||
    nodes.length > 32 ||
    !validId(output)
  )
    return fail("limit");
  const graph: ScalarGraph = { nodes: Array.from(nodes, parseNode), output };
  const byId = new Map<string, ScalarNode>();
  for (const node of graph.nodes) {
    if (byId.has(node.id)) fail("duplicate", node.id);
    byId.set(node.id, node);
  }
  const active = new Set<string>(),
    visited = new Set<string>(),
    order: ScalarNode[] = [];
  const visit = (id: string) => {
    if (visited.has(id)) return;
    if (active.has(id)) fail("cycle", id);
    const node = byId.get(id);
    if (!node) return fail("missing", id);
    active.add(id);
    inputsOf(node).forEach(visit);
    active.delete(id);
    visited.add(id);
    order.push(node);
  };
  visit(output);
  const used = order.length;
  for (const node of graph.nodes) visit(node.id);
  return { graph, order, used };
}
export const scalarGraph = { parse: (raw: unknown) => inspect(raw).graph };
const clip = (n: number) => Math.max(-1000, Math.min(1000, n));
function evaluate(
  node: ScalarNode,
  x: number,
  y: number,
  u: number,
  v: number,
  frequency: number,
): number {
  switch (node.op) {
    case "u":
      return u;
    case "v":
      return v;
    case "number":
      return node.value;
    case "wave":
      return Math.sin(2 * Math.PI * x * frequency);
    case "absolute":
      return Math.abs(x);
    case "invert":
      return 1 - x;
    case "square":
      return x * x;
    case "smooth": {
      const a = Math.max(0, Math.min(1, x));
      return a * a * (3 - 2 * a);
    }
    case "add":
      return x + y;
    case "subtract":
      return x - y;
    case "multiply":
      return x * y;
    case "min":
      return Math.min(x, y);
    case "max":
      return Math.max(x, y);
  }
}
function expression(
  node: ScalarNode,
  x: string,
  y: string,
  glsl: boolean,
): string {
  switch (node.op) {
    case "u":
    case "v":
      return glsl ? (node.op === "u" ? "waUv.x" : "waUv.y") : node.op;
    case "number":
      return node.value.toFixed(6);
    case "wave":
      return "sin(" + (glsl ? "waK" : "2πf") + " * " + x + ")";
    case "absolute":
      return "abs(" + x + ")";
    case "invert":
      return "1.0 - " + x;
    case "square":
      return x + " * " + x;
    case "smooth":
      return "smoothstep(0.0, 1.0, " + x + ")";
    case "add":
      return x + " + " + y;
    case "subtract":
      return x + " - " + y;
    case "multiply":
      return x + " * " + y;
    case "min":
    case "max":
      return node.op + "(" + x + ", " + y + ")";
  }
}
/** Mask result in [0,1]. The GLSL fragment reads vec2 waUv and writes float waMask. */
export function compileScalarGraph(raw: ScalarGraph, frequency = 1) {
  const { graph, order, used } = inspect(raw);
  const rate = valueOf(frequency);
  const numbers = new Map(order.map((node, i) => [node.id, i]));
  const steps = order.slice(0, used).map((node, i) => {
    const [x, y] = inputsOf(node).map((id) => numbers.get(id)!);
    const name = (index: number) => "waS" + index;
    const formula = expression(node, "s" + x, "s" + y, false);
    const glsl =
      "float " +
      name(i) +
      " = clamp(" +
      expression(node, name(x), name(y), true) +
      ", -1000.0, 1000.0);";
    return { node, x, y, glsl, formula: "s" + i + " = " + formula };
  });
  const glsl = [
    "float waK = 6.28318530718 * " + rate.toFixed(6) + ";",
    ...steps.map((s) => s.glsl),
    "float waMask = clamp(waS" + (used - 1) + ", 0.0, 1.0);",
  ].join("\n");
  const values = new Float64Array(used);
  function sample(u: number, v: number) {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return fail("number");
    for (let i = 0; i < used; i++) {
      const { node, x, y } = steps[i];
      values[i] = clip(evaluate(node, values[x], values[y], u, v, rate));
    }
    return Math.min(1, Math.max(0, values[used - 1]));
  }
  return {
    graph,
    active: steps.map((s) => s.node.id),
    formula: steps.map((s) => s.formula).join("\n"),
    glsl,
    sample,
  };
}
