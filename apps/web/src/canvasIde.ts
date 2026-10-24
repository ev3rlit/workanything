import * as Y from "yjs";
import Papa from "papaparse";
import { readAsset } from "./assetSource";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "./document";

export const IDE_PROJECT_NAMESPACE = "workanything.ide-project.v1";
export const IDE_FILE_NAMESPACE = "workanything.ide-file.v1";
export const IDE_VIEW_NAMESPACE = "workanything.ide-view.v1";
export const IDE_TEXT_LIMIT = 1_000_000;
export type IdeProfile = {
  id: string;
  kind: "web-static";
  version: 1;
  lockFileId?: string;
};
export type IdeEntry = { id: string; fileId: string; profileId: string };
export type IdeProject = {
  namespace: typeof IDE_PROJECT_NAMESPACE;
  version: 1;
  source: "managed";
  entries: Record<string, IdeEntry>;
  profiles: Record<string, IdeProfile>;
};
export type IdeFile = {
  namespace: typeof IDE_FILE_NAMESPACE;
  projectId: string;
  path: string;
  mediaType: string;
  encoding: "utf-8" | "binary";
  assetRef?: string;
  deleted?: boolean;
};
export type IdeViewKind = "code" | "table" | "document" | "runtime";
export type IdeView = {
  namespace: typeof IDE_VIEW_NAMESPACE;
  projectId: string;
  targetId: string;
  view: IdeViewKind;
};
const encoder = new TextEncoder();
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const only = (value: Record<string, unknown>, fields: string[]) =>
  Object.keys(value).every((key) => fields.includes(key));
export const validIdeId = (value: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const validIdeMime = (value: string): boolean =>
  value.length <= 128 &&
  /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(value);
const validIdeAsset = (value: string): boolean =>
  /^personal-asset:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  ) ||
  (value.startsWith("/api/assets/") && validIdeId(value.slice(12)));
const validWrapper = (object: CanvasObject, name: string): boolean =>
  object.contentVersion === 1 &&
  validIdeId(object.id) &&
  only(object.data, [name, "review", "hidden", "locked"]) &&
  (object.data.hidden === undefined ||
    typeof object.data.hidden === "boolean") &&
  (object.data.locked === undefined || typeof object.data.locked === "boolean");
export function validIdePath(path: string): boolean {
  return (
    path.length > 0 &&
    encoder.encode(path).length <= 1024 &&
    !/[\\\u0000-\u001f\u007f-\u009f%?#:]/.test(path) &&
    !path.startsWith("/") &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}
export function readIdeProject(
  object: CanvasObject | undefined,
): IdeProject | undefined {
  const value = object?.data.ide;
  if (
    object?.kind !== "ide-project" ||
    !validWrapper(object, "ide") ||
    object.text !== "" ||
    !record(value) ||
    value.namespace !== IDE_PROJECT_NAMESPACE ||
    value.version !== 1 ||
    value.source !== "managed" ||
    !record(value.entries) ||
    !record(value.profiles) ||
    Object.keys(value.entries).length > 128 ||
    Object.keys(value.profiles).length > 32 ||
    !only(value, ["namespace", "version", "source", "entries", "profiles"])
  )
    return;
  for (const [id, entry] of Object.entries(value.entries))
    if (
      !record(entry) ||
      entry.id !== id ||
      !validIdeId(id) ||
      typeof entry.fileId !== "string" ||
      typeof entry.profileId !== "string" ||
      !validIdeId(entry.fileId) ||
      !validIdeId(entry.profileId) ||
      !only(entry, ["id", "fileId", "profileId"])
    )
      return;
  for (const [id, profile] of Object.entries(value.profiles))
    if (
      !record(profile) ||
      profile.id !== id ||
      !validIdeId(id) ||
      profile.kind !== "web-static" ||
      profile.version !== 1 ||
      (profile.lockFileId !== undefined &&
        (typeof profile.lockFileId !== "string" ||
          !validIdeId(profile.lockFileId))) ||
      !only(profile, ["id", "kind", "version", "lockFileId"])
    )
      return;
  return value as IdeProject;
}
export function readIdeFile(
  object: CanvasObject | undefined,
): IdeFile | undefined {
  const value = object?.data.ideFile;
  if (
    object?.kind !== "ide-file" ||
    !validWrapper(object, "ideFile") ||
    !record(value) ||
    value.namespace !== IDE_FILE_NAMESPACE ||
    typeof value.projectId !== "string" ||
    !validIdeId(value.projectId) ||
    typeof value.path !== "string" ||
    !validIdePath(value.path) ||
    typeof value.mediaType !== "string" ||
    !validIdeMime(value.mediaType) ||
    !["utf-8", "binary"].includes(String(value.encoding)) ||
    (value.deleted !== undefined && typeof value.deleted !== "boolean") ||
    (value.assetRef !== undefined &&
      (typeof value.assetRef !== "string" || !validIdeAsset(value.assetRef))) ||
    (value.encoding === "binary" &&
      (object.text !== "" || typeof value.assetRef !== "string")) ||
    (value.encoding === "utf-8" && value.assetRef !== undefined) ||
    !only(value, [
      "namespace",
      "projectId",
      "path",
      "mediaType",
      "encoding",
      "assetRef",
      "deleted",
    ])
  )
    return;
  return value as IdeFile;
}
/** Metadata remains readable when an old/recovery body exceeds today's writer limit. */
export function ideFileTextIssue(object: CanvasObject): string | undefined {
  const file = readIdeFile(object);
  if (
    file?.encoding === "utf-8" &&
    encoder.encode(object.text).length > IDE_TEXT_LIMIT
  )
    return `${file.path}: UTF-8 텍스트는 최대 1,000,000바이트입니다. 원문은 보존되어 있습니다.`;
}
export function readIdeView(
  object: CanvasObject | undefined,
): IdeView | undefined {
  const value = object?.data.ideView;
  if (
    object?.kind !== "ide-view" ||
    !validWrapper(object, "ideView") ||
    object.text !== "" ||
    !record(value) ||
    value.namespace !== IDE_VIEW_NAMESPACE ||
    typeof value.projectId !== "string" ||
    !validIdeId(value.projectId) ||
    typeof value.targetId !== "string" ||
    !validIdeId(value.targetId) ||
    !["code", "table", "document", "runtime"].includes(String(value.view)) ||
    !only(value, ["namespace", "projectId", "targetId", "view"])
  )
    return;
  return value as IdeView;
}
/** Client import preflight mirrors the shared writer's namespaced file boundary. */
export function assertIdeObjectSet(
  objects: CanvasObject[],
  options: { allowOversizedText?: boolean } = {},
) {
  const index = new Map(objects.map((object) => [object.id, object])),
    paths = new Set<string>();
  const projectOf = (id: string) => {
    const object = index.get(id);
    if (object && !readIdeProject(object))
      throw new Error("IDE 참조가 다른 종류의 오브젝트를 가리킵니다.");
  };
  for (const object of objects) {
    const project = readIdeProject(object),
      file = readIdeFile(object),
      view = readIdeView(object);
    if (
      ["ide-project", "ide-file", "ide-view"].includes(object.kind) &&
      !project &&
      !file &&
      !view
    )
      throw new Error(
        "지원하지 않는 IDE 파일·보기·프로젝트 형식입니다. 원본을 보존하세요.",
      );
    for (const [name, namespace, kind] of [
      ["ide", IDE_PROJECT_NAMESPACE, "ide-project"],
      ["ideFile", IDE_FILE_NAMESPACE, "ide-file"],
      ["ideView", IDE_VIEW_NAMESPACE, "ide-view"],
    ])
      if (
        (object.data[name] as { namespace?: string } | undefined)?.namespace ===
          namespace &&
        object.kind !== kind
      )
        throw new Error("오브젝트 종류와 IDE namespace가 일치하지 않습니다.");
    if (file) {
      const issue = ideFileTextIssue(object);
      if (issue && !options.allowOversizedText) throw new Error(issue);
      projectOf(file.projectId);
      const path = `${file.projectId}\0${file.path}`;
      if (!file.deleted && paths.has(path))
        throw new Error("프로젝트에 중복 파일 경로가 있습니다.");
      if (!file.deleted) paths.add(path);
    }
    if (project) {
      for (const id of [
        ...Object.values(project.entries).map((entry) => entry.fileId),
        ...Object.values(project.profiles).flatMap((profile) =>
          profile.lockFileId ? [profile.lockFileId] : [],
        ),
      ]) {
        const target = index.get(id),
          targetFile = readIdeFile(target);
        if (target && (!targetFile || targetFile.projectId !== object.id))
          throw new Error("entry·lock이 다른 프로젝트의 파일을 가리킵니다.");
      }
    }
    if (view) {
      projectOf(view.projectId);
      if (view.view !== "runtime") {
        const target = index.get(view.targetId),
          targetFile = readIdeFile(target);
        if (target && (!targetFile || targetFile.projectId !== view.projectId))
          throw new Error("파일 보기가 다른 프로젝트의 파일을 가리킵니다.");
      }
    }
  }
}
function baseObject(
  kind: string,
  title: string,
  width: number,
  height: number,
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind,
    title,
    x: 80,
    y: 100,
    width,
    height,
    z: 0,
    color: "#ffffff",
    text: "",
    data: {},
    contentVersion: 1,
  };
}
export function createIdeProject(title = "웹 프로젝트"): CanvasObject {
  const object = baseObject("ide-project", title, 660, 540);
  object.data.ide = {
    namespace: IDE_PROJECT_NAMESPACE,
    version: 1,
    source: "managed",
    entries: {},
    profiles: { static: { id: "static", kind: "web-static", version: 1 } },
  } satisfies IdeProject;
  return object;
}
export function ideMediaType(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return (
    (
      {
        html: "text/html",
        htm: "text/html",
        css: "text/css",
        js: "text/javascript",
        mjs: "text/javascript",
        json: "application/json",
        csv: "text/csv",
        md: "text/markdown",
        txt: "text/plain",
        svg: "image/svg+xml",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        gif: "image/gif",
      } as Record<string, string>
    )[extension] ?? "application/octet-stream"
  );
}
export function createIdeFile(
  projectId: string,
  path: string,
  text = "",
  options?: { assetRef: string; mediaType?: string },
): CanvasObject {
  if (!validIdePath(path))
    throw new Error(
      "프로젝트 안의 상대 경로를 입력하세요. 빈 경로·..·역슬래시·URL 문자는 사용할 수 없습니다.",
    );
  if (encoder.encode(text).length > IDE_TEXT_LIMIT)
    throw new Error("텍스트 파일은 UTF-8 기준 최대 1,000,000바이트입니다.");
  const object = baseObject("ide-file", path, 360, 240);
  object.text = options ? "" : text;
  object.data.ideFile = {
    namespace: IDE_FILE_NAMESPACE,
    projectId,
    path,
    mediaType: options?.mediaType ?? ideMediaType(path),
    encoding: options ? "binary" : "utf-8",
    ...(options ? { assetRef: options.assetRef } : {}),
  } satisfies IdeFile;
  return object;
}
export function createIdeView(
  projectId: string,
  targetId: string,
  view: IdeViewKind = "code",
  title = "파일 보기",
): CanvasObject {
  const object = baseObject("ide-view", title, 600, 420);
  object.data.ideView = {
    namespace: IDE_VIEW_NAMESPACE,
    projectId,
    targetId,
    view,
  } satisfies IdeView;
  return object;
}
export function ideFiles(
  objects: CanvasObject[],
  projectId: string,
  includeDeleted = false,
): CanvasObject[] {
  return objects
    .filter((object) => {
      const file = readIdeFile(object);
      return file?.projectId === projectId && (includeDeleted || !file.deleted);
    })
    .sort((a, b) => readIdeFile(a)!.path.localeCompare(readIdeFile(b)!.path));
}
function requireWrite(session: DocumentSession) {
  if (!session.editable)
    throw new Error("이 프로젝트를 변경할 권한이 없습니다. 초안은 보존됩니다.");
}
export function addIdeFiles(
  session: DocumentSession,
  projectId: string,
  values: CanvasObject[],
) {
  requireWrite(session);
  if (
    !readIdeProject(
      session.snapshot().objects.find((item) => item.id === projectId),
    )
  )
    throw new Error("프로젝트가 없거나 지원하지 않는 버전입니다.");
  const paths = new Set(
    ideFiles(session.snapshot().objects, projectId).map(
      (item) => readIdeFile(item)!.path,
    ),
  );
  for (const object of values) {
    const file = readIdeFile(object);
    const issue = ideFileTextIssue(object);
    if (issue) throw new Error(issue);
    if (
      !file ||
      file.projectId !== projectId ||
      file.deleted ||
      paths.has(file.path)
    )
      throw new Error(
        "같은 경로의 파일이 이미 있습니다. 원본은 덮어쓰지 않았습니다.",
      );
    paths.add(file.path);
  }
  session.undoManager.stopCapturing();
  session.transact(() =>
    values.forEach((object) => insertObject(session.doc, object)),
  );
  session.undoManager.stopCapturing();
}
export function renameIdeFile(
  session: DocumentSession,
  fileId: string,
  path: string,
  expectedPath: string,
) {
  requireWrite(session);
  if (!validIdePath(path))
    throw new Error("올바른 프로젝트 상대 경로를 입력하세요.");
  const object = session.snapshot().objects.find((item) => item.id === fileId),
    file = readIdeFile(object);
  if (!file || file.path !== expectedPath)
    throw new Error(
      "파일 경로가 변경되었습니다. 최신 파일을 확인한 뒤 다시 이름을 바꾸세요.",
    );
  const issue = ideFileTextIssue(object!);
  if (issue) throw new Error(issue);
  if (
    ideFiles(session.snapshot().objects, file.projectId).some(
      (item) => item.id !== fileId && readIdeFile(item)!.path === path,
    )
  )
    throw new Error("같은 경로의 파일이 이미 있습니다.");
  session.undoManager.stopCapturing();
  session.update(fileId, {
    title: path,
    data: { ideFile: { ...file, path, mediaType: ideMediaType(path) } },
  });
  session.undoManager.stopCapturing();
}
export function setIdeFileDeleted(
  session: DocumentSession,
  fileId: string,
  deleted: boolean,
) {
  requireWrite(session);
  const object = session.snapshot().objects.find((item) => item.id === fileId),
    file = readIdeFile(object);
  if (!file) throw new Error("파일을 찾을 수 없습니다.");
  const issue = ideFileTextIssue(object!);
  if (issue) throw new Error(issue);
  if (
    !deleted &&
    ideFiles(session.snapshot().objects, file.projectId).some(
      (item) => item.id !== fileId && readIdeFile(item)!.path === file.path,
    )
  )
    throw new Error(
      "이 경로를 다른 파일이 사용하고 있습니다. 먼저 경로를 바꾼 뒤 복원하세요.",
    );
  session.undoManager.stopCapturing();
  session.update(fileId, { data: { ideFile: { ...file, deleted } } });
  session.undoManager.stopCapturing();
}
/** Same-file CAS, then a minimal UTF-16 splice. Stale table coordinates never become writes. */
export function replaceIdeText(
  session: DocumentSession,
  fileId: string,
  expected: string,
  next: string,
) {
  requireWrite(session);
  const object = session.snapshot().objects.find((item) => item.id === fileId),
    file = readIdeFile(object);
  if (!file || file.deleted || file.encoding !== "utf-8")
    throw new Error(
      "현재 파일을 편집할 수 없습니다. 원문과 초안은 보존됩니다.",
    );
  if (encoder.encode(next).length > IDE_TEXT_LIMIT)
    throw new Error("텍스트 파일은 최대 1,000,000바이트입니다.");
  let applied = false;
  session.undoManager.stopCapturing();
  session.transact(() => {
    const text = session.objects.get(fileId)?.get("text");
    if (!(text instanceof Y.Text) || text.toString() !== expected) return;
    let prefix = 0;
    while (
      prefix < expected.length &&
      prefix < next.length &&
      expected[prefix] === next[prefix]
    )
      prefix++;
    if (prefix && /[\ud800-\udbff]/.test(expected[prefix - 1])) prefix--;
    let suffix = 0;
    while (
      suffix < expected.length - prefix &&
      suffix < next.length - prefix &&
      expected[expected.length - suffix - 1] === next[next.length - suffix - 1]
    )
      suffix++;
    if (suffix && /[\udc00-\udfff]/.test(expected[expected.length - suffix]))
      suffix--;
    const length = expected.length - prefix - suffix;
    if (length) text.delete(prefix, length);
    const insertion = next.slice(prefix, next.length - suffix);
    if (insertion) text.insert(prefix, insertion);
    applied = true;
  });
  session.undoManager.stopCapturing();
  if (!applied)
    throw new Error(
      "다른 보기나 사용자가 원문을 변경했습니다. 작성한 값은 보존했습니다. 최신 표를 불러온 뒤 다시 적용하세요.",
    );
}

type CsvToken = { start: number; end: number };
export type IdeCsvTable = {
  source: string;
  delimiter: string;
  headers: string[];
  rows: string[][];
  spans: CsvToken[][];
};
/** Papa Parse owns CSV semantics. This scanner only locates raw lexemes for lossless cell replacement. */
function csvSpans(source: string, delimiter: string): CsvToken[][] {
  const rows: CsvToken[][] = [],
    row: CsvToken[] = [];
  let start = source.charCodeAt(0) === 0xfeff ? 1 : 0,
    quoted = false;
  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        index++;
        continue;
      }
      if (quoted || index === start) quoted = !quoted;
    }
    if (quoted) continue;
    if (character === delimiter) {
      row.push({ start, end: index });
      start = index + 1;
    } else if (character === "\r" || character === "\n") {
      row.push({ start, end: index });
      rows.push(row.splice(0));
      if (character === "\r" && source[index + 1] === "\n") index++;
      start = index + 1;
    }
  }
  row.push({ start, end: source.length });
  rows.push(row);
  return rows;
}
export function parseIdeCsv(source: string): IdeCsvTable {
  // Empty physical rows must survive editing, but must not bias delimiter detection.
  const delimiter =
    Papa.parse<string[]>(source, { skipEmptyLines: "greedy", preview: 20 }).meta
      .delimiter || ",";
  const parsed = Papa.parse<string[]>(source, {
    skipEmptyLines: false,
    delimiter,
  });
  const errors = parsed.errors.filter(
    (error) => error.code !== "UndetectableDelimiter",
  );
  if (errors.length)
    throw new Error(
      errors
        .map((error) => `행 ${(error.row ?? 0) + 1}: ${error.message}`)
        .join(" · "),
    );
  if (delimiter.length !== 1)
    throw new Error(
      "표 편집은 한 문자 구분자 CSV를 지원합니다. 원문은 보존했습니다.",
    );
  const spans = csvSpans(source, delimiter);
  if (
    spans.length !== parsed.data.length ||
    parsed.data.some((row, index) => row.length !== spans[index].length)
  )
    throw new Error(
      "원문 위치를 안전하게 확인할 수 없습니다. 코드 보기에서 수정하세요.",
    );
  const headers = parsed.data[0];
  if (!headers?.length || !headers.some((value) => value.length))
    throw new Error("첫 행에 CSV 헤더가 필요합니다. 원문은 보존했습니다.");
  const rows: string[][] = [],
    bodySpans: CsvToken[][] = [];
  parsed.data.slice(1).forEach((row, index) => {
    const tokens = spans[index + 1];
    if (row.length === 1 && row[0] === "" && tokens[0].start === tokens[0].end)
      return;
    if (row.length !== headers.length)
      throw new Error(
        `행 ${index + 2}: 헤더와 열 개수가 다릅니다. 원문은 보존했습니다.`,
      );
    rows.push(row);
    bodySpans.push(tokens);
  });
  if (
    headers.length > 100 ||
    rows.length > 1000 ||
    headers.length * rows.length > 10000
  )
    throw new Error("표는 100열·1000행·10000셀 이내에서 편집할 수 있습니다.");
  return { source, delimiter, headers, rows, spans: bodySpans };
}
export function patchIdeCsv(
  table: IdeCsvTable,
  row: number,
  column: number,
  value: string,
): string {
  const span = table.spans[row]?.[column];
  if (!span)
    throw new Error("표 셀 위치를 찾을 수 없습니다. 최신 표를 불러오세요.");
  if (value.length > 65536) throw new Error("셀 값은 최대 65536자입니다.");
  const original = table.source.slice(span.start, span.end);
  const quoted =
    original.startsWith('"') ||
    value.includes(table.delimiter) ||
    /["\r\n]/.test(value);
  const token = quoted ? `"${value.replaceAll('"', '""')}"` : value;
  return (
    table.source.slice(0, span.start) + token + table.source.slice(span.end)
  );
}
export type IdeJsonTable = {
  source: string;
  headers: string[];
  rows: Record<string, string | number | boolean | null>[];
};
export function parseIdeJsonTable(source: string): IdeJsonTable {
  const value: unknown = JSON.parse(source);
  if (
    !Array.isArray(value) ||
    value.some(
      (row) =>
        !record(row) ||
        Object.values(row).some(
          (cell) =>
            cell !== null &&
            !["string", "number", "boolean"].includes(typeof cell),
        ),
    )
  )
    throw new Error(
      "JSON 표는 단순 값으로 이루어진 객체 배열을 지원합니다. 중첩 데이터와 원문은 코드 보기에서 편집하세요.",
    );
  const headers = [...new Set(value.flatMap((row) => Object.keys(row)))];
  if (
    headers.length > 100 ||
    value.length > 1000 ||
    headers.length * value.length > 10000
  )
    throw new Error("표는 100열·1000행·10000셀 이내에서 편집할 수 있습니다.");
  return { source, headers, rows: value };
}
export function patchIdeJsonTable(
  table: IdeJsonTable,
  row: number,
  column: number,
  value: string,
): string {
  const key = table.headers[column],
    previous = table.rows[row]?.[key];
  if (!key || !table.rows[row])
    throw new Error("표 셀 위치를 찾을 수 없습니다.");
  let next: string | number | boolean | null = value;
  if (previous !== undefined && typeof previous !== "string") {
    const parsed: unknown = JSON.parse(value);
    if (parsed !== null && !["number", "boolean"].includes(typeof parsed))
      throw new Error("숫자·참/거짓·null 형식을 유지해 입력하세요.");
    next = parsed as number | boolean | null;
  }
  const rows = table.rows.map((item, index) =>
    index === row ? { ...item, [key]: next } : item,
  );
  const indent = table.source.match(/\n([\t ]+)\S/)?.[1];
  const result = JSON.stringify(
    rows,
    null,
    indent ?? (table.source.includes("\n") ? 2 : undefined),
  );
  return (
    (table.source.includes("\r\n") ? result.replaceAll("\n", "\r\n") : result) +
    (/\r?\n$/.test(table.source)
      ? table.source.includes("\r\n")
        ? "\r\n"
        : "\n"
      : "")
  );
}
export type IdeSearchHit = {
  fileId: string;
  path: string;
  line: number;
  column: number;
  excerpt: string;
  source: string;
};
export function searchIdeFiles(
  objects: CanvasObject[],
  projectId: string,
  query: string,
): IdeSearchHit[] {
  if (!query) return [];
  const needle = query.toLocaleLowerCase(),
    hits: IdeSearchHit[] = [];
  for (const object of ideFiles(objects, projectId)) {
    const file = readIdeFile(object)!;
    if (file.encoding !== "utf-8") continue;
    object.text.split("\n").forEach((line, index) => {
      const column = line.toLocaleLowerCase().indexOf(needle);
      if (column >= 0 && hits.length < 200)
        hits.push({
          fileId: object.id,
          path: file.path,
          line: index + 1,
          column: column + 1,
          excerpt: line.slice(
            Math.max(0, column - 35),
            column + needle.length + 70,
          ),
          source: object.text,
        });
    });
    if (
      hits.length < 200 &&
      file.path.toLocaleLowerCase().includes(needle) &&
      !hits.some((hit) => hit.fileId === object.id)
    )
      hits.push({
        fileId: object.id,
        path: file.path,
        line: 1,
        column: 1,
        excerpt: file.path,
        source: object.text,
      });
  }
  return hits;
}
export type IdeSnapshotFile = {
  id: string;
  path: string;
  mediaType: string;
  encoding: "utf-8" | "binary";
  text?: string;
  assetRef?: string;
  digest: string;
};
export type IdeSnapshot = {
  id: string;
  projectId: string;
  entryId: string;
  entryPath: string;
  profileId: string;
  profileVersion: 1;
  lockFileId?: string;
  files: IdeSnapshotFile[];
  createdAt: string;
};
export async function ideDigest(source: string | Uint8Array): Promise<string> {
  const data = typeof source === "string" ? encoder.encode(source) : source;
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(data));
  return [...new Uint8Array(hash)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}
/** Read all inputs synchronously, hash immutable copies, then reject a moved input generation. */
export async function createIdeSnapshot(
  session: DocumentSession,
  projectId: string,
  entryId: string,
): Promise<IdeSnapshot> {
  const capture = () => {
    const objects = session.snapshot().objects,
      object = objects.find((item) => item.id === projectId),
      project = readIdeProject(object);
    if (!project) throw new Error("프로젝트를 찾을 수 없습니다.");
    for (const file of ideFiles(objects, projectId)) {
      const issue = ideFileTextIssue(file);
      if (issue) throw new Error(issue);
    }
    return {
      project: structuredClone(project),
      files: ideFiles(objects, projectId).map((file) => ({
        id: file.id,
        text: file.text,
        metadata: structuredClone(readIdeFile(file)!),
      })),
    };
  };
  const input = capture(),
    inputKey = JSON.stringify(input),
    entry = input.project.entries[entryId];
  if (!entry) throw new Error("실행 entry를 선택하세요.");
  const profile = input.project.profiles[entry.profileId];
  if (!profile) throw new Error("실행 profile이 없습니다.");
  if (
    profile.lockFileId &&
    !input.files.some((file) => file.id === profile.lockFileId)
  )
    throw new Error(
      "profile의 의존성 lock 파일이 없거나 삭제되었습니다. 원본을 복원하세요.",
    );
  const entryFile = input.files.find((file) => file.id === entry.fileId);
  if (
    !entryFile ||
    entryFile.metadata.encoding !== "utf-8" ||
    entryFile.metadata.mediaType !== "text/html"
  )
    throw new Error("웹 entry는 삭제되지 않은 HTML 파일이어야 합니다.");
  const files = await Promise.all(
    input.files.map(async (file): Promise<IdeSnapshotFile> => {
      let digest: string;
      if (file.metadata.encoding === "binary") {
        if (!file.metadata.assetRef)
          throw new Error(`자산 참조가 없습니다: ${file.metadata.path}`);
        const asset = await readAsset(
          file.metadata.assetRef,
          session.auth.token,
        );
        if (asset.size > IDE_TEXT_LIMIT)
          throw new Error(
            `실행 자산은 최대 1,000,000바이트입니다: ${file.metadata.path}`,
          );
        digest = await ideDigest(new Uint8Array(await asset.arrayBuffer()));
      } else digest = await ideDigest(file.text);
      return {
        id: file.id,
        path: file.metadata.path,
        mediaType: file.metadata.mediaType,
        encoding: file.metadata.encoding,
        ...(file.metadata.encoding === "utf-8"
          ? { text: file.text }
          : { assetRef: file.metadata.assetRef }),
        digest,
      };
    }),
  );
  const identity = {
    projectId,
    entryId,
    entryPath: entryFile.metadata.path,
    profileId: profile.id,
    profileVersion: profile.version,
    ...(profile.lockFileId ? { lockFileId: profile.lockFileId } : {}),
    files,
  };
  const id = await ideDigest(JSON.stringify(identity));
  if (JSON.stringify(capture()) !== inputKey)
    throw new Error(
      "snapshot 준비 중 파일이 변경되었습니다. 최신 파일로 다시 실행하세요.",
    );
  return { ...identity, id, createdAt: new Date().toISOString() };
}
