import { expect as base } from "@playwright/test";
import { create } from "./ade-inputs.mjs";
import { native, controls } from "./ade-live-input.mjs";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

export async function run(ctx) {
  let page = ctx.page;
  const { button, apply, read, saveTo, mark, evidence, shot, reopen } = ctx;
  const { edit, live, item, full, esc, show, far, metric } = controls(
    ctx,
    () => page,
  );
  const expect = base.configure({ timeout: 15000 });
  const db = native("database", "지역별 방문", 4300, 300),
    { id } = db;
  await apply(create([db]));
  const data = async () => (await read()).objects.find((o) => o.id === id).data;
  const panel = () => live(id),
    b = (name) => button(panel(), name),
    field = (name) => panel().getByLabel(name, { exact: true });
  const editor = () => field("사본 SQL");
  const rows = () => panel().locator(".wa-sqlite .ade-results");
  await edit(id);
  await expect(panel()).toContainText("읽기 전용");
  await field("데이터베이스 환경").selectOption("copy");
  const run = async (sql, check = true) => {
    await editor().fill(sql);
    await editor().press("Control+Enter");
    if (check) {
      await expect(b("SQL 실행")).toBeEnabled();
      await expect(panel().getByRole("alert")).toHaveCount(0);
    }
  };
  const text =
    "CREATE TABLE visits (place TEXT PRIMARY KEY, people INTEGER NOT NULL);\nINSERT INTO visits VALUES ('서울',18),('부산',23),('대전',41);\nSELECT * FROM visits ORDER BY people";
  await run(text);
  await expect(rows()).toContainText("서울18");
  await expect(rows()).toContainText("대전41");
  assert.ok(!(await data()).adeSqlite && !(await data()).snapshot);
  await b("사본 저장").click();
  await expect.poll(async () => (await data()).adeSqlite?.length).toBe(1);
  const first = (await data()).adeSqlite[0];
  assert.equal(first.sql, text);
  assert.ok(!(await data()).snapshot);
  await b("결과 게시").click();
  await expect
    .poll(async () => (await data()).snapshot?.rows)
    .toEqual([
      ["서울", 18],
      ["부산", 23],
      ["대전", 41],
    ]);
  await full(id);
  await shot("database-focus");
  await run(
    "UPDATE visits SET people=0; INSERT INTO visits VALUES ('부산',90);",
    false,
  );
  await expect(panel().getByRole("alert")).toContainText("UNIQUE");
  await expect(b("결과 게시")).toHaveCount(0);
  assert.deepEqual((await data()).adeSqlite[0], first);
  await run(
    "WITH RECURSIVE s(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM s) SELECT sum(x) FROM s",
    false,
  );
  await b("SQL 실행 중단").click();
  await expect(b("SQL 실행")).toBeEnabled();
  await run("SELECT place,people FROM visits ORDER BY people");
  await expect(rows()).toContainText("서울18");
  await esc(id);
  await esc(id, "preview");
  await expect(panel().getByRole("button")).toHaveCount(0);
  await expect(panel().locator(".wa-runtime-preview")).toContainText("대전41");
  await far(id);
  await expect(panel()).toHaveAttribute("data-rendering", "false");
  await shot("database-overview");
  const meter = await metric(id, "people");
  const scale = () => item(meter.id).locator(".signal-y");
  await expect(scale()).toContainText("41");
  await shot("database-channel");
  mark(
    "preview, Enter, full, Esc, overview, worker cancellation, rolled-back failing batch, explicit publish and numeric channel by keyboard",
  );
  await edit(id);
  const sql =
    "UPDATE visits SET people=72 WHERE place='서울';\nSELECT people,place FROM visits ORDER BY people";
  await run(sql);
  await expect(rows()).toContainText("72서울");
  await expect(scale()).not.toContainText("72");
  await b("사본 저장").click();
  await expect.poll(async () => (await data()).adeSqlite[0].sql).toBe(sql);
  await b("결과 게시").click();
  await expect(scale()).toContainText("72");
  await shot("database-copy");
  const saved = await saveTo("visits.sqlite");
  await b("SQLite 파일 내보내기").click();
  const path = await saved();
  const hash = async () =>
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  const original = await hash(),
    external = new DatabaseSync(path, { readOnly: true });
  try {
    const result = external
      .prepare("SELECT sum(people) AS total FROM visits")
      .get();
    assert.equal(result.total, 136);
    evidence.sqlite = {
      version: (await data()).adeSqlite[0].engine,
      first: first.image.digest,
      second: (await data()).adeSqlite[0].image.digest,
      file: original,
      total: result.total,
    };
  } finally {
    external.close();
  }
  mark(
    "column order changed but channel stayed with people, saved the copy separately from publishing, external SQLite sum is 136",
  );
  page = await reopen();
  await show(id);
  await expect(scale()).toContainText("72");
  await edit(id);
  await expect(editor()).toHaveValue(sql);
  await expect(rows()).toHaveCount(0);
  await run("SELECT sum(people) AS total FROM visits");
  await expect(rows()).toContainText("136");
  await panel().locator("input[type=file]").setInputFiles(path);
  await expect(rows()).toContainText("visits");
  await run(
    "DELETE FROM visits WHERE place='부산'; SELECT sum(people) AS total FROM visits",
  );
  await expect(rows()).toContainText("113");
  await b("저장 상태로 되돌리기").click();
  await run("SELECT sum(people) AS total FROM visits");
  await expect(rows()).toContainText("136");
  assert.equal(await hash(), original);
  assert.equal((await data()).adeSqlite[0].sql, sql);
  mark(
    "reopened without re-executing SQL, imported and edited a local SQLite copy, discarded unsaved rows without modifying the source file",
  );
}
