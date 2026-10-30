import * as Y from "yjs";
import Papa from "papaparse";
import { compare, type Operation } from "fast-json-patch";
import {
  insertObject,
  objectFromMap,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import { setSharedPath } from "./design";

export const DATA_KINDS = new Set([
  "json",
  "jsonschema",
  "table",
  "openapi",
  "request",
  "pdf",
  "audio",
  "video",
  "decision",
  "board",
]);
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type TableColumn = { id: string; label: string; order: number };
export type TableRow = {
  id: string;
  order: number;
  cells: Record<string, string>;
};
export type TableData = {
  columns: Record<string, TableColumn>;
  rows: Record<string, TableRow>;
};
export type Anchor = {
  kind:
    | "pdf"
    | "time"
    | "object"
    | "browser"
    | "image-point"
    | "json-change"
    | "git-line";
  git?: {
    path: string;
    side: "before" | "after";
    line: number;
    base: string;
    head: string;
    excerpt: string;
  };
  patch?: {
    op: string;
    path: string;
    before: string;
    after: string;
    targetId: string;
    targetTitle: string;
  };
  x?: number;
  y?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  page?: number;
  start?: number;
  end?: number;
  sourceRef?: string;
  sourceRevision?: string;
  sourceTitle?: string;
  sourceText?: string;
  sourceFingerprint?: string;
  browserRevision?: number;
  selector?: string;
  bounds?: { x: number; y: number; width: number; height: number };
};
export type ReviewComment = {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
  anchor: Anchor;
  status?: "open" | "resolved" | "needs-review";
};
export type ReviewOption = { id: string; title: string; order: number };
export type ReviewData = {
  namespace: "workanything.review.v1";
  status: "proposed" | "accepted" | "superseded";
  assigneeId?: string;
  relatedIds: Record<string, boolean>;
  reviewedRevision?: string;
  decidedBy?: string;
  decidedAt?: string;
  options: Record<string, ReviewOption>;
  votes: Record<string, string>;
  comments: Record<string, ReviewComment>;
};
export type BoardCard = {
  id: string;
  title: string;
  columnId: string;
  assigneeId?: string;
  relatedId?: string;
  order: number;
};
export type BoardData = {
  columns: Record<string, { id: string; title: string; order: number }>;
  cards: Record<string, BoardCard>;
};
export type HttpSnapshot = {
  id: string;
  order: number;
  observedAt: string;
  status: number;
  elapsedMs: number;
  truncated: boolean;
  body: string;
  contentType?: string;
  request: { method: string; url: string };
};
export type ApiEndpoint = {
  id: string;
  method: string;
  path: string;
  summary: string;
  operation: Record<string, unknown>;
  parameters: unknown[];
  requestBody: unknown;
  responses: Record<string, unknown>;
};
export const orderedData = <T extends { id: string; order: number }>(
  values: Record<string, T> | undefined,
): T[] =>
  Object.values(values ?? {})
    .filter(
      (value) =>
        value &&
        typeof value === "object" &&
        typeof value.id === "string" &&
        Number.isFinite(value.order),
    )
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
export function parseJson(
  text: string,
): { ok: true; value: JsonValue } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "JSON 원문을 확인하세요",
    };
  }
}
export function compareJson(before: JsonValue, after: JsonValue): Operation[] {
  if (before === after) return [];
  if (
    before === null ||
    after === null ||
    typeof before !== "object" ||
    typeof after !== "object"
  )
    return [{ op: "replace", path: "", value: after }];
  return compare(before, after);
}
export function tableFromCsv(source: string): TableData {
  const result = Papa.parse<string[]>(source, { skipEmptyLines: "greedy" });
  if (result.errors.length)
    throw new Error(
      result.errors
        .map((error) => `행 ${(error.row ?? 0) + 1}: ${error.message}`)
        .join(" · "),
    );
  if (!result.data.length) throw new Error("CSV가 비어 있습니다");
  const [headers, ...values] = result.data,
    width = Math.max(headers.length, ...values.map((row) => row.length));
  if (width > 100 || values.length > 1000 || width * values.length > 10000)
    throw new Error("표는 최대 100열·1000행·10000셀입니다");
  const columns = Array.from({ length: width }, (_, order) => ({
    id: crypto.randomUUID(),
    order,
    label: headers[order] || `열 ${order + 1}`,
  }));
  const rows = values.map((row, order) => ({
    id: crypto.randomUUID(),
    order,
    cells: Object.fromEntries(
      columns.map((column, index) => [column.id, row[index] ?? ""]),
    ),
  }));
  const table = {
    columns: Object.fromEntries(columns.map((column) => [column.id, column])),
    rows: Object.fromEntries(rows.map((row) => [row.id, row])),
  };
  if (new TextEncoder().encode(JSON.stringify(table)).length > 900 * 1024)
    throw new Error("표 데이터는 최대 900KiB입니다");
  return table;
}
export function tableToCsv(table: TableData): string {
  const columns = orderedData(table.columns);
  return Papa.unparse(
    {
      fields: columns.map((column) => column.label),
      data: orderedData(table.rows).map((row) =>
        columns.map((column) => row.cells[column.id] ?? ""),
      ),
    },
    { quotes: true, newline: "\r\n" },
  );
}
export function visibleRows(
  table: TableData,
  filter: string,
  sortColumn: string,
  descending = false,
): TableRow[] {
  const collator = new Intl.Collator("ko", {
    numeric: true,
    sensitivity: "base",
  });
  const rows = orderedData(table.rows).filter(
    (row) =>
      !filter ||
      Object.values(row.cells).some((value) =>
        String(value).toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
      ),
  );
  return sortColumn
    ? rows.sort(
        (a, b) =>
          (descending ? -1 : 1) *
            collator.compare(
              a.cells[sortColumn] ?? "",
              b.cells[sortColumn] ?? "",
            ) || a.order - b.order,
      )
    : rows;
}
export function parseOpenApi(source: string): {
  document: Record<string, unknown>;
  endpoints: ApiEndpoint[];
  servers: string[];
} {
  const parsed = parseJson(source);
  if (!parsed.ok)
    throw new Error(`OpenAPI 3 JSON 원문이 필요합니다: ${parsed.error}`);
  const document = parsed.value as Record<string, unknown>;
  if (
    !document ||
    typeof document !== "object" ||
    !String(document.openapi ?? "").startsWith("3.")
  )
    throw new Error(
      "OpenAPI 3.x JSON 명세를 입력하세요. YAML은 JSON으로 변환한 뒤 가져오세요.",
    );
  const methods = new Set([
    "get",
    "head",
    "post",
    "put",
    "patch",
    "delete",
    "options",
    "trace",
  ]);
  const endpoints: ApiEndpoint[] = [];
  for (const [path, item] of Object.entries(
    (document.paths ?? {}) as Record<string, Record<string, unknown>>,
  ))
    if (item && typeof item === "object")
      for (const [method, operation] of Object.entries(item))
        if (methods.has(method) && operation && typeof operation === "object") {
          const value = operation as Record<string, unknown>;
          endpoints.push({
            id: `${method.toUpperCase()} ${path}`,
            method: method.toUpperCase(),
            path,
            summary: String(value.summary ?? value.operationId ?? ""),
            operation: value,
            parameters: [
              ...(Array.isArray(item.parameters) ? item.parameters : []),
              ...(Array.isArray(value.parameters) ? value.parameters : []),
            ],
            requestBody: value.requestBody ?? null,
            responses: (value.responses ?? {}) as Record<string, unknown>,
          });
        }
  return {
    document,
    endpoints,
    servers: Array.isArray(document.servers)
      ? document.servers
          .map((item) => String((item as { url?: string }).url ?? ""))
          .filter(Boolean)
      : [],
  };
}
export function resolveLocalReference(
  document: unknown,
  value: unknown,
  seen: string[] = [],
): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const object = value as Record<string, unknown>;
  if (typeof object.$ref !== "string") return value;
  const ref = object.$ref;
  if (!ref.startsWith("#/"))
    return { ...object, referenceStatus: "외부 $ref는 자동 요청하지 않습니다" };
  if (seen.includes(ref) || seen.length > 16)
    return { ...object, referenceStatus: "순환 참조 · 원문 보존" };
  let result: unknown = document;
  for (const part of ref
    .slice(2)
    .split("/")
    .map((part) =>
      decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~"),
    ))
    result =
      result && typeof result === "object"
        ? (result as Record<string, unknown>)[part]
        : undefined;
  return result === undefined
    ? { ...object, referenceStatus: "참조 대상 없음" }
    : resolveLocalReference(document, result, seen.concat(ref));
}
export function publicTemplateUrl(value: string): string {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    url.username = "";
    url.password = "";
    url.hash = "";
    for (const [key, raw] of [...url.searchParams])
      url.searchParams.set(
        key,
        /^\{[\w-]+\}$/.test(raw) ? raw : `{${key.replace(/[^\w-]/g, "_")}}`,
      );
    return url.toString().replaceAll("%7B", "{").replaceAll("%7D", "}");
  } catch {
    return "";
  }
}
export function validateRequestUrl(value: string): URL {
  if (/\{[^}]*\}/.test(value))
    throw new Error("요청 URL의 변수 자리를 실제 값으로 채우세요");
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("계정정보 없는 HTTP(S) URL만 사용할 수 있습니다");
  return url;
}
export function formatTime(seconds: number): string {
  const millis = Math.round(
      Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 1000,
    ),
    whole = Math.floor(millis / 1000),
    fraction = millis % 1000;
  return `${Math.floor(whole / 3600)
    .toString()
    .padStart(2, "0")}:${Math.floor((whole / 60) % 60)
    .toString()
    .padStart(2, "0")}:${(whole % 60).toString().padStart(2, "0")}${
    fraction ? `.${fraction.toString().padStart(3, "0")}` : ""
  }`;
}
export function parseTime(value: string): number {
  const parts = value.trim().split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part)))
    throw new Error("시간은 초 또는 HH:MM:SS 형식입니다");
  const result = parts.reduce((sum, part) => sum * 60 + Number(part), 0);
  if (!Number.isFinite(result)) throw new Error("시간 범위를 확인하세요");
  return result;
}
export function reviewData(object: CanvasObject): ReviewData {
  const review = object.data.review as Partial<ReviewData> | undefined;
  return (
    review?.namespace === "workanything.review.v1"
      ? review
      : {
          namespace: "workanything.review.v1",
          status: "proposed",
          relatedIds: {},
          options: {},
          votes: {},
          comments: {},
        }
  ) as ReviewData;
}

export function reviewComments(object: CanvasObject): ReviewComment[] {
  return Object.values(reviewData(object).comments ?? {})
    .filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.createdAt === "string" &&
        typeof item.text === "string" &&
        item.anchor &&
        typeof item.anchor === "object",
    )
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
}
export function patchData(
  session: DocumentSession,
  id: string,
  changes: Record<string, unknown>,
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    const object = session.objects.get(id);
    if (!object) return;
    for (const [path, value] of Object.entries(changes))
      setSharedPath(object, `data.${path}`, value);
  });
  session.undoManager.stopCapturing();
}
export function addDataObjects(
  session: DocumentSession,
  objects: CanvasObject[],
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const object of objects) {
      insertObject(session.doc, object);
    }
  });
  session.undoManager.stopCapturing();
}
export function setCell(
  session: DocumentSession,
  id: string,
  rowId: string,
  columnId: string,
  value: string,
) {
  if (value.length > 65536) throw new Error("셀 값은 최대 64Ki 문자입니다");
  patchData(session, id, { [`table.rows.${rowId}.cells.${columnId}`]: value });
}
export function addComment(
  session: DocumentSession,
  object: CanvasObject,
  text: string,
  anchor: Anchor,
): string {
  if (!session.editable)
    throw new Error(
      "댓글을 남길 편집 권한이 없습니다. 작성 중인 내용은 유지됩니다.",
    );
  const current = session.objects.get(object.id);
  if (!current)
    throw new Error(
      "댓글을 남길 작업물이 삭제되었습니다. 작성 중인 내용은 유지됩니다.",
    );
  object = objectFromMap(current);
  text = text.trim();
  if (!text || text.length > 4000)
    throw new Error("댓글은 1~4,000자로 입력하세요.");
  if (
    object.data.review !== undefined &&
    (object.data.review as Partial<ReviewData> | undefined)?.namespace !==
      "workanything.review.v1"
  )
    throw new Error(
      "기존 검토 데이터는 읽기 전용입니다. 새 오브젝트를 사용하세요.",
    );
  const id = crypto.randomUUID();
  patchData(session, object.id, {
    ...(object.data.review === undefined
      ? { "review.namespace": "workanything.review.v1" }
      : {}),
    [`review.comments.${id}`]: {
      id,
      authorId: session.auth.user.id,
      authorName: session.auth.user.name,
      text,
      anchor: {
        ...anchor,
        sourceRef: anchor.sourceRef?.slice(0, 1000),
        sourceRevision: session.snapshot().revision,
        sourceTitle: object.title.slice(0, 100),
        sourceText: object.text.slice(0, 256),
      },
      status: "open",
      createdAt: new Date().toISOString(),
    },
  });
  return id;
}
export function vote(
  session: DocumentSession,
  objectId: string,
  optionId: string | undefined,
) {
  patchData(session, objectId, {
    [`review.votes.${session.auth.user.id}`]: optionId,
  });
}
export function createDataObject(
  kind: string,
  x: number,
  y: number,
  z: number,
  title?: string,
): CanvasObject {
  const names: Record<string, string> = {
    json: "JSON 트리",
    jsonschema: "JSON Schema",
    table: "표·CSV",
    openapi: "OpenAPI 명세",
    request: "API 요청",
    pdf: "PDF 문서",
    audio: "오디오",
    video: "동영상",
    decision: "검토와 의사결정",
    board: "작업 보드",
  };
  const object: CanvasObject = {
    id: crypto.randomUUID(),
    kind,
    title: title ?? names[kind] ?? kind,
    x,
    y,
    width: kind === "board" ? 760 : kind === "openapi" ? 640 : 540,
    height: kind === "pdf" ? 680 : kind === "audio" ? 260 : 400,
    z,
    color: "#ffffff",
    text: "",
    data: {
      review: {
        namespace: "workanything.review.v1",
        status: "proposed",
        relatedIds: {},
        options: {},
        votes: {},
        comments: {},
      },
    },
    contentVersion: 1,
  };
  if (kind === "json") object.text = "{}";
  if (kind === "jsonschema")
    object.text = JSON.stringify(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
      },
      null,
      2,
    );
  if (kind === "openapi")
    object.text = JSON.stringify(
      {
        openapi: "3.1.0",
        info: { title: "API 명세", version: "1.0.0" },
        paths: {},
      },
      null,
      2,
    );
  if (kind === "table") {
    const a = crypto.randomUUID(),
      b = crypto.randomUUID(),
      row = crypto.randomUUID();
    object.data.table = {
      columns: {
        [a]: { id: a, label: "항목", order: 0 },
        [b]: { id: b, label: "내용", order: 1 },
      },
      rows: { [row]: { id: row, order: 0, cells: { [a]: "", [b]: "" } } },
    };
  }
  if (kind === "request")
    object.data.request = { method: "GET", urlTemplate: "", snapshots: {} };
  if (["pdf", "audio", "video"].includes(kind)) object.data.media = {};
  if (kind === "decision") {
    const yes = crypto.randomUUID(),
      change = crypto.randomUUID();
    (object.data.review as ReviewData).options = {
      [yes]: { id: yes, title: "채택", order: 0 },
      [change]: { id: change, title: "보완 필요", order: 1 },
    };
  }
  if (kind === "board")
    object.data.board = {
      columns: {
        todo: { id: "todo", title: "할 일", order: 0 },
        doing: { id: "doing", title: "진행 중", order: 1 },
        done: { id: "done", title: "완료", order: 2 },
      },
      cards: {},
    };
  return object;
}
export const BOARD_TEMPLATES = [
  { id: "feature", title: "기능 검토" },
  { id: "api", title: "API 설계" },
  { id: "bug", title: "버그 재현" },
] as const;
export function boardTemplate(
  id: (typeof BOARD_TEMPLATES)[number]["id"],
  x = 80,
  y = 100,
  z = 0,
): CanvasObject[] {
  const title = BOARD_TEMPLATES.find((item) => item.id === id)!.title;
  const section: CanvasObject = {
    id: crypto.randomUUID(),
    kind: "section",
    title,
    x,
    y,
    width: 1280,
    height: 920,
    z,
    color: "#edf2ff",
    text: "",
    data: { template: { id, version: 1 } },
    contentVersion: 1,
  };
  const a = createDataObject(
      id === "api" ? "openapi" : "board",
      x + 32,
      y + 48,
      z + 1,
      id === "feature"
        ? "구현·검토 작업"
        : id === "api"
          ? "API 계약"
          : "재현·수정 작업",
    ),
    b = createDataObject(
      id === "api" ? "request" : id === "bug" ? "table" : "jsonschema",
      x + 720,
      y + 48,
      z + 2,
      id === "feature"
        ? "인수 데이터 계약"
        : id === "api"
          ? "명시적 요청 검증"
          : "기대·실제 결과",
    ),
    decision = createDataObject(
      "decision",
      x + 32,
      y + 500,
      z + 3,
      `${title} 결정`,
    );
  a.width = 640;
  b.width = 480;
  decision.width = 1160;
  decision.height = 340;
  decision.text =
    id === "feature"
      ? "검토 이유와 인수 조건을 기록하세요."
      : id === "api"
        ? "요청·응답 계약과 선택 이유를 기록하세요."
        : "재현 단계, 수정 근거와 재검증 결과를 기록하세요.";
  for (const object of [a, b, decision]) object.parentId = section.id;
  (decision.data.review as ReviewData).relatedIds = {
    [a.id]: true,
    [b.id]: true,
  };
  return [section, a, b, decision];
}
