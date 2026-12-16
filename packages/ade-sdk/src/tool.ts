/** JSON-only tool recipes. Inputs, current permissions and project object IDs
 * belong to the host. No executable, HTML, URL or implicit file access. */
export const toolRanges = {
  experience: {
    base: [1, 100000, 1, 100],
    growth: [1, 1.5, 0.01, 1.25],
    levels: [2, 100, 1, 100],
  },
  easing: {
    startSlope: [-2, 4, 0.05, 0],
    endSlope: [-2, 4, 0.05, 0],
    seconds: [0.1, 10, 0.1, 1],
    fps: [10, 60, 1, 30],
  },
  probability: {
    chance: [0, 1, 0.001, 0.05],
    attempts: [1, 500, 1, 100],
    minimum: [1, 500, 1, 1],
  },
  items: {
    seed: [1, 100000, 1, 7341],
    count: [1, 500, 1, 12],
    level: [1, 100, 1, 5],
  },
  formula: {
    a: [-100, 100, 0.01, 1],
    b: [-100, 100, 0.01, 0],
    from: [-10000, 10000, 0.01, -5],
    to: [-10000, 10000, 0.01, 5],
    count: [2, 1000, 1, 201],
  },
  conversion: {
    scale: [-1000, 1000, 0.01, 1],
    offset: [-10000, 10000, 0.01, 0],
  },
  palette: {
    count: [2, 24, 1, 6],
    spread: [0, 360, 1, 170],
    lightness: [0.05, 0.95, 0.01, 0.55],
  },
  sprites: { columns: [1, 32, 1, 4], rows: [1, 32, 1, 4], fps: [1, 60, 1, 12] },
  manager: {},
} as const;
export type ToolKind = keyof typeof toolRanges;
export type Values<K extends ToolKind> = {
  [P in keyof (typeof toolRanges)[K]]: number;
};
export type ToolSpec<K extends ToolKind = ToolKind> = {
  namespace: "workanything.tool.v1";
  kind: K;
  title: string;
  values: Values<K>;
  expression?: string;
  color?: string;
};
export type Field = [
  name: string,
  range: readonly [number, number, number, number],
];
export function toolFields(kind: ToolKind): Field[] {
  if (!Object.hasOwn(toolRanges, kind)) throw Error("UNKNOWN_TOOL");
  return Object.entries(toolRanges[kind]) as Field[];
}
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
export function readTool(value: unknown): ToolSpec {
  if (
    !record(value) ||
    value.namespace !== "workanything.tool.v1" ||
    typeof value.kind !== "string" ||
    !Object.hasOwn(toolRanges, value.kind) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    value.title.length > 120 ||
    !record(value.values) ||
    Object.keys(value).some(
      (k) =>
        ![
          "namespace",
          "kind",
          "title",
          "values",
          "expression",
          "color",
        ].includes(k),
    )
  )
    throw Error("INVALID_TOOL");
  const kind = value.kind as ToolKind;
  const fields = toolFields(kind);
  const values: Record<string, number> = {};
  if (Object.keys(value.values).length !== fields.length)
    throw Error("INVALID_FIELDS");
  for (const [name, [min, max, step]] of fields) {
    const n = value.values[name];
    if (
      typeof n !== "number" ||
      !Number.isFinite(n) ||
      n < min ||
      n > max ||
      Math.abs((n - min) / step - Math.round((n - min) / step)) > 1e-6
    )
      throw Error("INVALID_VALUE " + name);
    values[name] = n;
  }
  const out: ToolSpec = {
    namespace: "workanything.tool.v1",
    kind,
    title: value.title.trim(),
    values,
  };
  if (value.expression !== undefined) {
    if (
      kind !== "formula" ||
      typeof value.expression !== "string" ||
      !value.expression.trim() ||
      value.expression.length > 500 ||
      !/^[a-zA-Z0-9+*/^%(),.\s-]+$/.test(value.expression)
    )
      throw Error("INVALID_EXPRESSION");
    out.expression = value.expression;
  }
  if (value.color !== undefined) {
    if (
      kind !== "palette" ||
      typeof value.color !== "string" ||
      !/^#[a-f0-9]{6}$/i.test(value.color)
    )
      throw Error("INVALID_COLOR");
    out.color = value.color;
  }
  if (kind === "formula" && values.from >= values.to)
    throw Error("INVALID_RANGE");
  if (kind === "probability" && values.minimum > values.attempts)
    throw Error("INVALID_MINIMUM");
  return out;
}
export function defineTool<K extends ToolKind>(
  kind: K,
  title: string,
  options: {
    values?: Partial<Values<K>>;
    expression?: string;
    color?: string;
  } = {},
): ToolSpec<K> {
  const values = Object.fromEntries(
    toolFields(kind).map(([name, range]) => [name, range[3]]),
  );
  return readTool({
    namespace: "workanything.tool.v1",
    kind,
    title,
    ...options,
    values: { ...values, ...options.values },
  }) as ToolSpec<K>;
}
export function experienceCurve(spec: ToolSpec<"experience">) {
  const { base, growth, levels } = readTool(spec)
    .values as Values<"experience">;
  let total = 0;
  return Array.from({ length: levels }, (_, i) => {
    const required = Math.round(base * growth ** i);
    total += required;
    if (!Number.isSafeInteger(total)) throw Error("INTEGER_OVERFLOW");
    return { level: i + 1, required, total };
  });
}
