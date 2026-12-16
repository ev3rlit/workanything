import { expect as base } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";

export async function run(ctx) {
  const {
    app,
    read,
    focus,
    button,
    add,
    saveTo,
    shot,
    evidence,
    mark,
    call,
    reopen,
  } = ctx;
  const expect = base.configure({ timeout: 18000 });
  let page = ctx.page;
  const item = await add("planning", "기획 · 제품");
  const scene = () =>
    page.locator('[data-object-id="' + item.id + '"] .ade').first();
  const field = (name) => scene().getByLabel(name, { exact: true });
  const click = (name) => button(scene(), name).click();
  const select = (name, value) => field(name).selectOption(value);
  const edit = async (name, value) => {
    await field(name).fill(value);
    await click(name + " 적용");
  };
  const object = async (id) => (await read()).objects.find((o) => o.id === id);
  const data = async () => (await object(item.id)).data.ade;
  await select("기획 작업", "interfaces");
  await select("설계 대상", "tables");
  async function addTable(name, text) {
    await click("테이블");
    await field("테이블 이름").fill(name);
    await field("열 정의").fill(text);
    await click("적용");
  }
  await addTable("people", "id INTEGER PK\nname TEXT REQUIRED");
  await addTable(
    "visits",
    "id INTEGER PK\nuser_id INTEGER REQUIRED -> people.id\nplace TEXT",
  );
  await expect(scene().getByRole("table", { name: "visits 열" })).toContainText(
    "people.id",
  );
  await click("→ people.id");
  await click("테이블 삭제");
  await expect(scene()).toContainText("같은 타입의 기본 키");
  assert.equal((await data()).tables.length, 2);
  await click("열 편집");
  await field("테이블 이름").fill("users");
  await click("적용");
  await expect
    .poll(async () => (await data()).tables[1].columns[1].reference)
    .toBe("users.id");
  await click("visits");
  await shot("plan-tables");
  const sql = await saveTo("tables.sql");
  await click("SQLite 저장");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(await readFile(await sql(), "utf8"));
    assert.throws(
      () => db.exec("INSERT INTO visits VALUES (1,9,'Busan')"),
      /FOREIGN KEY/,
    );
    db.exec(
      "INSERT INTO users VALUES(9,'Spring'); INSERT INTO visits VALUES (1,9,'Busan');",
    );
    const row = db
      .prepare(
        "SELECT name,place FROM visits JOIN users ON users.id=visits.user_id",
      )
      .get();
    assert.equal(row.name, "Spring");
    assert.equal(row.place, "Busan");
    evidence.join = { ...row };
    evidence.foreignKeyViolationRejected = true;
  } finally {
    db.close();
  }
  mark(
    "two table model, deletion of referenced primary key refused, rename propagated, exported DDL executed by SQLite, orphan insert rejected and valid join matched",
  );
  await select("설계 대상", "api");
  await edit("API 경로", "/visits/{id}");
  const valid = {
    type: "object",
    required: ["place"],
    properties: { place: { type: "string" } },
  };
  await edit("응답 조건", JSON.stringify(valid));
  const json = await saveTo("endpoint.json");
  await click("OpenAPI 저장");
  const spec = JSON.parse(await readFile(await json(), "utf8"));
  const operation = spec.paths["/visits/{id}"].get;
  assert.equal(operation.parameters[0].name, "id");
  assert.deepEqual(
    operation.responses[200].content["application/json"].schema,
    valid,
  );
  const secret = "local-" + randomUUID();
  let hits = 0;
  const local = createServer((req, res) => {
    hits++;
    if (req.method !== "GET" || req.url !== "/visits/1?owner=" + secret) {
      res.writeHead(400);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ place: "Busan" }));
  });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  try {
    await click("요청 만들기");
    const id = (await data()).api.request;
    const req = await object(id);
    assert.equal(req.kind, "request");
    assert.equal(req.data.request.urlTemplate, "/visits/{id}");
    assert.equal(hits, 0);
    const opening = app.waitForEvent("window", {
      predicate: (w) => w !== page,
    });
    await call("openRuntimeSettings");
    const settings = await opening;
    await settings.locator("#disable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText("꺼짐");
    await settings.locator("#enable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText(
      /켜짐|연결됨/,
    );
    await settings.close();
    await page.bringToFront();
    await click("실제 요청");
    const form = scene().locator(".request-object");
    await form
      .getByLabel("실제 요청 URL")
      .fill(
        "http://127.0.0.1:" +
          local.address().port +
          "/visits/1?owner=" +
          secret,
      );
    await button(form, "요청 실행 연결 다시 확인").click();
    await expect(form.locator(".fine-print").first()).toContainText(
      "승인한 내 기기",
    );
    await button(form, "요청 실행").click();
    await expect(form.getByLabel("로컬 HTTP 응답")).toContainText("Busan");
    assert.equal(hits, 1);
    await form
      .getByText("검토한 결과만 개인 문서에 저장", { exact: true })
      .click();
    await form.getByLabel("공유 스냅샷 URL").fill("/visits/1");
    await button(form, "검토한 스냅샷 개인 저장").click();
    await expect
      .poll(
        async () =>
          Object.keys((await object(id)).data.request.snapshots).length,
      )
      .toBe(1);
    await click("실제 요청");
    await click("응답 검사");
    await expect(scene().locator(".api-outcome")).toContainText("응답 일치");
    await edit(
      "응답 조건",
      JSON.stringify({ ...valid, properties: { place: { type: "integer" } } }),
    );
    await edit("예상 상태 코드", "201");
    await expect(scene().locator(".api-outcome")).toHaveCount(0);
    await click("응답 검사");
    const failed = scene().locator(".api-outcome");
    await expect(failed).toHaveAttribute("data-status", "failed");
    await expect(failed).toContainText("/place");
    await expect(failed).toContainText("예상 201");
    await failed.scrollIntoViewIfNeeded();
    await shot("plan-response");
    const checks = (await read()).objects
      .filter((o) => o.data.ade?.kind === "api-check")
      .map((o) => o.data.ade);
    assert.deepEqual(checks.map((o) => o.status).sort(), ["failed", "passed"]);
    assert.ok(!JSON.stringify(await read()).includes(secret));
    assert.equal(hits, 1);
    evidence.checksBySnapshot = checks.map((o) => ({
      snapshot: o.snapshotId,
      status: o.status,
      measurements: o.measurements,
    }));
    mark(
      "OpenAPI path parameters and schema, created a request from the design, one opt-in device GET, two independent Ajv verdicts, no private query saved",
    );
  } finally {
    local.closeAllConnections();
    local.close();
  }
  page = await reopen();
  await focus(item.id);
  await select("설계 대상", "api");
  await expect(scene().locator(".api-outcome")).toContainText("응답 불일치");
  await select("설계 대상", "tables");
  await click("visits");
  await expect(scene().getByRole("table", { name: "visits 열" })).toContainText(
    "users.id",
  );
  assert.equal(hits, 1);
  assert.ok(!JSON.stringify(await read()).includes(secret));
  evidence.calls = hits;
  mark(
    "reopened .wa without a server, restored the foreign key and schema comparison without another network call",
  );
}
