import * as Y from "yjs";
import Papa from "papaparse";
import { orderedData, tableFromCsv, type TableData } from "../dataObjects";
import {
  type CanvasObject,
  type DocumentSession,
  reconcileShared,
  sharedJson,
} from "../document";
import { canonical, checkSize, commit, current, writable } from "./model";
import { literal } from "./agent/context";

// A scoped change may replace literal text or table contents only. Preserve column/row
// identities for compatible tables and never overwrite review metadata.
export function tablePatch(before: TableData, text: string) {
  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: "greedy",
    delimiter: ",",
  });
  if (
    parsed.errors.length ||
    !parsed.data.length ||
    parsed.data.some((row) => row.length !== parsed.data[0].length)
  )
    throw Error("열 개수가 맞는 CSV가 필요합니다.");
  const columns = orderedData(before.columns),
    rows = orderedData(before.rows);
  if (
    columns.length !== parsed.data[0].length ||
    rows.length !== parsed.data.length - 1
  )
    throw Error("표의 행·열 추가와 삭제는 표 편집기에서 확인하세요.");
  tableFromCsv(text);
  const after = structuredClone(before);
  columns.forEach((col, i) => {
    if (parsed.data[0][i] !== col.label)
      throw Error("열 이름과 순서를 유지하세요.");
    rows.forEach((row, j) => {
      const cell = parsed.data[j + 1][i];
      if (cell.length > 65536) throw Error("셀 크기를 확인하세요.");
      after.rows[row.id].cells[col.id] = cell;
    });
  });
  return after;
}
export function prepareLiteral(
  session: DocumentSession,
  id: string,
  before: string,
  after: string,
) {
  const source = writable(session, id);
  if (literal(source) !== before)
    throw Error("검토 중 원본이 변경되었습니다. 새 버전을 비교하세요.");
  if (
    ![
      "markdown",
      "text",
      "sticky",
      "code",
      "mermaid",
      "json",
      "table",
    ].includes(source.kind)
  )
    throw Error("지원하지 않는 쓰기 대상입니다.");
  if (source.kind === "json") JSON.parse(after);
  checkSize(after);
  const map = session.objects.get(id)!;
  if (source.kind === "table") {
    const table = tablePatch(source.data.table as TableData, after);
    checkSize({ ...source.data, table });
    const data = map.get("data");
    if (!(data instanceof Y.Map)) throw Error("표 저장 형식을 확인하세요.");
    return () => reconcileShared(data, { table });
  }
  const body = map.get("text");
  if (!(body instanceof Y.Text)) throw Error("본문 저장 형식을 확인하세요.");
  return () => replaceBody(body, before, after);
}
export function replaceBody(body: Y.Text, before: string, after: string) {
  const a = Array.from(before),
    b = Array.from(after);
  let start = 0,
    end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (
    end < Math.min(a.length, b.length) - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const index = a.slice(0, start).join("").length;
  const count = a.slice(start, a.length - end).join("").length;
  const value = b.slice(start, b.length - end).join("");
  if (count) body.delete(index, count);
  if (value) body.insert(index, value);
}
export function updateText(
  session: DocumentSession,
  object: CanvasObject,
  text: string,
) {
  const before = writable(session, object.id);
  if (before.text !== object.text) throw Error("원본이 바뀌었습니다.");
  checkSize(text);
  const body = session.objects.get(object.id)?.get("text");
  if (!(body instanceof Y.Text)) throw Error("본문 형식 오류");
  commit(session, [], () => replaceBody(body, before.text, text));
}
export function patchExact(
  session: DocumentSession,
  id: string,
  field: string,
  value: unknown,
  expected: unknown,
) {
  const o = writable(session, id);
  if (canonical(o.data[field]) !== canonical(expected))
    throw Error("원본 속성이 변경되었습니다.");
  const map = session.objects.get(id)?.get("data");
  if (!(map instanceof Y.Map)) throw Error("저장 형식 오류");
  checkSize({ ...o.data, [field]: value });
  return () => {
    if (value === undefined) map.delete(field);
    else map.set(field, sharedJson(value));
  };
}
export function checkedSnapshot(
  session: DocumentSession,
  id: string,
  expected: CanvasObject,
) {
  const live = current(session, id);
  if (canonical(live) !== canonical(expected))
    throw Error("검토한 버전이 바뀌었습니다.");
  return live;
}
