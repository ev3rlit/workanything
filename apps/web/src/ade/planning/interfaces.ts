import { z } from "zod";
import { validateJsonSchema } from "../../jsonSchemaValidation";
const key = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/);
const type = z.enum(["INTEGER", "TEXT", "REAL", "BLOB", "NUMERIC"]);
const column = z.object({
  name: key,
  type,
  required: z.boolean(),
  primary: z.boolean(),
  reference: z.string().max(130).optional(),
});
const table = z.object({ name: key, columns: z.array(column).min(1).max(100) });
export const schema = z.array(table).max(40);
export type Schema = z.infer<typeof schema>;
export type Table = z.infer<typeof table>;
const quote = (s: string) => '"' + s + '"';
export function readSchema(raw: unknown) {
  const tables = schema.safeParse(raw);
  if (!tables.success)
    throw Error(
      "영문·숫자·밑줄로 테이블과 열 이름을 적으세요. 첫 글자는 숫자가 될 수 없습니다.",
    );
  const rows = tables.data;
  if (new Set(rows.map((r) => r.name.toLowerCase())).size !== rows.length)
    throw Error("같은 이름의 테이블이 있습니다.");
  const relations = new Map<
    string,
    { from: string; to: string; label: string }
  >();
  for (const record of rows) {
    if (/^sqlite_/i.test(record.name)) throw Error("예약된 테이블 이름입니다.");
    if (
      new Set(record.columns.map((c) => c.name.toLowerCase())).size !==
      record.columns.length
    )
      throw Error(record.name + " 열 이름 중복");
    if (record.columns.filter((c) => c.primary).length !== 1)
      throw Error(record.name + " 기본 키 하나를 지정하세요.");
    for (const c of record.columns) {
      if (!c.reference) continue;
      const [name, target, extra] = c.reference.split(".");
      const parent = rows
        .find((t) => t.name === name)
        ?.columns.find((col) => col.name === target);
      if (!parent?.primary || extra !== undefined || parent.type !== c.type)
        throw Error(
          record.name +
            "." +
            c.name +
            " → " +
            c.reference +
            " · 같은 타입의 기본 키를 확인하세요.",
        );
      if (name !== record.name)
        relations.set(name + "." + record.name, {
          from: name,
          to: record.name,
          label: "1:N",
        });
    }
  }
  const sql = [
    "PRAGMA foreign_keys = ON;",
    ...rows.map(
      (t) =>
        "CREATE TABLE " +
        quote(t.name) +
        " (\n" +
        t.columns
          .map((c) => {
            const reference = c.reference?.split(".");
            return (
              "  " +
              quote(c.name) +
              " " +
              c.type +
              (c.primary ? " PRIMARY KEY" : "") +
              (c.required || c.primary ? " NOT NULL" : "") +
              (reference
                ? " REFERENCES " +
                  quote(reference[0]) +
                  "(" +
                  quote(reference[1]) +
                  ")"
                : "")
            );
          })
          .join(",\n") +
        "\n);",
    ),
  ].join("\n\n");
  return { tables: rows, links: [...relations.values()], sql };
}
export function parseTable(name: string, body: string): Table {
  const columns = body
    .trim()
    .split(/\n/)
    .filter((s) => s.trim())
    .map((line, i) => {
      const [field, t, ...flags] = line.trim().split(/\s+/);
      const options = flags.map((f) => f.toUpperCase());
      const arrow = options.indexOf("->");
      if (
        !type.safeParse(t?.toUpperCase()).success ||
        flags.some(
          (_, j) =>
            !["PK", "REQUIRED", "->"].includes(options[j]) &&
            !(arrow !== -1 && j === arrow + 1),
        ) ||
        (arrow !== -1 &&
          (arrow !== options.length - 2 ||
            flags[arrow + 1].split(".").length !== 2))
      )
        throw Error(i + 1 + "행의 타입 또는 키를 확인하세요.");
      const primary = options.includes("PK");
      return {
        name: field,
        type: t.toUpperCase(),
        required: primary || options.includes("REQUIRED"),
        primary,
        ...(arrow !== -1 ? { reference: flags[arrow + 1] } : {}),
      };
    });
  const result = table.safeParse({ name: name.trim(), columns });
  if (!result.success)
    throw Error(
      "테이블 이름과 열을 확인하세요. 한 줄에 이름, 타입과 키를 적으세요.",
    );
  return result.data;
}
export function printTable(t: Table) {
  return t.columns
    .map(
      (c) =>
        c.name +
        " " +
        c.type +
        (c.primary ? " PK" : c.required ? " REQUIRED" : "") +
        (c.reference ? " -> " + c.reference : ""),
    )
    .join("\n");
}
export const contract = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  path: z
    .string()
    .min(1)
    .max(400)
    .regex(/^\/(?!\/)[a-zA-Z0-9_~{}./-]*$/)
    .refine((s) =>
      s
        .split("/")
        .every((part) => !/[{}]/.test(part) || /^\{[A-Za-z_]\w*\}$/.test(part)),
    )
    .default("/"),
  status: z.number().int().min(100).max(599).default(200),
  schema: z.string().max(64000).default('{"type":"object"}'),
  request: z.string().max(160).default(""),
});
export type Contract = z.infer<typeof contract>;
export function responseSchema(text: string) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw Error("JSON Schema 구문을 확인하세요.");
  }
  if (!raw || Array.isArray(raw) || typeof raw !== "object")
    throw Error("응답 조건은 JSON Schema 오브젝트여야 합니다.");
  return raw;
}
export function specification(raw: Contract) {
  const { method, path, status, schema } = contract.parse(raw);
  const parameters = [
    ...new Set([...path.matchAll(/\{([A-Za-z_]\w*)\}/g)].map((m) => m[1])),
  ].map((name) => ({
    in: "path",
    name,
    required: true,
    schema: { type: "string" },
  }));
  return {
    openapi: "3.1.0",
    info: { title: method + " " + path, version: "1.0.0" },
    paths: {
      [path]: {
        [method.toLowerCase()]: {
          ...(parameters.length ? { parameters } : {}),
          responses: {
            [status]: {
              description: "Response",
              content: {
                "application/json": { schema: responseSchema(schema) },
              },
            },
          },
        },
      },
    },
  };
}
export function matchesPath(template: string, path: string) {
  const names = template.split("/"),
    parts = path.split(/[?#]/)[0].split("/");
  return (
    names.length === parts.length &&
    names.every(
      (part, i) =>
        part === parts[i] ||
        (/^\{[A-Za-z_]\w*\}$/.test(part) && parts[i].length > 0),
    )
  );
}
export async function validateResponse(
  config: Contract,
  snapshot: {
    status: number;
    body: string;
    truncated: boolean;
    request: { url: string; method: string };
  },
  signal: AbortSignal,
) {
  if (snapshot.truncated)
    return {
      status: "skipped" as const,
      messages: ["응답이 잘려 전체 검사를 실행하지 못했습니다."],
    };
  const messages: string[] = [];
  if (config.method !== snapshot.request.method)
    messages.push("메서드가 다릅니다.");
  let path = snapshot.request.url;
  if (/^https?:\/\//i.test(path)) path = new URL(path).pathname;
  if (!matchesPath(config.path, path)) messages.push("요청 경로가 다릅니다.");
  if (config.status !== snapshot.status)
    messages.push("상태 " + snapshot.status + " · 예상 " + config.status);
  let body: unknown,
    valid = true;
  try {
    body = JSON.parse(snapshot.body);
  } catch {
    messages.push("응답 본문이 JSON 형식이 아닙니다.");
    valid = false;
  }
  if (valid) {
    const result = await validateJsonSchema(
      responseSchema(config.schema),
      body,
      signal,
    );
    if (!result.valid)
      messages.push(...result.errors.map((m) => m.path + " · " + m.message));
  }
  return {
    status: messages.length ? ("failed" as const) : ("passed" as const),
    messages,
  };
}
