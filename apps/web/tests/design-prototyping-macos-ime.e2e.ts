import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, "../../..");
const sources = [
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/uiStyleEditing.ts",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/App.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/progressiveSession.ts",
  "apps/web/tests/mac-ime.swift",
  "apps/web/tests/design-prototyping-macos-ime.e2e.ts",
  "apps/desktop/main.cjs",
  "target/debug/wa-server",
];
async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      sources.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(join(root, file)))
          .digest("hex"),
      ]),
    ),
  );
}
async function call<T>(
  page: Page,
  action: string,
  payload: unknown = {},
): Promise<T> {
  return page.evaluate(
    async ({ action, payload }) =>
      (window as any).workanythingPersonal.call(action, payload),
    { action, payload },
  );
}
type ObservedEvent = {
  type: string;
  isTrusted: boolean;
  data: string | null;
  key: string | null;
  isComposing: boolean | null;
  atUnixMs: number;
};
test("DP V09 actual macOS 2Set: 일반 문구·요청·검색의 조합/Escape와 owner 저장", async () => {
  test.skip(
    process.platform !== "darwin" || process.env.WA_OS_IME_E2E !== "1",
    "기존 입력 권한과 실제 macOS 입력기를 사용하는 명시적 검사",
  );
  test.setTimeout(100000);
  const directory = join(TEST_RUN_DIR, "design-prototyping-macos-ime");
  const profile = join(directory, "profile"),
    helper = join(directory, "mac-ime");
  await mkdir(profile, { recursive: true });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({ mode: "local", runtimeEnabled: false }),
    { flag: "wx" },
  );
  await exec("xcrun", [
    "swiftc",
    "-module-cache-path",
    join(directory, "module-cache"),
    join(root, "apps/web/tests/mac-ime.swift"),
    "-o",
    helper,
  ]);
  const inspect = JSON.parse((await exec(helper, ["inspect"])).stdout);
  await writeFile(
    join(directory, "inspection-before.json"),
    JSON.stringify(inspect, null, 2),
    { flag: "wx" },
  );
  // No permission prompt, preference editing, or new input-source installation.
  expect(inspect.accessibilityTrusted).toBe(true);
  expect(inspect.postEventAccess).toBe(true);
  expect(
    inspect.enabledSources.some(
      (source: any) => source.id === "com.apple.inputmethod.Korean.2SetKorean",
    ),
  ).toBe(true);
  const originalSource = inspect.current.id;
  const initialHashes = await hashes();
  const hook = join(directory, "hide-until-owned-focus.cjs");
  await writeFile(
    hook,
    'const {BrowserWindow,app}=require("electron"); global.__ownedImeShow=BrowserWindow.prototype.show; BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)}; app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n',
    { flag: "wx" },
  );
  const web = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      watch: null,
      hmr: false,
    },
  });
  let app: ElectronApplication | undefined, page: Page | undefined;
  let inputSourceTouched = false;
  const result: Record<string, unknown> = {
    inspect,
    initialHashes,
    actualOsIme: true,
    physicalKeyboard: false,
    modelCalled: false,
  };
  const errors: string[] = [],
    logs: string[] = [];
  const closeOwnedApp = async () => {
    if (!app) return;
    // Only cleanup of this disposable fixture, never evidence for shutdown UX.
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({
          response: 1,
          checkboxChecked: false,
        });
      })
      .catch(() => {});
    await app.close();
    app = undefined;
  };
  try {
    await web.listen();
    const address = web.httpServer!.address();
    if (!address || typeof address === "string")
      throw Error("Vite address missing");
    const origin = `http://127.0.0.1:${address.port}`;
    const launch = async () => {
      const env = Object.fromEntries(
        Object.entries({
          ...process.env,
          WA_DESKTOP_DEV_URL: origin,
          WA_DESKTOP_DEV_PROFILE: profile,
          WA_DESKTOP_TEST_MODE: "1",
        }).filter((v): v is [string, string] => typeof v[1] === "string"),
      );
      delete env.ELECTRON_RUN_AS_NODE;
      app = await _electron.launch({
        args: ["-r", hook, join(root, "apps/desktop")],
        cwd: root,
        env,
      });
      app.process().stdout?.on("data", (b) => logs.push(String(b)));
      app.process().stderr?.on("data", (b) => logs.push(String(b)));
      page = await app.firstWindow();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(e.message));
      await expect(
        page.getByRole("heading", { name: "개인 작업", exact: true }),
      ).toBeVisible();
    };
    await launch();
    const p = page!;
    await p.setViewportSize({ width: 1440, height: 900 });
    await p
      .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
      .click();
    const canvasTitle = (await p.locator(".canvas-title").innerText()).trim();
    const canvasId = (await p
      .locator('.dock-canvas-slot[data-active="true"]')
      .getAttribute("data-canvas-id"))!;
    await p.getByRole("button", { name: "시안 만들기", exact: true }).click();
    await p.getByLabel("UI 요소 선택", { exact: true }).selectOption("title");
    const text = p.getByLabel("제목 문구", { exact: true });
    await text.fill("");
    const objectId = (await p
      .getByTestId("object-ui-screen")
      .getAttribute("data-object-id"))!;
    const before = await call<any>(p, "readDocument", { id: canvasId });
    const windowTitle = `WorkAnything owned IME ${randomUUID()}`;
    const owned = {
      namespace: "workanything.ime-owned-fixture.v1",
      pid: app!.process().pid!,
      executable: await realpath(app!.process().spawnfile),
      profile,
      title: windowTitle,
      fieldLabel: "제목 문구",
    };
    const manifest = join(directory, "owned-ime.json");
    await writeFile(manifest, JSON.stringify(owned, null, 2), { flag: "wx" });
    result.nativeWindowAfterShow = await app!.evaluate(
      ({ app, BrowserWindow }, title) => {
        app.setAccessibilitySupportEnabled(true);
        const win = BrowserWindow.getAllWindows()[0];
        win.setTitle(title);
        (global as any).__ownedImeShow.call(win);
        win.focus();
        app.focus({ steal: true });
        return {
          mainPid: process.pid,
          windows: BrowserWindow.getAllWindows().map((w) => ({
            id: w.id,
            title: w.getTitle(),
            url: w.webContents.getURL(),
            visible: w.isVisible(),
            focused: w.isFocused(),
          })),
        };
      },
      windowTitle,
    );
    const observe = async (label: string) => {
      const input = p.getByLabel(label, { exact: true });
      await input.click();
      await input.evaluate((node) => {
        const events: ObservedEvent[] = [];
        (node as any).__dpImeEvents = events;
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
                isComposing: e.isComposing ?? null,
                atUnixMs: performance.timeOrigin + e.timeStamp,
              });
            },
            true,
          );
        }
      });
      await writeFile(
        manifest,
        JSON.stringify({ ...owned, fieldLabel: label }, null, 2),
      );
      result[`nativeActivate-${label}`] = JSON.parse(
        (await exec(helper, ["focus-owned", manifest])).stdout,
      );
      await expect
        .poll(() =>
          input.evaluate(
            (n) => document.hasFocus() && document.activeElement === n,
          ),
        )
        .toBe(true);
      // DOM focus is not native AX focus. Wait for the exact owned PID/window/field.
      const nativeAttempts: unknown[] = [];
      result[`nativeFocus-${label}`] = nativeAttempts;
      await expect
        .poll(
          async () => {
            const check = JSON.parse(
              (await exec(helper, ["target", manifest])).stdout,
            );
            nativeAttempts.push(check);
            return (
              check.target.active &&
              check.target.windowTitle === windowTitle &&
              Object.values(check.target.focusedAttributes).includes(label)
            );
          },
          { timeout: 10000 },
        )
        .toBe(true);
      return input;
    };
    await observe("제목 문구");
    result.titleTarget = JSON.parse(
      (await exec(helper, ["target", manifest])).stdout,
    );
    inputSourceTouched = true;
    result.titleHangul = JSON.parse(
      (await exec(helper, ["hangul", manifest])).stdout,
    );
    await expect(text).toHaveValue("한글 ");
    result.titleEscape = JSON.parse(
      (await exec(helper, ["hangul-escape", manifest])).stdout,
    );
    const finalTitle = await text.inputValue();
    expect(["한글 ", "한글 한"]).toContain(finalTitle);
    await expect(text).toBeFocused();
    await expect(p.getByLabel("UI 요소 선택", { exact: true })).toHaveValue(
      "title",
    );
    await expect(p.getByTestId("object-ui-screen")).toHaveCount(1);
    const titleEvents: ObservedEvent[] = await text.evaluate(
      (n) => (n as any).__dpImeEvents,
    );
    expect(
      titleEvents.some((e) => e.type === "compositionstart" && e.isTrusted),
    ).toBe(true);
    expect(
      titleEvents.some(
        (e) =>
          e.type === "compositionupdate" &&
          e.isTrusted &&
          /[ㄱ-ㅎ가-힣]/.test(e.data ?? ""),
      ),
    ).toBe(true);
    expect(
      titleEvents.some((e) => e.type === "compositionend" && e.isTrusted),
    ).toBe(true);
    await text.press("Tab");
    await expect(
      p
        .getByTestId("object-ui-screen")
        .frameLocator("iframe")
        .getByRole("heading", { name: finalTitle.trim(), exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const doc = await call<any>(p, "readDocument", { id: canvasId });
        return doc.objects.find((o: any) => o.id === objectId)?.data
          .progressiveUi.ui.elements.title.props.text;
      })
      .toBe(finalTitle);
    const after = await call<any>(p, "readDocument", { id: canvasId });
    expect(after.objects.length).toBe(before.objects.length);
    result.titleEvents = titleEvents;
    result.finalTitle = finalTitle;
    await p.screenshot({ path: join(directory, "01-actual-os-title.png") });

    await p
      .getByRole("button", { name: "생성·개인 초안", exact: true })
      .click();
    const request = p.getByLabel("UI 생성 요청", { exact: true });
    await request.fill("");
    await observe("UI 생성 요청");
    result.requestHangul = JSON.parse(
      (await exec(helper, ["hangul", manifest])).stdout,
    );
    await expect(request).toHaveValue("한글 ");
    result.requestEscape = JSON.parse(
      (await exec(helper, ["hangul-escape", manifest])).stdout,
    );
    await expect(request).toBeFocused();
    expect(["한글 ", "한글 한"]).toContain(await request.inputValue());
    result.requestEvents = await request.evaluate(
      (n) => (n as any).__dpImeEvents,
    );
    await expect(p.locator(".pui-draft")).toHaveCount(0);
    expect(
      (await call<any>(p, "readDocument", { id: canvasId })).objects,
    ).toEqual(after.objects);
    await p.screenshot({ path: join(directory, "02-actual-os-request.png") });

    await p.getByRole("button", { name: "명령 검색", exact: true }).click();
    const query = await observe("명령 검색어");
    result.searchHangul = JSON.parse(
      (await exec(helper, ["hangul", manifest])).stdout,
    );
    await expect(query).toHaveValue("한글 ");
    result.searchEvents = await query.evaluate((n) => (n as any).__dpImeEvents);
    await expect(
      p.getByRole("dialog", { name: "명령 검색", exact: true }),
    ).toBeVisible();
    await expect(p.getByTestId("object-ui-screen")).toHaveCount(1);
    await p.screenshot({ path: join(directory, "03-actual-os-search.png") });
    await query.press("Escape");
    await expect(
      p.getByRole("dialog", { name: "명령 검색", exact: true }),
    ).toHaveCount(0);
    await expect(
      p.getByRole("button", { name: "명령 검색", exact: true }),
    ).toBeFocused();
    await closeOwnedApp();
    await launch();
    await page!
      .locator(".personal-recent-grid")
      .getByRole("button", { name: canvasTitle, exact: true })
      .click();
    expect(
      (await call<any>(page!, "readDocument", { id: canvasId })).objects,
    ).toEqual(after.objects);
    result.canonicalSavedAndReopened = true;
    result.versions = await app!.evaluate(() => process.versions);
    const finalHashes = await hashes();
    result.finalHashes = finalHashes;
    expect(finalHashes).toEqual(initialHashes);
    result.sourceUnchangedDuringRun = true;
    expect(errors).toEqual([]);
    result.passed = true;
  } catch (e) {
    result.error = String(e);
    if (app)
      result.nativeWindowsOnFailure = await app
        .evaluate(({ BrowserWindow }) => ({
          mainPid: process.pid,
          windows: BrowserWindow.getAllWindows().map((w) => ({
            id: w.id,
            title: w.getTitle(),
            url: w.webContents.getURL(),
            visible: w.isVisible(),
            focused: w.isFocused(),
          })),
        }))
        .catch(() => null);
    if (e && typeof e === "object" && "stdout" in e)
      result.helperStdout = e.stdout;
    await page
      ?.screenshot({ path: join(directory, "failure.png") })
      .catch(() => {});
    throw e;
  } finally {
    result.sourceRestore = inputSourceTouched
      ? JSON.parse((await exec(helper, ["restore", originalSource])).stdout)
      : {
          skipped: true,
          reason: "키 전송 단계 전에 중단되어 입력기를 바꾸지 않았습니다.",
          current: JSON.parse((await exec(helper, ["inspect"])).stdout).current,
        };
    await closeOwnedApp();
    await web.close();
    result.pageErrors = errors;
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(result, null, 2),
      { flag: "wx" },
    );
    await writeFile(join(directory, "electron.log"), logs.join(""), {
      flag: "wx",
    });
  }
});
