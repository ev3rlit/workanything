import { chromium, _electron as electron, expect } from "@playwright/test";
import { preview } from "vite";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdir, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const root = process.cwd();
const output = path.join(root, ".analysis/mobile-app", String(Date.now()));
await mkdir(output, { recursive: true });
const file = path.join(output, "mobile.wa");
if (process.env.WA_MOBILE_SOURCE)
  await copyFile(process.env.WA_MOBILE_SOURCE, file);
const checks = [],
  errors = [];
let probe, browser, desktop;
let pending = [];
function startProbe() {
  probe = spawn(
    path.join(root, "apps/mobile/src-tauri/target/debug/storage-probe"),
    [file],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  probe.stderr.on("data", (data) => errors.push(String(data)));
  createInterface({ input: probe.stdout }).on("line", (line) => {
    const result = JSON.parse(line),
      waiter = pending.shift();
    if (!waiter) throw Error("Unexpected native reply");
    if (result.ok) waiter.resolve(result.value);
    else waiter.reject(Error(result.error));
  });
  probe.once("exit", () => {
    for (const waiter of pending.splice(0))
      waiter.reject(Error("native owner exited"));
  });
}
function call(action, payload = {}) {
  if (!probe || probe.exitCode !== null || probe.signalCode !== null)
    return Promise.reject(Error("native owner is not running"));
  return new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
    probe.stdin.write(JSON.stringify({ action, payload }) + "\n");
  });
}
async function stopProbe() {
  if (probe && probe.exitCode === null && probe.signalCode === null) {
    const ended = once(probe, "exit");
    probe.kill("SIGKILL");
    await ended;
  }
  probe = undefined;
}
const mobileWeb = await preview({
  root: path.join(root, "apps/mobile"),
  configFile: path.join(root, "apps/mobile/vite.config.ts"),
  preview: { host: "127.0.0.1", port: 0, strictPort: false },
});
let desktopWeb;
try {
  startProbe();
  const workspace = await call("readPersonalWorkspace"),
    canvas = workspace.canvases[0].id;
  const before = await call("readDocument", { id: canvas });
  const originalNote = before.objects.find((object) => object.id === "note");
  const assetUrl = before.objects.find((o) => o.kind === "image").data.url;
  const assetBefore = await call("readPersonalAsset", { url: assetUrl });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1024, height: 1366 },
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  await context.exposeBinding("nativeCall", (_, action, payload) =>
    call(action, payload),
  );
  await context.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: (_command, args) => window.nativeCall(args.action, args.payload),
    };
  });
  let page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(mobileWeb.resolvedUrls.local[0]);
  const viewport = page.locator(".viewport");
  await expect(viewport).toHaveAttribute("data-ready", "true");
  let editor = page.getByRole("textbox", { name: "note 본문" });
  await editor.tap();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("모바일 한글 왕복 👋🏽");
  await expect
    .poll(
      async () =>
        (await call("readDocument", { id: canvas })).objects.find(
          (o) => o.id === "note",
        ).text,
    )
    .toBe("모바일 한글 왕복 👋🏽");
  await expect(viewport).toHaveAttribute("data-stored", "true");
  checks.push(
    "Chromium touch focus + Korean Unicode input -> real native Rust/SQLite commit (not native IME)",
  );
  await page.getByRole("button", { name: "실행 취소", exact: true }).tap();
  await expect(editor).toContainText(originalNote.text);
  await page.getByRole("button", { name: "다시 실행", exact: true }).tap();
  await expect(editor).toContainText("모바일 한글 왕복");
  const handle = page.getByRole("button", { name: "note 이동" });
  const box = await handle.boundingBox();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: box.x + 80, y: box.y + 20 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: box.x + 140, y: box.y + 80 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(
      async () =>
        (await call("readDocument", { id: canvas })).objects.find(
          (o) => o.id === "note",
        ).x,
    )
    .toBe(originalNote.x + 60);
  checks.push("touch emulation move + shared Yjs undo/redo");
  await context.setOffline(true);
  await editor.tap();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(" 오프라인");
  await expect
    .poll(
      async () =>
        (await call("readDocument", { id: canvas })).objects.find(
          (o) => o.id === "note",
        ).text,
    )
    .toContain("오프라인");
  await expect(viewport).toHaveAttribute("data-stored", "true");
  const committed = await call("readDocument", { id: canvas });
  await page.screenshot({ path: path.join(output, "portrait.png") });
  await page.setViewportSize({ width: 1366, height: 1024 });
  await page.screenshot({ path: path.join(output, "landscape.png") });
  await page.setViewportSize({ width: 744, height: 900 });
  await expect(editor).toBeVisible();
  await page.screenshot({ path: path.join(output, "narrow.png") });
  checks.push(
    "network disabled editing; portrait/landscape/narrow screenshots (browser viewport only)",
  );
  await stopProbe();
  startProbe();
  assert.deepEqual(
    (await call("readDocument", { id: canvas })).objects,
    committed.objects,
  );
  assert.deepEqual(
    await call("readPersonalAsset", { url: assetUrl }),
    assetBefore,
  );
  await context.setOffline(false);
  await page.reload();
  await expect(editor).toContainText("오프라인");
  await expect(page.locator("[role=alert]")).toHaveCount(0);
  checks.push(
    "SIGKILL native owner after commit -> reopen same .wa; document/image bytes/opaque payload retained",
  );
  await page.close();
  await stopProbe();
  const desktopFile = path.join(output, "desktop-copy.wa");
  await copyFile(file, desktopFile);
  desktopWeb = await preview({
    root: path.join(root, "apps/web"),
    configFile: path.join(root, "apps/web/vite.config.ts"),
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  desktop = await electron.launch({
    args: [path.join(root, "apps/desktop/main.cjs")],
    env: {
      ...process.env,
      WA_DESKTOP_DEV_URL: desktopWeb.resolvedUrls.local[0],
      WA_DESKTOP_DEV_PROFILE: path.join(output, "desktop-profile"),
      WA_DESKTOP_TEST_MODE: "1",
    },
  });
  const desktopPage = await desktop.firstWindow();
  await expect(
    desktopPage.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, desktopFile);
  await desktopPage
    .locator('summary[aria-label="프로젝트 추가"]')
    .first()
    .click();
  await desktopPage
    .getByRole("button", { name: "프로젝트 파일 열기…", exact: true })
    .click();
  await desktopPage
    .locator(".personal-recent-grid button")
    .filter({ hasText: "iPad 실험" })
    .click();
  await expect(desktopPage.locator(".canvas-surface")).toBeVisible({
    timeout: 30000,
  });
  const desktopCall = (action, payload = {}) =>
    desktopPage.evaluate(
      ({ action, payload }) =>
        window.workanythingPersonal.call(action, payload),
      { action, payload },
    );
  const record = (await desktopCall("listProjectFiles")).find(
    (r) => r.path === desktopFile,
  );
  const payload = { id: canvas, projectSession: record.session };
  assert.deepEqual(
    (await desktopCall("readDocument", payload)).objects,
    committed.objects,
  );
  assert.deepEqual(
    await desktopCall("readPersonalAsset", {
      url: assetUrl,
      projectSession: record.session,
    }),
    assetBefore,
  );
  const note = desktopPage.getByTestId("object-sticky").first();
  await note.dblclick();
  const desktopEditor = note.getByRole("textbox").first();
  await desktopEditor.click();
  await desktopPage.keyboard.press("ControlOrMeta+a");
  await desktopPage.keyboard.insertText("Electron에서 수정한 한글");
  await desktopPage.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(
      async () =>
        (await desktopCall("readDocument", payload)).objects.find(
          (o) => o.id === "note",
        ).text,
    )
    .toBe("Electron에서 수정한 한글");
  await desktopPage.screenshot({ path: path.join(output, "desktop.png") });
  // The owner read above is the commit evidence. The desktop intentionally asks
  // to confirm quit when the current UI marker is unknown (including home).
  await desktop.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_window, options) => {
      if (options.message !== "현재 문서의 저장 상태를 확인하세요.")
        throw Error("Unexpected test dialog");
      return { response: 1, checkboxChecked: false };
    };
  });
  await desktop.close();
  desktop = undefined;
  await copyFile(desktopFile, file);
  startProbe();
  const back = await call("readDocument", { id: canvas });
  assert.equal(
    back.objects.find((o) => o.id === "note").text,
    "Electron에서 수정한 한글",
  );
  assert.deepEqual(
    back.objects.find((o) => o.id === "opaque"),
    before.objects.find((o) => o.id === "opaque"),
  );
  assert.deepEqual(
    await call("readPersonalAsset", { url: assetUrl }),
    assetBefore,
  );
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(mobileWeb.resolvedUrls.local[0]);
  editor = page.getByRole("textbox", { name: "note 본문" });
  await expect(editor).toContainText("Electron에서 수정한 한글");
  checks.push(
    "new Electron profile opens copied .wa; real editor changes -> native mobile adapter reopens; image and opaque payload preserved",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        ok: true,
        environment:
          "Chromium emulation + macOS Rust adapter + Electron; NOT iPad",
        sourceProject: process.env.WA_MOBILE_SOURCE ?? "generated fixture",
        checks,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ output, checks }, null, 2));
} catch (error) {
  if (desktop) {
    const pages = await desktop.windows();
    if (pages[0])
      await pages[0]
        .screenshot({ path: path.join(output, "desktop-failure.png") })
        .catch(() => {});
  }
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      { ok: false, checks, errors, error: String(error) },
      null,
      2,
    ),
  );
  if (desktop) {
    await desktop.evaluate(({ app }) => app.exit(1)).catch(() => {});
    desktop = undefined;
  }
  throw error;
} finally {
  await desktop?.close();
  await browser?.close();
  await stopProbe();
  mobileWeb.httpServer.closeAllConnections();
  await new Promise((resolve) => mobileWeb.httpServer.close(resolve));
  if (desktopWeb) {
    desktopWeb.httpServer.closeAllConnections();
    await new Promise((resolve) => desktopWeb.httpServer.close(resolve));
  }
}
