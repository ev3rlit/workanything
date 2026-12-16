import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tool, create } from "./ade-inputs.mjs";

export async function run({
  page,
  read,
  apply,
  add,
  focus,
  button,
  shot,
  saveTo,
  mark,
  evidence,
  privateText,
  reopen,
  output,
  file,
}) {
  const items = async () => (await read()).objects;
  const initial = await items(),
    balance = initial.find((o) => o.kind === "table"),
    game = initial.find((o) => o.data.ade?.tool === "game");
  const formula = tool("formula", "가속도", 3100, 700, {
    formula: "a*x^2+b",
    from: 0,
    to: 2,
    count: 41,
  });
  const doc = {
    ...tool("document", "가속 실험", 3100, 1250, {
      sourceId: formula.id,
      embed: {
        type: "chart",
        formula: "a*x^2+b",
        a: 1,
        b: 0,
        x: [0, 1, 2, 3, 4],
      },
    }),
    text: "# 곡선 읽기\n계수를 바꾸고 변화를 관찰합니다.",
  };
  const curve = tool("generator", "점수 곡선", 3100, 1800, {
    recipe: {
      namespace: "workanything.tool.v1",
      kind: "experience",
      title: "성장 곡선",
      values: { levels: 10, base: 100, growth: 1.2 },
    },
  });
  const intro = {
    ...initial.find((o) => o.kind === "markdown"),
    id: randomUUID(),
    title: "실험 안내",
    x: 4000,
    text: "# 움직임과 성장\n</script><script>window.tampered=true</script>",
  };
  const hidden = {
    ...intro,
    id: randomUUID(),
    title: "내보내기 차단",
    x: 4400,
    text: "OMIT-" + randomUUID(),
    data: { noExport: true },
  };
  await apply(create([intro, hidden, formula, curve, doc]));
  const app = await add("application", "앱 내보내기");
  let panel = page.locator('[data-object-id="' + app.id + '"] .ade').first();
  const pick = () => panel.getByLabel("포함 대상", { exact: true });
  const mode = () => panel.getByLabel("내보내기 형식", { exact: true });
  const outputs = {};
  const current = async () =>
    (await items()).find((o) => o.id === app.id).data.ade;
  await expect(panel).toHaveAttribute("data-zoom", "edit");
  await expect(pick().locator('option[value="' + hidden.id + '"]')).toHaveCount(
    0,
  );
  const samples = [
    ["web", "곡선 실험", [intro, formula]],
    ["document", "실험 노트", [doc]],
    ["lesson", "가속도 연습", [formula]],
    ["dashboard", "관측과 설정", [formula, balance]],
    ["tool", "점수 변환기", [curve]],
    ["game", "정원의 빛", [game]],
    ["team", "밸런스 검토", [balance]],
  ];
  for (const [key, title, objects] of samples) {
    await mode().selectOption(key);
    await panel.getByLabel("앱 제목").fill(title);
    for (const object of objects) {
      if ((await button(panel, object.title + " 제외").count()) === 0)
        await pick().selectOption(object.id);
    }
    if (key === "lesson") {
      await panel.getByLabel("질문").fill("a=1, b=0일 때 f(2)는?");
      await panel.getByLabel("정답").fill("4");
    }
    if (key === "dashboard") await shot("app-source-scope");
    await button(panel, "미리보기").click();
    const frame = panel.frameLocator('iframe[title="앱 미리보기"]');
    await expect(frame.locator("#root")).toHaveAttribute("data-mode", key, {
      timeout: 30000,
    });
    if (key === "document")
      await expect(frame.locator("svg path")).toHaveCount(1);
    if (key === "dashboard") await shot("app-sandbox");
    const done = await saveTo(key + ".html");
    await button(panel, "HTML 저장").click();
    outputs[key] = await done();
    await expect.poll(async () => (await current()).output?.mode).toBe(key);
    const bytes = await readFile(outputs[key], "utf8");
    assert.equal(
      (await current()).digest,
      createHash("sha256").update(bytes).digest("hex"),
    );
    const json = JSON.parse(bytes.match(/id="wa-source">([^<]*)<\/script>/)[1]);
    assert.deepEqual(
      json.panels.map((p) => p.key),
      objects.map((o) => o.id),
    );
    assert.ok(
      ![file, privateText, hidden.text, "PRIVATE-CANARY-"].some((v) =>
        bytes.includes(v),
      ),
    );
    console.log("saved", key, bytes.length);
  }
  mark(
    "scoped seven independently runnable HTML outputs, digest matched every file and omitted private or unselected objects",
  );
  const requests = [],
    errors = [];
  const html = await readFile(outputs.web);
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
      res.end(html);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await chromium.launch({
    args: ["--enable-unsafe-swiftshader"],
  });
  const proposed = path.join(output, "proposal.json");
  const site = "http://127.0.0.1:" + server.address().port + "/";
  try {
    evidence.browser = browser.version();
    const context = await browser.newContext({
      viewport: { width: 1060, height: 720 },
    });
    const external = await context.newPage();
    external.setDefaultTimeout(12000);
    external.on("pageerror", (e) => errors.push(e.message));
    external.on("request", (r) => {
      if (r.url().startsWith("http")) requests.push(r.url());
    });
    external.on("console", (msg) => {
      if (msg.type() === "error") console.log(msg.text().slice(0, 200));
    });
    const capture = async (name) => {
      const bytes = await external.screenshot({
        path: path.join(output, name + ".png"),
      });
      evidence.hashes[name + ".png"] = createHash("sha256")
        .update(bytes)
        .digest("hex");
    };
    await external.goto(site);
    await expect(external.getByText("움직임과 성장")).toBeVisible();
    assert.equal(await external.evaluate(() => window.tampered), undefined);
    await external.getByRole("link", { name: formula.title }).click();
    await expect(external.locator("code")).toContainText("a*x^2+b");
    await external.goBack();
    await expect(external.getByText("움직임과 성장")).toBeVisible();
    await context.setOffline(true);
    const open = async (name) => {
      await external.goto(pathToFileURL(outputs[name]).href);
      await expect(external.locator("#root")).toHaveAttribute(
        "data-mode",
        name,
      );
    };
    await open("document");
    const d = external.locator("svg path");
    const graph = await d.getAttribute("d");
    await external
      .getByRole("slider", { name: "a", exact: true })
      .press("Home");
    await expect(d).not.toHaveAttribute("d", graph);
    await open("lesson");
    const answer = external.getByRole("spinbutton");
    await answer.fill("2");
    await answer.press("Enter");
    await expect(external.locator("form output")).toHaveText("다시 풀기");
    await answer.fill("4");
    await answer.press("Enter");
    await expect(external.locator("form output")).toHaveText("정답");
    await open("dashboard");
    await expect(external.locator("article")).toHaveCount(2);
    await external.getByRole("searchbox").fill("keeper");
    await expect(external.locator("tbody tr")).toHaveCount(1);
    await capture("app-dashboard-independent");
    await external.setViewportSize({ width: 390, height: 800 });
    assert.equal(
      await external.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    await capture("app-dashboard-mobile");
    await open("tool");
    await external.getByRole("slider", { name: "기본값" }).press("Home");
    await expect(external.locator(".value")).toHaveText("5");
    const csv = external.waitForEvent("download");
    await button(external, "CSV").click();
    const result = await readFile(await (await csv).path(), "utf8");
    assert.equal(result.trim().split(/\r?\n/).length, 11);
    mark(
      "HTTP web navigation and literal script text; offline mobile and desktop dashboard, document slider, graded exercise and tool CSV",
    );
    await external.setViewportSize({ width: 1060, height: 720 });
    await open("game");
    const canvas = external.locator("canvas");
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-tick")))
      .toBeGreaterThan(1);
    const x = Number(await canvas.getAttribute("data-x"));
    await external.keyboard.down("ArrowRight");
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-x")))
      .toBeGreaterThan(x);
    await external.keyboard.up("ArrowRight");
    await canvas.press("p");
    const stop = await canvas.getAttribute("data-tick");
    await external.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    assert.equal(await canvas.getAttribute("data-tick"), stop);
    await canvas.press("r");
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-x")))
      .toBe(x);
    await expect(external.locator("button")).toHaveCount(0);
    assert.equal((await external.locator("body").innerText()).trim(), "");
    await capture("app-game-independent");
    mark(
      "standalone offline Three.js canvas accepted move, pause and reset with zero overlay text or buttons",
    );
    await open("team");
    await external.getByLabel("1행 hp").fill("1410");
    const packet = external.waitForEvent("download");
    await button(external, "변경안 저장").click();
    await (await packet).saveAs(proposed);
    const fields = JSON.parse(await readFile(proposed, "utf8"));
    assert.deepEqual(fields.changes, [
      { row: 0, column: 1, before: "1200", after: "1410" },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [site]);
    evidence.independent = {
      pageErrors: errors,
      requests: requests.length,
      proposal: fields.changes,
    };
  } finally {
    await browser.close();
    server.close();
  }
  await panel.locator("summary").click();
  await panel.getByLabel("표 변경안").setInputFiles(proposed);
  await expect(panel.locator(".ade-after")).toHaveText("1410");
  const table = async () => {
    const grid = (await items()).find((o) => o.id === balance.id).data.table;
    const hp = Object.values(grid.columns).find((c) => c.label === "hp").id;
    return Object.values(grid.rows).find((r) => r.order === 0).cells[hp];
  };
  assert.ok((await table()).includes("1200"));
  await shot("app-diff");
  await button(panel, "변경 채택").click();
  await expect.poll(table).toContain("1410");
  await panel.getByLabel("표 변경안").setInputFiles(proposed);
  await expect(panel.getByRole("alert")).toContainText("버전");
  await panel.getByLabel("표 변경안").focus();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-zoom", "preview");
  await expect(page.locator(".canvas-surface").first()).toBeFocused();
  await page.keyboard.press("Meta+z");
  await expect.poll(table).toContain("1200");
  page = await reopen();
  panel = await focus(app.id);
  await expect(mode()).toHaveValue("team");
  await expect(pick()).toHaveValue(balance.id);
  await expect(panel.locator("iframe")).toHaveCount(0);
  mark(
    "reviewed table diff before applying, rejected replay against stale version, one-step undo and reopen without storing executable HTML",
  );
}
