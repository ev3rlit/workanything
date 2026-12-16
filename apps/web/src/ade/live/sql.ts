import type { Database, SqlJsStatic, SqlValue } from "sql.js";
import type { Sheet } from "../workflow/sheet";

export const databaseBytes = 8 * 1024 * 1024;
export function validateDb(buffer: Uint8Array) {
  if (
    buffer.byteLength > databaseBytes ||
    buffer.length < 100 ||
    new TextDecoder().decode(buffer.subarray(0, 16)) !== "SQLite format 3\0"
  )
    throw Error("SQLite 단일 파일을 선택하세요. 최대 8 MiB입니다.");
}
export function encodeDb(bytes: Uint8Array) {
  validateDb(bytes);
  let raw = "";
  for (let start = 0; start < bytes.length; start += 16384)
    raw += String.fromCharCode(...bytes.subarray(start, start + 16384));
  return btoa(raw);
}
export function decodeDb(encoded: unknown) {
  if (
    typeof encoded !== "string" ||
    encoded.length > Math.ceil(databaseBytes / 3) * 4
  )
    throw Error("데이터베이스 사본이 올바르지 않습니다.");
  const bytes = Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0));
  validateDb(bytes);
  return bytes;
}
export type Output = {
  bytes: Uint8Array;
  tables: string[];
  changes: number;
  sheet?: Sheet;
  engine: string;
};
export type Command = { bytes?: Uint8Array; sql: string };
function cell(value: SqlValue | bigint) {
  if (value instanceof Uint8Array)
    return (
      "X'" +
      Array.from(value, (v) => v.toString(16).padStart(2, "0")).join("") +
      "'"
    );
  if (typeof value === "bigint")
    return Number.isSafeInteger(Number(value))
      ? Number(value)
      : value.toString();
  if (typeof value === "number" && !Number.isFinite(value))
    throw Error("유한한 숫자만 저장할 수 있습니다.");
  return value;
}
function scalar(db: Database, sql: string) {
  return db.exec(sql)[0].values[0][0];
}
/** Each invocation owns a disposable WASM filesystem. Only a successful new main
 * image can leave this worker. No native filename, host binding or connection. */
export function batch(SQL: SqlJsStatic, { bytes, sql }: Command): Output {
  if (bytes) validateDb(bytes);
  if (typeof sql !== "string" || sql.includes("\0") || sql.length > 64000)
    throw Error("SQL은 최대 64,000자로 실행할 수 있습니다.");
  const db = new SQL.Database(bytes);
  try {
    if (!bytes) db.run("VACUUM");
    const pages = Math.floor(
      databaseBytes / Number(scalar(db, "PRAGMA page_size")),
    );
    db.run(
      "PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA max_page_count=" +
        pages,
    );
    if (bytes && scalar(db, "PRAGMA quick_check(1)") !== "ok")
      throw Error("열 수 없는 SQLite 사본입니다.");
    let sheet: Sheet | undefined;
    let statements = 0;
    // Prevent a partial export when a batch supplies transaction commands.
    db.run("SAVEPOINT wa_batch");
    for (const stmt of db.iterateStatements(sql)) {
      if (++statements > 120)
        throw Error("한 번에 최대 120개 명령을 실행할 수 있습니다.");
      const columns = stmt.getColumnNames();
      if (columns.length > 100 || columns.some((s) => s.length > 200))
        throw Error("열은 최대 100개, 이름은 200자까지 지원합니다.");
      let size = 0;
      const rows: Sheet["rows"] = [];
      while (stmt.step()) {
        if (rows.length >= 500)
          throw Error(
            "결과가 500행을 넘습니다. WHERE 또는 LIMIT으로 범위를 줄이세요.",
          );
        const raw = (
          stmt.get as (
            params: null,
            options: { useBigInt: boolean },
          ) => Array<SqlValue | bigint>
        )(null, { useBigInt: true });
        if (
          raw.some(
            (value) =>
              (value instanceof Uint8Array && value.length > 32000) ||
              (typeof value === "string" && value.length > 64000),
          )
        )
          throw Error("큰 셀은 길이나 일부만 조회하세요.");
        const row = raw.map(cell);
        size += new TextEncoder().encode(JSON.stringify(row)).length;
        if (size > 180000)
          throw Error("한 번에 내보낼 수 있는 결과 크기를 초과했습니다.");
        rows.push(row);
      }
      sheet = columns.length ? { columns, rows, truncated: false } : undefined;
    }
    db.run("RELEASE wa_batch");
    const ext = db.exec("PRAGMA database_list")[0].values;
    if (
      ext.some((row) => row[1] !== "main" && row[1] !== "temp") ||
      scalar(db, "SELECT count(*) FROM sqlite_temp_master") !== 0
    )
      throw Error("주 데이터베이스의 테이블만 사용할 수 있습니다.");
    if (
      scalar(db, "PRAGMA quick_check(1)") !== "ok" ||
      db.exec("PRAGMA foreign_key_check").length
    )
      throw Error("SQLite 무결성 또는 외래 키를 확인하세요.");
    const tables = (
      db.exec(
        "SELECT name FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 101",
      )[0]?.values ?? []
    ).map((row) => String(row[0]));
    if (tables.length > 100 || tables.some((t) => t.length > 200))
      throw Error("테이블 또는 뷰가 너무 많거나 이름이 깁니다.");
    const changes = Number(scalar(db, "SELECT total_changes()")),
      engine = String(scalar(db, "SELECT sqlite_version()"));
    const result = db.export();
    if (!result.length)
      throw Error("빈 사본입니다. 먼저 CREATE TABLE로 테이블을 만들어 주세요.");
    validateDb(result);
    return { bytes: result, tables, changes, engine, sheet };
  } finally {
    db.close();
  }
}
