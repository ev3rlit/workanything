import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { tool, create } from "./ade-inputs.mjs";

export async function run({
  page,
  app,
  read,
  apply,
  focus,
  add,
  shot,
  button,
  mark,
  evidence,
  reopen,
  call,
}) {
  const original = (await read()).objects,
    plan = original.find((o) => o.kind === "markdown"),
    game = original.find((o) => o.data.ade?.tool === "game");
  const code = original.find((o) => o.kind === "code");
  const query = {
    ...tool("document", "지역 통계", 3800, 500),
    kind: "request",
    data: { request: { method: "GET", urlTemplate: "", snapshots: {} } },
  };
  const paper = {
    ...plan,
    id: randomUUID(),
    x: 3800,
    y: 1100,
    title: "계수에 따른 곡선",
    text: "# 곡선과 주기\n\na에 따라 진동수를 바꿉니다.",
  };
  const formula = tool("formula", "주기 함수", 3800, 1700, {
    formula: "sin(2*pi*a*x)",
    from: 0,
    to: 2,
    count: 201,
  });
  await apply(create([query, paper, formula]));
  const object = async (id) => (await read()).objects.find((o) => o.id === id);
  const panel = (doc) =>
    page.locator('[data-object-id="' + doc.id + '"] .ade').first();
  const select = async (doc, source, body) => {
    if (body)
      await panel(doc)
        .getByRole("combobox", { name: "문서 본문", exact: true })
        .selectOption(body.id);
    await panel(doc)
      .getByRole("combobox", { name: "실행 원본", exact: true })
      .selectOption(source.id);
  };
  const update = async (doc) => {
    const old = (await object(doc.id)).data.ade.updated;
    await button(panel(doc), "문서 갱신").click();
    await expect
      .poll(
        async () => {
          const next = (await object(doc.id)).data.ade.updated;
          return !!next && next !== old;
        },
        { timeout: 20000, message: "document save" },
      )
      .toBe(true);
    const data = (await object(doc.id)).data.ade;
    assert.ok(data.sourceVersions.length > 0);
    return data;
  };
  const article = await add("document", "실행 문서");
  await select(article, formula, paper);
  const graph = await update(article);
  assert.equal(graph.embed.x.length, 201);
  const plot = () => panel(article).locator(".signal-plot path").last();
  const before = await plot().getAttribute("d");
  await panel(article).getByLabel("문서 변수 a").press("ArrowRight");
  await expect.poll(() => plot().getAttribute("d")).not.toBe(before);
  await expect(
    panel(article).locator(".ade-paper-plot output").last(),
  ).toHaveText("1.01");
  assert.equal((await object(article.id)).data.ade.embed.a, 1);
  await expect(panel(article).locator(".ade-paper-plot .katex")).toBeVisible();
  await shot("document-typeset");
  await apply([
    {
      type: "patch",
      id: formula.id,
      changes: { data: { ade: { ...formula.data.ade, formula: "a*x^2" } } },
    },
  ]);
  await expect(panel(article).locator(".ade-outdated")).toBeVisible();
  assert.equal(
    (await object(article.id)).data.ade.embed.formula,
    "sin(2*pi*a*x)",
  );
  const changed = await update(article);
  assert.equal(changed.embed.formula, "a*x^2");
  await expect(panel(article).locator(".ade-outdated")).toHaveCount(0);
  mark(
    "paper graph with 201 real samples; local slider independent of the source, stale formula and explicit reevaluation",
  );

  const design = await add("document", "실행 문서");
  await select(design, game, plan);
  const data = await update(design);
  const stage = () =>
    panel(design).getByRole("application", { name: "달빛 정원 플레이 영역" });
  const keys = async () => {
    await expect(stage()).toBeVisible({ timeout: 15000 });
    await expect
      .poll(async () => Number(await stage().getAttribute("data-tick")), {
        timeout: 20000,
      })
      .toBeGreaterThan(1);
    const x = await stage().getAttribute("data-x");
    await stage().focus();
    await page.keyboard.down("ArrowRight");
    try {
      await expect.poll(() => stage().getAttribute("data-x")).not.toBe(x);
    } finally {
      await page.keyboard.up("ArrowRight");
    }
    assert.equal((await stage().textContent()).trim(), "");
    await stage().press("p");
  };
  await keys();
  await expect(stage()).toBeInViewport({ ratio: 0.99 });
  await shot("document-stage-fit");
  await apply([
    { type: "textInsert", id: code.id, index: 0, text: "// update v2\n" },
  ]);
  await expect(panel(design).locator(".ade-outdated")).toBeVisible();
  const updated = await update(design);
  assert.notEqual(
    data.sourceVersions.find((v) => v.objectId === code.id).hash,
    updated.sourceVersions.find((v) => v.objectId === code.id).hash,
  );
  await keys();
  mark(
    "game plan renders a keyboard-playable build with an empty overlay; input version changed on real source edit and rebuild",
  );

  let hits = 0;
  const secret = "device-only-" + randomUUID();
  const local = createServer((request, response) => {
    if (
      request.headers["x-local"] !== secret ||
      request.url !== "/measure?private=" + secret
    ) {
      response.writeHead(400);
      response.end();
      return;
    }
    hits++;
    response.writeHead(200, {
      "content-type": "application/json",
      "x-correlation": secret,
    });
    response.end(
      JSON.stringify({ run: hits, mean: (1200 + 980) / 2, unit: "hp" }),
    );
  });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  const api = await add("document", "실행 문서");
  try {
    await select(api, query);
    const show = async () => {
      await button(panel(api), "API 요청").click();
    };
    const execute = async (n) => {
      await show();
      const request = panel(api).locator(".request-object");
      const run = button(request, "요청 실행");
      if (n === 1) {
        await request.getByLabel("HTTP 메서드").selectOption("POST");
        await expect(run).toBeDisabled();
        await request.getByLabel("HTTP 메서드").selectOption("GET");
        const opened = app.waitForEvent("window", {
          predicate: (w) => w !== page,
        });
        await call("openRuntimeSettings");
        const settings = await opened;
        await settings.locator("#disable-runtime").click();
        await expect(settings.locator("#runtime-state")).toContainText("꺼짐");
        await page.bringToFront();
        await button(request, "요청 실행 연결 다시 확인").click();
        await expect(request).toContainText("실행을 승인");
        await expect(run).toBeDisabled();
        assert.equal(hits, 0);
        await settings.bringToFront();
        await settings.locator("#enable-runtime").click();
        await expect(settings.locator("#runtime-state")).toContainText(
          /켜짐|연결됨/,
        );
        await settings.close();
        await page.bringToFront();
        await button(request, "요청 실행 연결 다시 확인").click();
      }
      await request
        .getByLabel("실제 요청 URL")
        .fill(
          "http://127.0.0.1:" +
            local.address().port +
            "/measure?private=" +
            secret,
        );
      await request.getByText("로컬 헤더·요청 본문", { exact: true }).click();
      await request
        .getByLabel("로컬 요청 헤더")
        .fill(JSON.stringify({ "x-local": secret }));
      await expect(run).toBeEnabled({ timeout: 20000 });
      await run.click();
      await expect(request.getByLabel("로컬 HTTP 응답")).toContainText(
        '"mean":1090',
        { timeout: 15000 },
      );
      assert.equal(hits, n);
      assert.ok(!JSON.stringify(await object(query.id)).includes(secret));
      await request
        .getByText("검토한 결과만 개인 문서에 저장", { exact: true })
        .click();
      await request.getByLabel("공유 스냅샷 URL").fill("/measure");
      await button(request, "검토한 스냅샷 개인 저장").click();
      await expect
        .poll(
          async () =>
            Object.keys((await object(query.id)).data.request.snapshots).length,
        )
        .toBe(n);
      await show();
      if (n > 1)
        await expect(panel(api).locator(".ade-outdated")).toBeVisible();
      await update(api);
      await expect(panel(api).locator(".ade-response pre")).toContainText(
        '"run": ' + n,
      );
      assert.ok(!JSON.stringify((await read()).objects).includes(secret));
    };
    await execute(1);
    await execute(2);
    await shot("document-http");
    evidence.http = { hits, mean: 1090, privateValuePersisted: false };
    mark(
      "device runtime disabled and restored in a disposable profile, two real loopback GET responses, saved only reviewed snapshots and no private URL or headers",
    );
  } finally {
    local.closeAllConnections();
    local.close();
  }
  page = await reopen();
  await focus(api.id);
  await expect(panel(api).locator(".ade-response pre")).toContainText(
    '"run": 2',
  );
  await focus(design.id);
  await keys();
  await focus(article.id);
  await expect(panel(article).locator(".ade-paper-plot .katex")).toBeVisible();
  await expect(panel(article).locator(".ade-outdated")).toHaveCount(0);
  assert.equal(hits, 2);
  evidence.sources = [changed, updated, (await object(api.id)).data.ade].map(
    (o) => ({ kind: o.embed.type, versions: o.sourceVersions }),
  );
  mark(
    "reopened all three documents without an implicit HTTP request or another TS build",
  );
}
