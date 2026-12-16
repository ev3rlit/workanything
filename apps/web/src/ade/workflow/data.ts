import { tableToCsv, type TableData } from "../../dataObjects";
import type { CanvasObject } from "../../document";
import { parseCsv, validateSheet, type Sheet } from "./sheet";
export * from "./sheet";
export function published(object: CanvasObject) {
  if (object.kind === "table")
    return parseCsv(tableToCsv(object.data.table as TableData));
  if (object.kind === "database") {
    const snapshot = object.data.snapshot as Partial<Sheet> | undefined;
    if (!snapshot?.rows) throw Error("게시한 조회 결과가 없습니다.");
    return validateSheet({
      columns: snapshot.columns,
      rows: snapshot.rows,
      truncated: !!snapshot.truncated,
    });
  }
  return parseCsv(object.text);
}
