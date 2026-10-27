import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
  type Locator,
} from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

async function hiddenWindowArguments(directory: string) {
  const hook = join(directory, "hide-own-window.cjs");
  await writeFile(
    hook,
    `const { BrowserWindow, app } = require("electron");
BrowserWindow.prototype.show = function () { this.webContents.setBackgroundThrottling(false); };
app.on("browser-window-created", (_event, window) => window.webContents.setBackgroundThrottling(false));\n`,
  );
  return ["-r", hook];
}
async function progressiveSourceHashes(root: string) {
  const source = (await readdir(join(root, "apps/web/src"))).filter(
    (name) => /^progressive/i.test(name) && !name.endsWith(".test.ts"),
  );
  const files = [
    ...source.map((name) => `apps/web/src/${name}`),
    "apps/web/progressiveFrameAssets.ts",
    "apps/web/vite.config.ts",
    "apps/web/package.json",
    "package-lock.json",
    "apps/web/tests/progressive-electron.e2e.ts",
  ];
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(join(root, file)))
          .digest("hex"),
      ]),
    ),
  );
}

/** Observe the actual native DownloadItem in the app's persistent partition. */
async function saveElectronDownload(
  app: ElectronApplication,
  button: Locator,
  filePath: string,
) {
  await app.evaluate(({ BrowserWindow }, target) => {
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().startsWith("http"),
    );
    if (!window) throw Error("Download source window missing");
    (
      globalThis as unknown as { __uiTestDownload: Promise<unknown> }
    ).__uiTestDownload = new Promise((resolve) => {
      window.webContents.session.once("will-download", (_event, item) => {
        item.setSavePath(target);
        item.once("done", (_done, state) =>
          resolve({
            state,
            filename: item.getFilename(),
            path: item.getSavePath(),
          }),
        );
      });
    });
  }, filePath);
  await button.click();
  const completed = await app.evaluate(async () => {
    const test = globalThis as unknown as {
      __uiTestDownload?: Promise<{
        state: string;
        filename: string;
        path: string;
      }>;
    };
    const value = await test.__uiTestDownload;
    delete test.__uiTestDownload;
    return value;
  });
  expect(completed?.state).toBe("completed");
  expect(completed?.path).toBe(filePath);
}

test("실제 Electron V05: 문서 전환·대상 삭제 뒤 늦은 패치 거부와 초안 복구", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 전용 검사입니다.",
  );
  test.setTimeout(90000);
  const root = resolve(import.meta.dirname, "../../.."),
    directory = join(TEST_RUN_DIR, "electron-v05");
  await mkdir(directory, { recursive: true });
  const profile = join(directory, "profile"),
    logs: string[] = [],
    errors: string[] = [];
  const sourceHashes = await progressiveSourceHashes(root);
  await writeFile(
    join(directory, "source-hashes.json"),
    JSON.stringify(sourceHashes, null, 2),
  );
  const hook = join(directory, "hide-own-window.cjs");
  // This hook is loaded only by this isolated test process. The user's other
  // app/window/profile is never selected, hidden, focused or sent key events.
  await writeFile(
    hook,
    `const { BrowserWindow, app } = require("electron");
BrowserWindow.prototype.show = function () { this.webContents.setBackgroundThrottling(false); };
app.on("browser-window-created", (_event, window) => window.webContents.setBackgroundThrottling(false));\n`,
  );
  const vite = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 5191,
      strictPort: true,
      watch: null,
      hmr: false,
    },
  });
  let electron: ElectronApplication | undefined, page: Page | undefined;
  type OwnerDocument = {
    revision: string;
    objects: {
      id: string;
      kind: string;
      title: string;
      data: Record<string, unknown>;
    }[];
  };
  const call = async <T>(action: string, payload: unknown = {}): Promise<T> =>
    page!.evaluate(
      async ({ action, payload }) =>
        (
          window as unknown as {
            workanythingPersonal: {
              call: (action: string, payload: unknown) => Promise<unknown>;
            };
          }
        ).workanythingPersonal.call(action, payload),
      { action, payload },
    ) as Promise<T>;
  const snapshot = (id: string) => call<OwnerDocument>("readDocument", { id });
  const addScreen = async () => {
    await page!
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page!.getByRole("button", { name: "UI 화면", exact: true }).click();
    await expect(page!.locator(".pui-panel")).toBeVisible();
    const object = page!.getByTestId("object-ui-screen").last();
    await expect(
      object
        .frameLocator("iframe")
        .getByRole("heading", { name: "새 UI 화면", exact: true }),
    ).toBeVisible();
    await expect(page!.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    return (await object.getAttribute("data-object-id"))!;
  };
  const observeActualRun = async () =>
    page!.evaluate(async () => {
      const path = "/src/progressiveStream.ts",
        module = await import(/* @vite-ignore */ path);
      const original = module.UiStreamRun.prototype.receive;
      const test = window as unknown as { __v05Runs: Record<string, any> };
      test.__v05Runs = {};
      module.UiStreamRun.prototype.receive = function (chunk: unknown) {
        test.__v05Runs[this.runId] = this;
        return original.call(this, chunk);
      };
    });
  const lastActualRun = async () =>
    page!.evaluate(() => {
      const runs = (
        window as unknown as {
          __v05Runs: Record<string, { runId: string; status: string }>;
        }
      ).__v05Runs;
      const run = Object.values(runs).at(-1)!;
      return { runId: run.runId, status: run.status };
    });
  const latePatch = async (runId: string) =>
    page!.evaluate((runId) => {
      const run = (
        window as unknown as {
          __v05Runs: Record<
            string,
            {
              status: string;
              screen: unknown;
              receive: (chunk: unknown) => boolean;
            }
          >;
        }
      ).__v05Runs[runId];
      const before = JSON.stringify(run.screen),
        status = run.status;
      const accepted = run.receive({
        runId,
        seq: 999,
        text:
          JSON.stringify({
            op: "add",
            path: "/elements/title",
            value: {
              type: "Heading",
              props: { text: "LATE PATCH MUST NOT APPLY" },
              children: [],
            },
          }) + "\n",
        done: true,
      });
      return {
        accepted,
        statusBefore: status,
        statusAfter: run.status,
        screenUnchanged: JSON.stringify(run.screen) === before,
      };
    }, runId);
  try {
    await vite.listen();
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: "http://127.0.0.1:5191",
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: ["-r", hook, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    electron
      .process()
      .stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    electron
      .process()
      .stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    page = await electron.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("button", { name: "오브젝트 더 보기", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await observeActualRun();
    const sourceId = await addScreen(),
      canvasA = await call<string>("getPersonalLastCanvas");
    const beforeA = await snapshot(canvasA);
    await page
      .getByRole("button", { name: "새 개인 캔버스", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByLabel("이름", { exact: true })
      .fill("V05 별도 개인 캔버스 B");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    const secondId = await addScreen(),
      canvasB = await call<string>("getPersonalLastCanvas");
    const beforeB = await snapshot(canvasB);
    await page
      .getByRole("navigation", { name: "개인 캔버스" })
      .getByRole("button", { name: "새 캔버스", exact: true })
      .press("Enter");
    await page
      .locator(`[data-object-id="${sourceId}"] .pui-canvas-hit-area`)
      .click({ position: { x: 50, y: 50 } });
    await page
      .locator(".pui-panel summary")
      .filter({ hasText: "점진 생성" })
      .click();
    await page
      .getByRole("button", { name: "고정 스트림 예제", exact: true })
      .click();
    await expect(
      page
        .locator(`[data-object-id="${sourceId}"]`)
        .frameLocator("iframe")
        .getByRole("heading", { name: "함께 만드는 다음 화면", exact: true }),
    ).toBeVisible();
    const switchingRun = await lastActualRun();
    expect(switchingRun.status).toBe("streaming");
    const auth = await call<{ user: { id: string } }>("personalAuth"),
      draftKey = `pui.personal.${encodeURIComponent(auth.user.id)}.${sourceId}.${canvasA}`;
    await page
      .getByRole("navigation", { name: "개인 캔버스" })
      .getByRole("button", { name: "V05 별도 개인 캔버스 B", exact: true })
      .press("Enter");
    await expect(page.locator(`[data-object-id="${secondId}"]`)).toBeVisible();
    await expect
      .poll(
        async () =>
          (await call<any>("getPersonalTransfer", { key: draftKey }))?.status,
      )
      .toBe("canceled");
    const switchDraft = await call<any>("getPersonalTransfer", {
      key: draftKey,
    });
    const switchLate = await latePatch(switchingRun.runId);
    expect(switchLate).toEqual({
      accepted: false,
      statusBefore: "canceled",
      statusAfter: "canceled",
      screenUnchanged: true,
    });
    expect((await snapshot(canvasA)).objects).toEqual(beforeA.objects);
    expect((await snapshot(canvasB)).objects).toEqual(beforeB.objects);
    expect(await call("getPersonalTransfer", { key: draftKey })).toEqual(
      switchDraft,
    );
    await writeFile(
      join(directory, "document-switch.json"),
      JSON.stringify(
        {
          canvasA,
          canvasB,
          sourceId,
          secondId,
          beforeA,
          beforeB,
          switchingRun,
          switchDraft,
          lateProbe: switchLate,
          lateProbeInput:
            "Valid JSON patch delivered to the actual canceled renderer UiStreamRun; no model/network output impersonated",
          afterA: await snapshot(canvasA),
          afterB: await snapshot(canvasB),
        },
        null,
        2,
      ),
    );
    await page
      .getByRole("navigation", { name: "개인 캔버스" })
      .getByRole("button", { name: "새 캔버스", exact: true })
      .press("Enter");
    await page
      .locator(`[data-object-id="${sourceId}"] .pui-canvas-hit-area`)
      .click({ position: { x: 50, y: 50 } });
    await page
      .locator(".pui-panel summary")
      .filter({ hasText: "점진 생성" })
      .click();
    await expect(
      page.locator(".pui-panel").getByText(/canceled ·/),
    ).toBeVisible();
    await saveElectronDownload(
      electron,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      join(directory, "switched-draft-recovered.json"),
    );
    await page.screenshot({
      path: join(directory, "switched-draft-recovered.png"),
    });
    await page
      .getByRole("button", { name: "원본 화면 보기", exact: true })
      .click();
    await page
      .getByRole("button", { name: "고정 스트림 예제", exact: true })
      .click();
    await expect(
      page
        .locator(`[data-object-id="${sourceId}"]`)
        .frameLocator("iframe")
        .getByRole("heading", { name: "함께 만드는 다음 화면", exact: true }),
    ).toBeVisible();
    const deletedRun = await lastActualRun();
    expect(deletedRun.status).toBe("streaming");
    await page.getByTestId("canvas-surface").focus();
    await page.keyboard.press("Delete");
    await expect(page.locator(`[data-object-id="${sourceId}"]`)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "실행 취소", exact: true }),
    ).toBeEnabled();
    await expect
      .poll(
        async () =>
          (await call<any>("getPersonalTransfer", { key: draftKey }))?.status,
      )
      .toBe("canceled");
    const deletedDraft = await call<any>("getPersonalTransfer", {
      key: draftKey,
    });
    await page.screenshot({
      path: join(directory, "deleted-target-undo-available.png"),
    });
    const replacementId = await addScreen(),
      beforeReplacement = await snapshot(canvasA);
    const deletedLate = await latePatch(deletedRun.runId);
    expect(deletedLate).toEqual({
      accepted: false,
      statusBefore: "canceled",
      statusAfter: "canceled",
      screenUnchanged: true,
    });
    expect((await snapshot(canvasA)).objects).toEqual(
      beforeReplacement.objects,
    );
    expect(
      (await snapshot(canvasA)).objects.some(
        (object) => object.id === sourceId,
      ),
    ).toBe(false);
    expect((await snapshot(canvasB)).objects).toEqual(beforeB.objects);
    expect(await call("getPersonalTransfer", { key: draftKey })).toEqual(
      deletedDraft,
    );
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(
      page.locator(`[data-object-id="${replacementId}"]`),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(page.locator(`[data-object-id="${sourceId}"]`)).toBeVisible();
    await page
      .locator(`[data-object-id="${sourceId}"] .pui-canvas-hit-area`)
      .click({ position: { x: 50, y: 50 } });
    await page
      .locator(".pui-panel summary")
      .filter({ hasText: "점진 생성" })
      .click();
    await expect(
      page.locator(".pui-panel").getByText(/canceled ·/),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "원본 화면 보기", exact: true })
      .click();
    await expect(
      page
        .locator(`[data-object-id="${sourceId}"]`)
        .frameLocator("iframe")
        .getByRole("heading", { name: "새 UI 화면", exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => (await snapshot(canvasA)).objects)
      .toEqual(beforeA.objects);
    await saveElectronDownload(
      electron,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      join(directory, "deleted-draft-recovered.json"),
    );
    await page.screenshot({
      path: join(directory, "deleted-source-and-draft-recovered.png"),
    });
    const windows = await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({
        visible: window.isVisible(),
        backgroundThrottling: window.webContents.getBackgroundThrottling(),
      })),
    );
    expect(
      windows.every(
        (window) => !window.visible && !window.backgroundThrottling,
      ),
    ).toBe(true);
    await writeFile(
      join(directory, "target-deletion.json"),
      JSON.stringify(
        {
          canvasA,
          canvasB,
          sourceId,
          replacementId,
          deletedRun,
          deletedDraft,
          lateProbe: deletedLate,
          beforeReplacement,
          afterRecovery: await snapshot(canvasA),
          preservedOtherDocument: await snapshot(canvasB),
          recovery: {
            mechanism:
              "Existing per-user Undo button and original/draft preview controls",
            dedicatedDeletionNoticeObserved: false,
            originalAndDraftRestored: true,
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          passed: true,
          actualElectron: true,
          windowHiddenToPreserveUserFocus: true,
          input:
            "Playwright CDP only to this isolated renderer; canvas Enter/Delete key events",
          profile,
          vitePort: 5191,
          modelCalled: false,
          fixture: true,
          documentSwitchCanceled: true,
          deletedTargetCanceled: true,
          lateActualRunPatchesRejected: true,
          canonicalAndOtherDocumentPreserved: true,
          originalAndPrivateDraftRecovered: true,
          sourceUnchangedDuringRun:
            JSON.stringify(await progressiveSourceHashes(root)) ===
            JSON.stringify(sourceHashes),
          windows,
          pageErrors: errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } catch (error) {
    if (page && !page.isClosed()) {
      await page
        .screenshot({ path: join(directory, "failure.png") })
        .catch(() => {});
      await writeFile(
        join(directory, "failure.html"),
        await page.content(),
      ).catch(() => {});
    }
    throw error;
  } finally {
    await electron?.close().catch(() => {});
    await vite.close();
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});

test("실제 Electron mock-state: 직접 입력 뒤 name·ID 액션 우선순위와 portable 왕복", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 전용 검사입니다.",
  );
  test.setTimeout(120000);
  const root = resolve(import.meta.dirname, "../../.."),
    directory = join(TEST_RUN_DIR, "electron-mock-state");
  await mkdir(directory, { recursive: true });
  const sourceHashes = await progressiveSourceHashes(root);
  await writeFile(
    join(directory, "source-hashes.json"),
    JSON.stringify(sourceHashes, null, 2),
  );
  const hiddenArgs = await hiddenWindowArguments(directory),
    profile = join(directory, "profile"),
    logs: string[] = [],
    errors: string[] = [];
  const vite = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 5191,
      strictPort: true,
      watch: null,
      hmr: false,
    },
  });
  let electron: ElectronApplication | undefined, page: Page | undefined;
  const start = async () => {
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: "http://127.0.0.1:5191",
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: [...hiddenArgs, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    electron
      .process()
      .stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    electron
      .process()
      .stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    page = await electron.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("button", { name: "오브젝트 더 보기", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    return page;
  };
  const owner = async () =>
    page!.evaluate(async () => {
      const bridge = (
        window as unknown as {
          workanythingPersonal: {
            call: (action: string, payload?: unknown) => Promise<any>;
          };
        }
      ).workanythingPersonal;
      const id = await bridge.call("getPersonalLastCanvas", {});
      return bridge.call("readDocument", { id });
    });
  const matrix: { surface: string; step: string; value: string }[] = [];
  const exercise = async (
    surface: string,
    input: Locator,
    nameButton: Locator,
    idButton: Locator,
    reset: Locator,
  ) => {
    await expect(input).toHaveValue("원래값");
    matrix.push({ surface, step: "original", value: await input.inputValue() });
    await nameButton.click();
    await expect(input).toHaveValue("자동값");
    matrix.push({
      surface,
      step: "name action before typing",
      value: await input.inputValue(),
    });
    await input.fill("이름 액션 전 직접 입력");
    await nameButton.click();
    await expect(input).toHaveValue("자동값");
    matrix.push({
      surface,
      step: "same name action after typing",
      value: await input.inputValue(),
    });
    await input.fill("ID 액션 전 직접 입력");
    await idButton.click();
    await expect(input).toHaveValue("ID 자동값");
    matrix.push({
      surface,
      step: "id action after typing",
      value: await input.inputValue(),
    });
    await input.fill("동일 ID 재호출 전 입력");
    await idButton.click();
    await expect(input).toHaveValue("ID 자동값");
    matrix.push({
      surface,
      step: "same id action after typing",
      value: await input.inputValue(),
    });
    await reset.click();
    await expect(input).toHaveValue("원래값");
    matrix.push({
      surface,
      step: "reset restores original",
      value: await input.inputValue(),
    });
  };
  try {
    await vite.listen();
    const p = await start();
    await p
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await p.getByRole("button", { name: "UI 화면", exact: true }).click();
    await p
      .getByRole("button", { name: "3화면·모달 예제 추가", exact: true })
      .click();
    await p.getByRole("button", { name: "모두 보기", exact: true }).click();
    const detail = p.locator('.canvas-object[aria-label="작업 상세"]');
    await detail
      .locator(".pui-canvas-hit-area")
      .click({ position: { x: 50, y: 50 } });
    const ui = p.locator(".pui-panel");
    await ui
      .locator("summary")
      .filter({ hasText: "UI Spec JSON 편집" })
      .click();
    const spec = JSON.parse(
      await p.getByLabel("UI Spec JSON", { exact: true }).inputValue(),
    );
    spec.ui.elements.note.props.name = "reviewMemo";
    spec.ui.elements.note.props.value = "원래값";
    spec.ui.elements.setByName = {
      type: "Button",
      props: { label: "이름으로 가상값 설정" },
      children: [],
    };
    spec.ui.elements.setById = {
      type: "Button",
      props: { label: "ID로 가상값 설정" },
      children: [],
    };
    spec.ui.elements.layout.children.push("setByName", "setById");
    spec.interactions.setByName = {
      id: "setByName",
      elementId: "setByName",
      event: "press",
      action: { type: "setMockState", key: "reviewMemo", value: "자동값" },
    };
    spec.interactions.setById = {
      id: "setById",
      elementId: "setById",
      event: "press",
      action: { type: "setMockState", key: "note", value: "ID 자동값" },
    };
    await p
      .getByLabel("UI Spec JSON", { exact: true })
      .fill(JSON.stringify(spec));
    await ui.getByRole("button", { name: "JSON 적용", exact: true }).click();
    await expect(p.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const designBefore = await p
        .getByLabel("UI Spec JSON", { exact: true })
        .inputValue(),
      before = await owner();
    await writeFile(
      join(directory, "design-before.json"),
      JSON.stringify(before, null, 2),
    );
    await ui.getByRole("button", { name: "Play", exact: true }).click();
    const player = p.getByRole("dialog", { name: "UI 프로토타입 Play" }),
      play = player.frameLocator(".pui-player-stage iframe");
    await exercise(
      "embedded Play",
      play.getByLabel("검토 메모", { exact: true }),
      play.getByRole("button", { name: "이름으로 가상값 설정", exact: true }),
      play.getByRole("button", { name: "ID로 가상값 설정", exact: true }),
      player.getByRole("button", { name: "시연 초기화", exact: true }),
    );
    await p.screenshot({ path: join(directory, "embedded-state-reset.png") });
    await player
      .getByRole("button", { name: "Play 종료", exact: true })
      .click();
    expect(
      await p.getByLabel("UI Spec JSON", { exact: true }).inputValue(),
    ).toBe(designBefore);
    expect((await owner()).objects).toEqual(before.objects);
    const html = join(directory, "prototype-state.html");
    await saveElectronDownload(
      electron!,
      ui.getByRole("button", { name: "재생 HTML 내보내기", exact: true }),
      html,
    );
    const portableRequests: string[] = [],
      newWindow = electron!.waitForEvent("window");
    const replayId = await electron!.evaluate(async ({ BrowserWindow }) => {
      const replay = new BrowserWindow({
        show: false,
        width: 1100,
        height: 900,
        webPreferences: {
          sandbox: true,
          nodeIntegration: false,
          contextIsolation: true,
        },
      });
      replay.webContents.setBackgroundThrottling(false);
      await replay.loadURL(
        "data:text/html,<title>Isolated portable replay preparation</title>",
      );
      return replay.webContents.id;
    });
    const replay = await newWindow;
    replay.on("pageerror", (error) => errors.push(error.message));
    replay.on("request", (request) => {
      if (/^https?:/.test(request.url())) portableRequests.push(request.url());
    });
    await electron!.evaluate(
      async ({ webContents }, { id, html }) => {
        await webContents.fromId(id)!.loadFile(html);
      },
      { id: replayId, html },
    );
    await exercise(
      "portable HTML",
      replay.getByLabel("검토 메모", { exact: true }),
      replay.getByRole("button", { name: "이름으로 가상값 설정", exact: true }),
      replay.getByRole("button", { name: "ID로 가상값 설정", exact: true }),
      replay.getByRole("button", { name: "처음으로", exact: true }),
    );
    expect(
      await replay.evaluate(
        () =>
          typeof (window as unknown as { workanythingPersonal?: unknown })
            .workanythingPersonal,
      ),
    ).toBe("undefined");
    expect(portableRequests).toEqual([]);
    await replay.screenshot({
      path: join(directory, "portable-state-reset.png"),
    });
    await replay.close();
    expect((await owner()).objects).toEqual(before.objects);
    await electron!.close();
    electron = undefined;
    const reopened = await start();
    await reopened
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    await reopened
      .locator('.canvas-object[aria-label="작업 상세"] .pui-canvas-hit-area')
      .click({ position: { x: 50, y: 50 } });
    await reopened
      .locator(".pui-panel summary")
      .filter({ hasText: "UI Spec JSON 편집" })
      .click();
    expect(
      JSON.parse(
        await reopened.getByLabel("UI Spec JSON", { exact: true }).inputValue(),
      ),
    ).toEqual(JSON.parse(designBefore));
    await reopened
      .locator(".pui-panel")
      .getByRole("button", { name: "Play", exact: true })
      .click();
    const again = reopened.getByRole("dialog", { name: "UI 프로토타입 Play" }),
      againFrame = again.frameLocator(".pui-player-stage iframe");
    await exercise(
      "reopened Play",
      againFrame.getByLabel("검토 메모", { exact: true }),
      againFrame.getByRole("button", {
        name: "이름으로 가상값 설정",
        exact: true,
      }),
      againFrame.getByRole("button", { name: "ID로 가상값 설정", exact: true }),
      again.getByRole("button", { name: "시연 초기화", exact: true }),
    );
    await again.getByRole("button", { name: "Play 종료", exact: true }).click();
    const after = await owner();
    expect(after.objects).toEqual(before.objects);
    const windows = await electron!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({
        visible: window.isVisible(),
        backgroundThrottling: window.webContents.getBackgroundThrottling(),
      })),
    );
    expect(
      windows.every(
        (window) => !window.visible && !window.backgroundThrottling,
      ),
    ).toBe(true);
    expect(await progressiveSourceHashes(root)).toEqual(sourceHashes);
    await writeFile(
      join(directory, "design-after.json"),
      JSON.stringify(after, null, 2),
    );
    await writeFile(
      join(directory, "interaction-matrix.json"),
      JSON.stringify(matrix, null, 2),
    );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          passed: true,
          actualElectron: true,
          windowHiddenToPreserveUserFocus: true,
          profile,
          vitePort: 5191,
          modelCalled: false,
          manualJsonSpec: true,
          nameAndIdActionOverride: true,
          repeatedSameValueOverride: true,
          resetOriginalValue: true,
          designUnchanged: true,
          reopened: true,
          portableHtml: true,
          portableNoDesktopBridge: true,
          portableNetworkRequests: portableRequests,
          sourceUnchangedDuringRun: true,
          windows,
          pageErrors: errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } catch (error) {
    if (page && !page.isClosed()) {
      await page
        .screenshot({ path: join(directory, "failure.png") })
        .catch(() => {});
      await writeFile(
        join(directory, "failure.html"),
        await page.content(),
      ).catch(() => {});
    }
    throw error;
  } finally {
    await electron?.close().catch(() => {});
    await vite.close();
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});

test("실제 Electron: 점진 수신·모드 경계·화면 연결·모달·저장 재실행", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 전용 실행은 WA_ELECTRON_E2E=1로 선택합니다.",
  );
  test.setTimeout(180000);
  const root = resolve(import.meta.dirname, "../../..");
  const directory = join(TEST_RUN_DIR, "electron");
  await mkdir(directory, { recursive: true });
  const sourceHashes = await progressiveSourceHashes(root);
  await writeFile(
    join(directory, "source-hashes.json"),
    JSON.stringify(sourceHashes, null, 2),
  );
  const hidden = process.env.WA_ELECTRON_E2E_HIDDEN === "1";
  const hiddenArgs = hidden ? await hiddenWindowArguments(directory) : [];
  const profile = join(directory, "profile"),
    logs: string[] = [],
    errors: string[] = [];
  const vite: ViteDevServer = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 5192,
      strictPort: true,
      watch: null,
      hmr: false,
    },
  });
  let electron: ElectronApplication | undefined, page: Page | undefined;
  let savedCanvasTitle: string | undefined;
  const closeOwnedElectron = async () => {
    if (!electron) return;
    if (hidden)
      await electron
        .evaluate(({ dialog }) => {
          // This disposable test process owns the hidden window. Answer only
          // its teardown prompt so a failed UI assertion cannot stall cleanup.
          // This bypass is not evidence for the product's quit/save lifecycle.
          dialog.showMessageBox = async () => ({
            response: 1,
            checkboxChecked: false,
          });
        })
        .catch(() => {});
    await electron.close();
    electron = undefined;
  };
  const start = async () => {
    const env: Record<string, string> = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: "http://127.0.0.1:5192",
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: [...hiddenArgs, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    electron.process().stdout?.on("data", (b) => logs.push(b.toString()));
    electron.process().stderr?.on("data", (b) => logs.push(b.toString()));
    page = await electron.firstWindow();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (
        message.text().startsWith("PUI_LIFECYCLE") ||
        message.text().startsWith("PUI_SELECTION") ||
        message.text().startsWith("PUI_POINTER")
      )
        logs.push(message.text() + "\n");
    });
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    const recent = page.locator(".personal-recent-grid");
    if (savedCanvasTitle)
      await recent
        .getByRole("button", { name: savedCanvasTitle, exact: true })
        .click();
    else await recent.getByRole("button").first().click();
    await expect(
      page.getByRole("button", { name: "오브젝트 더 보기", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    savedCanvasTitle = (
      await page.locator(".canvas-title:visible").innerText()
    ).trim();
    return page;
  };
  try {
    await vite.listen();
    const p = await start();
    await p.evaluate(() => {
      document.addEventListener(
        "pointerdown",
        (event) => {
          const target = event.target as HTMLElement;
          console.info(
            "PUI_POINTER_PARENT",
            JSON.stringify({
              x: event.clientX,
              y: event.clientY,
              className: target.className,
              object: target
                .closest(".canvas-object")
                ?.getAttribute("data-object-id"),
            }),
          );
        },
        true,
      );
    });
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.getByRole("button", { name: "오브젝트 더 보기" }).click();
    await p.getByRole("button", { name: "UI 화면", exact: true }).click();
    const object = p.getByTestId("object-ui-screen").first(),
      frame = object.frameLocator("iframe");
    await expect(
      frame.getByRole("heading", { name: "새 UI 화면" }),
    ).toBeVisible();
    await p
      .getByTestId("canvas-surface")
      .click({ position: { x: 20, y: 190 } });
    await expect(object).not.toHaveClass(/selected/);
    await object
      .locator(".pui-canvas-hit-area")
      .click({ position: { x: 50, y: 50 } });
    await expect(object).toHaveClass(/selected/);
    const placement = await object.getAttribute("style"),
      beforePan = await object.boundingBox();
    await p.keyboard.down("Space");
    await p.mouse.move(beforePan!.x + 50, beforePan!.y + 50);
    await p.mouse.down();
    await p.mouse.move(beforePan!.x + 90, beforePan!.y + 70, { steps: 4 });
    await p.mouse.up();
    await p.keyboard.up("Space");
    expect(await object.getAttribute("style")).toBe(placement);
    await expect
      .poll(async () =>
        Math.abs((await object.boundingBox())!.x - beforePan!.x),
      )
      .toBeGreaterThan(20);
    const ui = p.locator(".pui-panel");
    await expect(ui).toBeVisible();
    await ui.getByRole("button", { name: "편집", exact: true }).click();
    await frame.getByRole("heading", { name: "새 UI 화면" }).click();
    await expect(p.getByLabel("UI 요소 선택")).toHaveValue("title");
    await ui.getByText("고급 요소 JSON", { exact: true }).click();
    await p
      .getByLabel("선택 UI 요소 속성")
      .fill(JSON.stringify({ text: "직접 수정한 화면", level: 1 }));
    await ui.getByRole("button", { name: "요소 속성 적용" }).click();
    await expect(
      frame.getByRole("heading", { name: "직접 수정한 화면" }),
    ).toBeVisible();
    await ui.locator("summary").filter({ hasText: "점진 생성" }).click();
    await p.evaluate(() => {
      const events: unknown[] = [];
      (window as unknown as { __uiEvents: unknown[] }).__uiEvents = events;
      window.addEventListener("workanything:ui-rendered", (event) =>
        events.push((event as CustomEvent).detail),
      );
    });
    await ui.getByRole("button", { name: "고정 스트림 예제" }).click();
    await expect(
      frame.getByRole("heading", { name: "함께 만드는 다음 화면" }),
    ).toBeVisible();
    await expect(
      ui.getByRole("button", { name: "중단·수동 인수" }),
    ).toBeVisible();
    await expect(ui.getByText(/ready · 5요소/)).toBeVisible();
    const timings = await p.evaluate(
      () => (window as unknown as { __uiEvents: unknown[] }).__uiEvents,
    );
    await writeFile(
      join(directory, "fixture-display-events.json"),
      JSON.stringify(timings, null, 2),
    );
    expect(
      new Set((timings as { elements: number }[]).map((e) => e.elements)).size,
    ).toBeGreaterThanOrEqual(3);
    await p.screenshot({ path: join(directory, "progressive-ready.png") });
    const beforeOriginal = await p.evaluate(
      () => (window as unknown as { __uiEvents: unknown[] }).__uiEvents.length,
    );
    await ui
      .getByRole("button", { name: "원본 화면 보기", exact: true })
      .click();
    await expect(
      frame.getByRole("heading", { name: "직접 수정한 화면", exact: true }),
    ).toBeVisible();
    expect(
      await p.evaluate(
        () =>
          (window as unknown as { __uiEvents: unknown[] }).__uiEvents.length,
      ),
    ).toBe(beforeOriginal);
    await ui
      .getByRole("button", { name: "보존 초안 다시 보기", exact: true })
      .click();
    await expect(
      frame.getByRole("heading", {
        name: "함께 만드는 다음 화면",
        exact: true,
      }),
    ).toBeVisible();
    await ui.getByRole("button", { name: "검토한 초안 적용" }).click();
    await expect(
      ui.getByText("초안을 한 번의 변경으로 적용했습니다.", { exact: false }),
    ).toBeVisible();
    await p.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(
      frame.getByRole("heading", { name: "직접 수정한 화면" }),
    ).toBeVisible();
    await p.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(
      frame.getByRole("heading", { name: "함께 만드는 다음 화면" }),
    ).toBeVisible();
    let realModel = false;
    if (process.env.WA_UI_MODEL_PROFILE) {
      const modelProfile = JSON.parse(
        await readFile(process.env.WA_UI_MODEL_PROFILE, "utf8"),
      );
      const configuration = JSON.parse(
        await readFile(join(profile, "desktop.json"), "utf8"),
      );
      const authority = `http://127.0.0.1:${configuration.localPort}`;
      await writeFile(
        join(profile, "agents.json"),
        JSON.stringify({
          adapters: {
            [JSON.stringify([authority, "agent", modelProfile.id])]:
              modelProfile,
          },
        }),
        { mode: 0o600 },
      );
      await p.evaluate(() => {
        const chunks: unknown[] = [];
        (window as unknown as { __modelChunks: unknown[] }).__modelChunks =
          chunks;
        (
          window as unknown as {
            workanythingPersonal: {
              onProgressiveChunk: (
                callback: (chunk: unknown) => void,
              ) => () => void;
            };
          }
        ).workanythingPersonal.onProgressiveChunk((chunk) =>
          chunks.push(chunk),
        );
      });
      await ui.getByRole("button", { name: "모델 목록 새로고침" }).click();
      await p.getByLabel("UI 생성 모델").selectOption(modelProfile.id);
      await p
        .getByLabel("UI 생성 요청")
        .fill(
          "프로젝트를 시작하는 한국어 안내 화면. 제목, 설명, 시작 버튼의 문구를 작성하세요.",
        );
      await ui.getByRole("button", { name: "선택한 모델로 생성" }).click();
      await expect(ui.getByText(/ready · 4요소/)).toBeVisible({
        timeout: 30000,
      });
      await saveElectronDownload(
        electron!,
        ui.getByRole("button", { name: "초안·수신 기록 저장" }),
        join(directory, "actual-model-draft.json"),
      );
      await writeFile(
        join(directory, "actual-model-chunks.json"),
        JSON.stringify(
          await p.evaluate(
            () =>
              (window as unknown as { __modelChunks: unknown[] }).__modelChunks,
          ),
          null,
          2,
        ),
      );
      await writeFile(
        join(directory, "actual-model-displays.json"),
        JSON.stringify(
          await p.evaluate(
            () => (window as unknown as { __uiEvents: unknown[] }).__uiEvents,
          ),
          null,
          2,
        ),
      );
      await p.screenshot({ path: join(directory, "actual-model-ready.png") });
      await ui.getByRole("button", { name: "검토한 초안 적용" }).click();
      await expect(ui.locator(".pui-draft")).toHaveCount(0);
      realModel = true;
    }
    await ui
      .locator("summary")
      .filter({ hasText: "UI Spec JSON 편집" })
      .click();
    const takeoverSpec = JSON.parse(
      await p.getByLabel("UI Spec JSON", { exact: true }).inputValue(),
    );
    takeoverSpec.ui.elements.title.props.text = "중단 후 직접 인수한 화면";
    await ui.getByRole("button", { name: "고정 스트림 예제" }).click();
    await expect(
      frame.getByRole("heading", { name: "함께 만드는 다음 화면" }),
    ).toBeVisible();
    await ui.getByRole("button", { name: "중단·수동 인수" }).click();
    await expect(ui.getByText(/canceled ·/)).toBeVisible();
    await p
      .getByLabel("UI Spec JSON", { exact: true })
      .fill(JSON.stringify(takeoverSpec));
    await ui.getByRole("button", { name: "JSON 적용", exact: true }).click();
    await expect(
      frame.getByRole("heading", { name: "중단 후 직접 인수한 화면" }),
    ).toBeVisible();
    await ui.getByRole("button", { name: "검토한 초안 적용" }).click();
    await expect(ui.locator(".pui-draft")).toHaveCount(0);
    await ui.getByRole("button", { name: "3화면·모달 예제 추가" }).click();
    await p.getByRole("button", { name: "모두 보기", exact: true }).click();
    const listObject = p.locator('.canvas-object[aria-label="오늘의 작업"]');
    await listObject
      .locator(".pui-canvas-hit-area")
      .click({ position: { x: 50, y: 50 } });
    await ui.getByRole("button", { name: "연결", exact: true }).click();
    const connectionFrame = listObject.locator("iframe"),
      connectionButton = listObject
        .frameLocator("iframe")
        .getByRole("button", { name: "작업 상세 보기" });
    await connectionButton.evaluate(() => {
      document.addEventListener(
        "pointerdown",
        (event) => {
          console.info(
            "PUI_POINTER_CHILD",
            JSON.stringify({
              x: event.clientX,
              y: event.clientY,
              id: (event.target as HTMLElement)
                .closest("[data-pui-element]")
                ?.getAttribute("data-pui-element"),
            }),
          );
        },
        true,
      );
    });
    const frameBox = await connectionFrame.boundingBox();
    const frameSize = await connectionFrame.evaluate((el) => ({
      width: el.clientWidth,
      height: el.clientHeight,
    }));
    const childBox = await connectionButton.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    });
    const point = {
      x:
        frameBox!.x +
        ((childBox.x + childBox.width / 2) * frameBox!.width) / frameSize.width,
      y:
        frameBox!.y +
        ((childBox.y + childBox.height / 2) * frameBox!.height) /
          frameSize.height,
    };
    await writeFile(
      join(directory, "scaled-iframe-coordinates.json"),
      JSON.stringify(
        {
          frameBox,
          frameSize,
          childBox,
          playwrightBox: await connectionButton.boundingBox(),
          physicalPoint: point,
        },
        null,
        2,
      ),
    );
    await p.mouse.click(point.x, point.y);
    await expect(listObject).toHaveClass(/selected/);
    await p.getByLabel("UI 연결 동작").selectOption("navigate");
    await p
      .getByLabel("UI 연결 목적 화면")
      .selectOption({ label: "작업 상세" });
    await ui.getByRole("button", { name: "연결 저장", exact: true }).click();
    await ui
      .locator("summary")
      .filter({ hasText: "UI Spec JSON 편집" })
      .click();
    const designBefore = await p
      .getByLabel("UI Spec JSON", { exact: true })
      .inputValue();
    await saveElectronDownload(
      electron!,
      ui.getByRole("button", { name: "재생 HTML 내보내기" }),
      join(directory, "prototype.html"),
    );
    await ui.getByRole("button", { name: "Play", exact: true }).click();
    const player = p.getByRole("dialog", { name: "UI 프로토타입 Play" }),
      play = player.frameLocator(".pui-player-stage iframe");
    await play.getByRole("button", { name: "작업 상세 보기" }).click();
    await play.getByLabel("검토 메모").fill("실제 Electron 한글 입력");
    await expect(play.getByLabel("검토 메모")).toHaveValue(
      "실제 Electron 한글 입력",
    );
    await play.getByLabel("검토 메모").press("Tab");
    await play.getByRole("button", { name: "완료 처리" }).press("Enter");
    const overlay = p.getByRole("dialog", { name: "확인 모달", exact: true });
    await expect(overlay).toBeVisible();
    await overlay
      .frameLocator("iframe")
      .getByRole("button", { name: "취소", exact: true })
      .click();
    await expect(overlay).toHaveCount(0);
    await expect(play.getByLabel("검토 메모")).toHaveValue(
      "실제 Electron 한글 입력",
    );
    await play.getByRole("button", { name: "완료 처리" }).click();
    await overlay
      .frameLocator("iframe")
      .getByRole("button", { name: "완료 확인" })
      .click();
    await expect(
      play.getByRole("heading", { name: "작업을 완료했어요" }),
    ).toBeVisible();
    await play.getByRole("button", { name: "뒤로 가기", exact: true }).click();
    await expect(play.getByLabel("검토 메모")).toHaveValue(
      "실제 Electron 한글 입력",
    );
    await player
      .getByRole("button", { name: "시연 초기화", exact: true })
      .click();
    await expect(
      play.getByRole("heading", { name: "오늘의 작업" }),
    ).toBeVisible();
    await p.screenshot({ path: join(directory, "prototype-play.png") });
    await player.getByRole("button", { name: "Play 종료" }).click();
    expect(
      await p.getByLabel("UI Spec JSON", { exact: true }).inputValue(),
    ).toBe(designBefore);
    await expect(p.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await closeOwnedElectron();
    const reopened = await start();
    await reopened
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    await expect(reopened.getByTestId("object-ui-screen")).toHaveCount(5);
    await reopened
      .locator('.canvas-object[aria-label="오늘의 작업"] .pui-canvas-hit-area')
      .click({ position: { x: 50, y: 50 } });
    await reopened
      .locator(".pui-panel")
      .getByRole("button", { name: "Play", exact: true })
      .click();
    await reopened
      .getByRole("dialog", { name: "UI 프로토타입 Play" })
      .frameLocator(".pui-player-stage iframe")
      .getByRole("button", { name: "작업 상세 보기" })
      .click();
    await expect(
      reopened
        .getByRole("dialog", { name: "UI 프로토타입 Play" })
        .frameLocator(".pui-player-stage iframe")
        .getByLabel("검토 메모"),
    ).toHaveValue("");
    await reopened.screenshot({ path: join(directory, "reopened.png") });
    await reopened
      .getByRole("button", { name: "Play 종료", exact: true })
      .click();
    const reopenedUi = reopened.locator(".pui-panel"),
      dataEditor = reopened.locator(".data-editor");
    await dataEditor.locator("summary").click();
    const originalData = JSON.parse(
      await dataEditor
        .getByLabel("오브젝트 JSON 데이터", { exact: true })
        .inputValue(),
    );
    originalData.progressiveUi.catalog.version = "0.0.0-legacy";
    await dataEditor
      .getByLabel("오브젝트 JSON 데이터", { exact: true })
      .fill(JSON.stringify(originalData));
    await dataEditor.getByRole("button", { name: "적용", exact: true }).click();
    await reopenedUi
      .getByRole("button", { name: "현재 카탈로그로 검토", exact: true })
      .click();
    const migration = reopenedUi.getByRole("region", {
      name: "카탈로그 변경 검토",
    });
    await expect(migration).toContainText("0.0.0-legacy → 1.1.0");
    await expect(
      migration
        .frameLocator("iframe")
        .getByRole("heading", { name: "오늘의 작업", exact: true }),
    ).toBeVisible();
    await saveElectronDownload(
      electron!,
      migration.getByRole("button", { name: "적용 전 원문 저장", exact: true }),
      join(directory, "catalog-before.json"),
    );
    await migration
      .getByRole("button", { name: "검토한 카탈로그 적용", exact: true })
      .click();
    await expect(
      reopenedUi.getByText("검토한 카탈로그 버전을 적용했습니다.", {
        exact: false,
      }),
    ).toBeVisible();
    await saveElectronDownload(
      electron!,
      reopenedUi.getByRole("button", {
        name: "보존한 카탈로그 원문 저장",
        exact: true,
      }),
      join(directory, "catalog-preserved-original.json"),
    );
    expect(
      JSON.parse(
        await readFile(
          join(directory, "catalog-preserved-original.json"),
          "utf8",
        ),
      ),
    ).toEqual(originalData);
    await reopened
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(
      reopenedUi.getByRole("button", {
        name: "현재 카탈로그로 검토",
        exact: true,
      }),
    ).toBeVisible();
    await reopened
      .getByRole("button", { name: "다시 실행", exact: true })
      .click();
    await expect(
      reopenedUi.getByRole("button", {
        name: "현재 카탈로그로 검토",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect
      .poll(
        async () =>
          JSON.parse(
            await dataEditor
              .getByLabel("오브젝트 JSON 데이터", { exact: true })
              .inputValue(),
          ).progressiveUi.catalog.version,
      )
      .toBe("1.1.0");
    const migratedData = JSON.parse(
      await dataEditor
        .getByLabel("오브젝트 JSON 데이터", { exact: true })
        .inputValue(),
    );
    expect(migratedData.progressiveUi.ui).toEqual(
      originalData.progressiveUi.ui,
    );
    expect(migratedData.progressiveUi.interactions).toEqual(
      originalData.progressiveUi.interactions,
    );
    await reopened.screenshot({
      path: join(directory, "catalog-migrated.png"),
    });
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          passed: true,
          platform: process.platform,
          arch: process.arch,
          actualElectron: true,
          fixture: true,
          windowHiddenToPreserveUserFocus: hidden,
          sourceUnchangedDuringRun:
            JSON.stringify(await progressiveSourceHashes(root)) ===
            JSON.stringify(sourceHashes),
          realModel,
          modelStructureConstrained: realModel,
          designUnchanged: true,
          reopenObjectCount: 5,
          portableHtml: true,
          nativeDownloadItem: true,
          catalogMigrationUndoRedoAndOriginal: true,
          pageErrors: errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } catch (error) {
    if (page && !page.isClosed()) {
      await page
        .screenshot({ path: join(directory, "failure.png") })
        .catch(() => {});
      await writeFile(
        join(directory, "failure.html"),
        await page.content(),
      ).catch(() => {});
    }
    throw error;
  } finally {
    await closeOwnedElectron().catch(() => {});
    await vite.close();
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});
