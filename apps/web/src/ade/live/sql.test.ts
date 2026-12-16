import initSqlJs from "sql.js";
import { beforeAll, it, expect, describe } from "vitest";
import { batch, decodeDb, encodeDb, validateDb } from "./sql";
let engine: Awaited<ReturnType<typeof initSqlJs>>;
beforeAll(async () => {
  engine = await initSqlJs();
});
const setup =
  "CREATE TABLE prices (id INTEGER PRIMARY KEY, won INTEGER NOT NULL); INSERT INTO prices VALUES(1,300),(2,900);";
describe("isolated SQLite", () => {
  it("round-trips main images and preserves the original on a rejected multi-statement edit", () => {
    const source = batch(engine, { sql: setup });
    const bytes = decodeDb(encodeDb(source.bytes));
    expect(source.tables).toEqual(["prices"]);
    expect(source.changes).toBe(2);
    expect(() =>
      batch(engine, {
        bytes,
        sql: "UPDATE prices SET won=0; INSERT INTO prices VALUES(1,9)",
      }),
    ).toThrow(/UNIQUE/);
    const changed = batch(engine, {
      bytes,
      sql: "UPDATE prices SET won=500 WHERE id=1; SELECT AVG(won) AS mean FROM prices",
    });
    expect(changed.sheet?.rows).toEqual([[700]]);
    expect(
      batch(engine, { bytes, sql: "SELECT won FROM prices WHERE id=1" }).sheet
        ?.rows,
    ).toEqual([[300]]);
    expect(changed.changes).toBe(1);
  });
  it("preserves large integers and bounds rows, attachments and unsupported scopes", () => {
    expect(() => validateDb(new Uint8Array(120))).toThrow();
    const { bytes } = batch(engine, { sql: setup });
    const read = batch(engine, {
      bytes,
      sql: "SELECT 9223372036854775807, 101, '한글', NULL, x'abcd'",
    });
    expect(read.sheet?.rows).toEqual([
      ["9223372036854775807", 101, "한글", null, "X'abcd'"],
    ]);
    expect(() =>
      batch(engine, {
        bytes,
        sql: "WITH RECURSIVE n(k) AS (VALUES(1) UNION ALL SELECT k+1 FROM n) SELECT k FROM n LIMIT 501",
      }),
    ).toThrow(/500/);
    expect(() =>
      batch(engine, { bytes, sql: "CREATE TEMP TABLE x (name TEXT)" }),
    ).toThrow(/주 데이터베이스/);
    expect(() =>
      batch(engine, { bytes, sql: "BEGIN; DELETE FROM prices" }),
    ).toThrow();
  });
});
