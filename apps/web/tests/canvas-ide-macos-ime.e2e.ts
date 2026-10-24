import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { cp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TEST_RUN_DIR } from "./artifacts";

const exec = promisify(execFile);
type OwnerDocument = {
  objects: {
    id: string;
    kind: string;
    text: string;
    data: { ideFile?: { path: string } };
  }[];
};
async function call<T>(
  page: Page,
  action: string,
  payload: unknown = {},
): Promise<T> {
  return page.evaluate(
    async ({ action, payload }) =>
      (window as any).workanythingPersonal.call(action, payload),
    { action, payload },
  ) as Promise<T>;
}
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
test("실제 macOS 2Set IME: owned PID 하드웨어 키·한글 조합·Escape·Y.Text·owner 저장재열기", async () => {
  test.skip(
    process.platform !== "darwin" || process.env.WA_OS_IME_E2E !== "1",
    "실제 macOS 입력 source/owned PID 키 전송을 명시한 검사입니다.",
  );
  test.setTimeout(85000);
  const root = resolve(import.meta.dirname, "../../.."),
    directory = join(TEST_RUN_DIR, "ide-macos-ime"),
    fixture = join(directory, "frozen-runtime"),
    profile = join(directory, "profile"),
    helper = join(directory, "mac-ime"),
    manifest = join(directory, "owned-ime.json");
  await mkdir(join(fixture, "target/debug"), { recursive: true });
  await mkdir(join(fixture, "apps/web"), { recursive: true });
  await mkdir(profile, { recursive: true });
  await cp(join(root, "apps/desktop"), join(fixture, "apps/desktop"), {
    recursive: true,
    filter: (path) =>
      !/(?:^|\/)(?:dist|resources|node_modules)(?:\/|$)/.test(path),
  });
  for (const file of ["wa-server", "wa"])
    await cp(
      join(root, "target/debug", file),
      join(fixture, "target/debug", file),
    );
  await cp(join(root, "skills"), join(fixture, "skills"), { recursive: true });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({ mode: "local", runtimeEnabled: false }),
    { flag: "wx" },
  );
  const swift = join(root, "apps/web/tests/mac-ime.swift");
  await exec("xcrun", [
    "swiftc",
    "-module-cache-path",
    join(directory, "module-cache"),
    swift,
    "-o",
    helper,
  ]);
  const initialInspect = JSON.parse((await exec(helper, ["inspect"])).stdout);
  await writeFile(
    join(directory, "inspection-before.json"),
    JSON.stringify(initialInspect, null, 2) + "\n",
    { flag: "wx" },
  );
  expect(initialInspect.accessibilityTrusted).toBe(true);
  expect(initialInspect.postEventAccess).toBe(true);
  const originalSource = initialInspect.current.id;
  expect(
    initialInspect.enabledSources.some(
      (source: any) => source.id === "com.apple.inputmethod.Korean.2SetKorean",
    ),
  ).toBe(true);
  const hook = join(directory, "hide-until-owned-focus.cjs");
  await writeFile(
    hook,
    `const {BrowserWindow,app}=require("electron"); global.__ownedImeShow=BrowserWindow.prototype.show; BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false);}; app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n`,
    { flag: "wx" },
  );
  let web: PreviewServer | undefined,
    app: ElectronApplication | undefined,
    activePage: Page | undefined,
    attempted = false;
  const errors: string[] = [],
    logs: string[] = [],
    result: Record<string, unknown> = { initialInspect };
  const build = await readFile(
    join(root, "apps/web/dist/.workanything-build.json"),
  );
  const launch = async (origin: string) => {
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: origin,
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await _electron.launch({
      args: ["-r", hook, join(fixture, "apps/desktop")],
      cwd: fixture,
      env,
      timeout: 25000,
    });
    app.process().stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    app.process().stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    const page = await app.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    return { app, page };
  };
  try {
    web = await preview({
      root: join(root, "apps/web"),
      configFile: join(root, "apps/web/vite.config.ts"),
      preview: { host: "127.0.0.1", port: 0, strictPort: false },
    });
    const address = web.httpServer.address();
    if (!address || typeof address === "string")
      throw Error("preview port missing");
    const origin = `http://127.0.0.1:${address.port}`;
    let started = await launch(origin);
    app = started.app;
    let page = started.page;
    activePage = page;
    await page.locator(".personal-recent-grid button").first().click();
    const canvas = page.locator('.dock-canvas-slot[data-active="true"]');
    const canvasId = (await canvas.getAttribute("data-canvas-id"))!;
    await canvas
      .getByRole("button", { name: "프로젝트 파일 추가", exact: true })
      .click();
    await canvas
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    let panel = canvas
      .getByTestId("object-ide-project")
      .locator(".canvas-ide-panel");
    const fileName = "ime-owned.ts",
      initial = "// 😀 owned OS IME fixture\r\n";
    await panel
      .getByLabel("프로젝트 파일 가져오기", { exact: true })
      .setInputFiles({
        name: fileName,
        mimeType: "text/typescript",
        buffer: Buffer.from(initial),
      });
    await expect(
      panel.locator(`.ide-file-list button[title="${fileName}"]`),
    ).toBeVisible();
    await panel.locator(`.ide-file-list button[title="${fileName}"]`).click();
    const input = panel.getByLabel(`${fileName} 파일 원문`, { exact: true });
    await input.click();
    await input.press("ControlOrMeta+End");
    await input.evaluate((node) => {
      const events: any[] = [];
      (window as any).ownedOsImeEvents = events;
      for (const type of [
        "keydown",
        "keyup",
        "beforeinput",
        "input",
        "compositionstart",
        "compositionupdate",
        "compositionend",
      ]) {
        node.addEventListener(
          type,
          (event) => {
            const e = event as InputEvent & KeyboardEvent & CompositionEvent;
            events.push({
              type,
              isTrusted: e.isTrusted,
              data: e.data ?? null,
              key: e.key ?? null,
              keyCode: e.keyCode ?? null,
              inputType: e.inputType ?? null,
              isComposing: e.isComposing ?? null,
              atUnixMs: performance.timeOrigin + e.timeStamp,
            });
          },
          true,
        );
      }
    });
    const title = `WorkAnything owned IME ${randomUUID()}`;
    const pid = app.process().pid!;
    const executable = await realpath(app.process().spawnfile);
    await writeFile(
      manifest,
      JSON.stringify(
        {
          namespace: "workanything.ime-owned-fixture.v1",
          pid,
          executable,
          profile,
          title,
          fieldLabel: `${fileName} 파일 원문`,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    await app.evaluate(({ app, BrowserWindow }, title) => {
      app.setAccessibilitySupportEnabled(true);
      const win = BrowserWindow.getAllWindows()[0];
      win.setTitle(title);
      (global as any).__ownedImeShow.call(win);
      win.focus();
      app.focus({ steal: true });
    }, title);
    await input.click();
    await input.press("ControlOrMeta+End");
    await expect
      .poll(() =>
        input.evaluate(
          (node) => document.hasFocus() && document.activeElement === node,
        ),
      )
      .toBe(true);
    result.targetInspection = JSON.parse(
      (await exec(helper, ["target", manifest])).stdout,
    );
    attempted = true;
    const hangul = JSON.parse(
      (await exec(helper, ["hangul", manifest])).stdout,
    );
    result.hangul = hangul;
    const measure = () =>
      input.evaluate((node) => {
        const view = (node as any).cmTile?.root?.view;
        const y = view?.plugins
          .map((plugin: any) => plugin.value)
          .find((value: any) => value?._ytext)?._ytext;
        return {
          cm: view?.state.doc.toString(),
          y: y?.toString(),
          length: view?.state.doc.length,
          yLength: y?.length,
          composing: view?.composing,
          focused: document.activeElement === node,
        };
      });
    await expect.poll(async () => (await measure()).cm).toBe(initial + "한글 ");
    const committed = await measure();
    expect(committed.y).toBe(committed.cm);
    expect(committed.length).toBe(committed.yLength);
    expect(committed.composing).toBe(false);
    result.committed = committed;
    await input.press("ControlOrMeta+End");
    const escaped = JSON.parse(
      (await exec(helper, ["hangul-escape", manifest])).stdout,
    );
    result.escape = escaped;
    await expect.poll(async () => (await measure()).composing).toBe(false);
    const afterEscape = await measure();
    expect([initial + "한글 ", initial + "한글 한"]).toContain(afterEscape.cm);
    expect(afterEscape.y).toBe(afterEscape.cm);
    expect(afterEscape.length).toBe(afterEscape.yLength);
    result.afterEscape = afterEscape;
    const events = await page.evaluate(() => (window as any).ownedOsImeEvents);
    result.events = events;
    expect(
      events.some(
        (event: any) => event.type === "compositionstart" && event.isTrusted,
      ),
    ).toBe(true);
    expect(
      events.some(
        (event: any) =>
          event.type === "compositionupdate" &&
          event.isTrusted &&
          /[ㄱ-ㅎ가-힣]/.test(event.data ?? ""),
      ),
    ).toBe(true);
    expect(
      events.some(
        (event: any) =>
          event.type === "compositionend" &&
          event.isTrusted &&
          event.atUnixMs >= escaped.posted[0].downAtUnixMs &&
          event.atUnixMs < escaped.restoreStartedAtUnixMs,
      ),
    ).toBe(true);
    await panel.getByRole("button", { name: "지금 저장", exact: true }).click();
    await expect
      .poll(
        async () =>
          (
            await call<OwnerDocument>(page, "readDocument", { id: canvasId })
          ).objects.find((object) => object.data.ideFile?.path === fileName)
            ?.text,
      )
      .toBe(afterEscape.cm);
    const before = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    result.ownerBefore = before;
    await page.screenshot({
      path: join(directory, "actual-os-hangul-completed.png"),
    });
    const canvasTitle = (
      await page.locator(".canvas-title").innerText()
    ).trim();
    await app.close();
    app = undefined;
    started = await launch(origin);
    app = started.app;
    page = started.page;
    activePage = page;
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: canvasTitle, exact: true })
      .click();
    const after = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    result.ownerAfter = after;
    expect(
      after.objects.filter((object) => object.kind === "ide-file"),
    ).toEqual(before.objects.filter((object) => object.kind === "ide-file"));
    result.completedAt = new Date().toISOString();
    result.versions = await app.evaluate(() => process.versions);
    result.productionMarkerSha256 = hash(build);
    expect(
      hash(
        await readFile(join(root, "apps/web/dist/.workanything-build.json")),
      ),
    ).toBe(hash(build));
    result.sourceSha256 = Object.fromEntries(
      await Promise.all(
        [
          "apps/web/src/content.tsx",
          "apps/web/src/document.ts",
          "apps/web/tests/mac-ime.swift",
          "apps/web/tests/canvas-ide-macos-ime.e2e.ts",
          "apps/desktop/main.cjs",
          "target/debug/wa-server",
        ].map(async (path) => [path, hash(await readFile(join(root, path)))]),
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    if (activePage && !activePage.isClosed()) {
      try {
        result.eventsOnExit = await activePage.evaluate(
          () => (window as any).ownedOsImeEvents ?? [],
        );
        result.editorOnExit = await activePage
          .locator(
            '.dock-canvas-slot[data-active="true"] .canvas-ide-panel .cm-content',
          )
          .first()
          .evaluate((node) => {
            const view = (node as any).cmTile?.root?.view;
            const y = view?.plugins
              .map((plugin: any) => plugin.value)
              .find((value: any) => value?._ytext)?._ytext;
            return {
              cm: view?.state.doc.toString(),
              y: y?.toString(),
              composing: view?.composing,
            };
          });
      } catch (error) {
        result.exitInspectionError = String(error);
      }
    }
    if (attempted) {
      try {
        result.finalSourceRestore = JSON.parse(
          (await exec(helper, ["restore", originalSource])).stdout,
        );
      } catch (error) {
        result.finalSourceRestoreError = String(error);
      }
    }
    await app?.close();
    if (web)
      await new Promise<void>((resolve, reject) =>
        web!.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(result, null, 2) + "\n",
      { flag: "wx" },
    );
    await writeFile(join(directory, "electron.log"), logs.join(""), {
      flag: "wx",
    });
    await writeFile(
      join(directory, "page-errors.json"),
      JSON.stringify(errors, null, 2) + "\n",
      { flag: "wx" },
    );
  }
});
