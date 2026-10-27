import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";
import type { CanvasObject } from "../src/document";
import type { UiDraft } from "../src/progressiveSession";
import type { UiScreen } from "../src/progressiveUi";

const repository = resolve(import.meta.dirname, "../../..");
const sources = [
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/progressiveUi.ts",
  "apps/web/src/progressive-panel.css",
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/uiStyleEditing.ts",
  "apps/web/src/ui-style-controls.css",
  "apps/web/src/style.css",
  "apps/desktop/main.cjs",
  "apps/desktop/personal-preload.cjs",
  "apps/web/tests/design-prototyping-electron.e2e.ts",
];
async function sourceHashes() {
  return Object.fromEntries(
    await Promise.all(
      sources.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(join(repository, path)))
          .digest("hex"),
      ]),
    ),
  );
}
type OwnerDocument = {
  revision: string;
  objects: CanvasObject[];
};

test("실제 Electron DP B: 일반 편집·좁은 창·초안 수명·개인 저장 재실행", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 명시 실행 전용",
  );
  test.setTimeout(180000);
  const directory = join(TEST_RUN_DIR, "design-prototyping-electron"),
    profile = join(directory, "profile"),
    hidden = process.env.WA_ELECTRON_E2E_HIDDEN === "1";
  await mkdir(directory, { recursive: true });
  const initialHashes = await sourceHashes();
  await writeFile(
    join(directory, "source-hashes.json"),
    JSON.stringify(initialHashes, null, 2),
  );
  const hook = join(directory, "hide-own-window.cjs");
  if (hidden)
    await writeFile(
      hook,
      'const {BrowserWindow,app}=require("electron"); BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)}; app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n',
    );
  const vite = await createServer({
    root: join(repository, "apps/web"),
    configFile: join(repository, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 5193,
      strictPort: true,
      watch: null,
      hmr: false,
    },
  });
  const logs: string[] = [],
    errors: string[] = [];
  let electron: ElectronApplication | undefined,
    page: Page | undefined,
    savedCanvasTitle: string | undefined,
    canvasId = "";
  const call = <T>(action: string, payload: unknown = {}): Promise<T> =>
    page!.evaluate(
      async ({ action, payload }) =>
        (
          window as unknown as {
            workanythingPersonal: {
              call(action: string, payload: unknown): Promise<unknown>;
            };
          }
        ).workanythingPersonal.call(action, payload),
      { action, payload },
    ) as Promise<T>;
  const document = () => call<OwnerDocument>("readDocument", { id: canvasId });
  const panel = () => page!.locator(".pui-panel:visible");
  const object = () => page!.getByTestId("object-ui-screen").first();
  const frame = () => object().frameLocator("iframe");
  const saved = () => page!.locator(".save-status:visible");
  const screenshot = (name: string) =>
    page!.screenshot({ path: join(directory, `${name}.png`) });
  const command = async (name: string) => {
    await page!.getByRole("button", { name: "명령 검색", exact: true }).click();
    const dialog = page!.getByRole("dialog", {
      name: "명령 검색",
      exact: true,
    });
    await dialog.getByLabel("명령 검색어", { exact: true }).fill(name);
    await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).click();
    await expect(dialog).not.toBeVisible();
  };
  const commit = async (name: string, value: string) => {
    const input = page!.getByLabel(name, { exact: true });
    await input.fill(value);
    await input.press("Tab");
  };
  const close = async () => {
    if (!electron) return;
    if (hidden)
      await electron
        .evaluate(({ dialog }) => {
          // Cleanup for this disposable hidden profile only. This test does
          // not count a confirmation bypass as a product quit/save check.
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
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: "http://127.0.0.1:5193",
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: [...(hidden ? ["-r", hook] : []), join(repository, "apps/desktop")],
      cwd: repository,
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
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    if (savedCanvasTitle)
      await page
        .locator(".personal-recent-grid")
        .getByRole("button", { name: savedCanvasTitle, exact: true })
        .click();
    else
      await page
        .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
        .click();
    await expect(saved()).toContainText("이 기기에 저장됨");
    savedCanvasTitle = (
      await page.locator(".canvas-title:visible").innerText()
    ).trim();
    canvasId = await call<string>("getPersonalLastCanvas");
  };
  try {
    await vite.listen();
    await start();
    await page!
      .getByRole("button", { name: "시안 만들기", exact: true })
      .click();
    await expect(page!.getByTestId("object-ui-screen")).toHaveCount(1);
    await expect(
      frame().getByRole("heading", { name: "새 UI 화면", exact: true }),
    ).toBeVisible();
    await expect(saved()).toContainText("이 기기에 저장됨");
    const created = await document(),
      sourceObject = created.objects.find(
        (value) => value.kind === "ui-screen",
      )!,
      originalPrimary = await frame()
        .getByRole("button", { name: "시작하기", exact: true })
        .evaluate((button) => getComputedStyle(button).backgroundColor);
    await screenshot("01-manual-start");
    await command("선택 화면 수정");
    await panel()
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("title");
    await commit("제목 문구", "문화센터 예약");
    await expect(
      frame().getByRole("heading", { name: "문화센터 예약", exact: true }),
    ).toBeVisible();
    await command("시안 스타일");
    await commit("화면 주요 색", "#236346");
    const actionButton = frame().getByRole("button", {
      name: "시작하기",
      exact: true,
    });
    await expect(actionButton).toHaveCSS("background-color", "rgb(35, 99, 70)");
    await page!.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(actionButton).toHaveCSS("background-color", originalPrimary);
    await page!.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(actionButton).toHaveCSS("background-color", "rgb(35, 99, 70)");
    await commit("기준 화면 너비", "390");
    await expect(saved()).toContainText("이 기기에 저장됨");
    await screenshot("02-edited-and-saved");
    const edited = await document(),
      editedObject = edited.objects.find(
        (value) => value.id === sourceObject.id,
      )!;
    expect(edited.objects.map((value) => value.id)).toEqual(
      created.objects.map((value) => value.id),
    );
    expect(editedObject.kind).toBe(sourceObject.kind);
    expect(editedObject.title).toBe(sourceObject.title);
    const beforeUi = sourceObject.data.progressiveUi as unknown as UiScreen,
      afterUi = editedObject.data.progressiveUi as unknown as UiScreen;
    expect(afterUi.screenId).toBe(beforeUi.screenId);
    expect(afterUi.interactions).toEqual(beforeUi.interactions);
    expect(afterUi.ui.elements.layout.children).toEqual(
      beforeUi.ui.elements.layout.children,
    );
    expect(afterUi.ui.elements.title.props.text).toBe("문화센터 예약");
    expect(afterUi.design?.colors?.primary).toBe("#236346");
    await writeFile(
      join(directory, "canonical-before-fixture.json"),
      JSON.stringify(edited, null, 2),
    );

    await command("선택 화면 수정");
    await panel()
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("title");
    await command("시안 대안");
    const request = "문화센터 예약 — 패널을 접어도 유지할 개인 요청";
    await page!.getByLabel("UI 생성 요청", { exact: true }).fill(request);
    await page!.evaluate(() => {
      const observations = window as unknown as {
        __dpElectronRuns: { objectId: string; runId: string }[];
      };
      observations.__dpElectronRuns = [];
      window.addEventListener("workanything:ui-rendered", (event) =>
        observations.__dpElectronRuns.push((event as CustomEvent).detail),
      );
    });
    await page!
      .getByRole("button", { name: "고정 스트림 예제", exact: true })
      .click();
    await expect(panel().locator(".pui-draft")).toContainText("streaming ·");
    await expect
      .poll(() =>
        page!.evaluate(
          (id) =>
            (
              window as unknown as {
                __dpElectronRuns: { objectId: string; runId: string }[];
              }
            ).__dpElectronRuns.find((event) => event.objectId === id)?.runId,
          sourceObject.id,
        ),
      )
      .toBeTruthy();
    const runId = await page!.evaluate(
      (id) =>
        (
          window as unknown as {
            __dpElectronRuns: { objectId: string; runId: string }[];
          }
        ).__dpElectronRuns.find((event) => event.objectId === id)!.runId,
      sourceObject.id,
    );
    await expect(panel().locator(".pui-draft")).toContainText("streaming ·");
    await page!
      .getByRole("button", { name: "속성 패널 열기/닫기", exact: true })
      .click();
    await expect(panel()).not.toBeVisible();
    await command("시안 대안");
    await expect(page!.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
      request,
    );
    await expect(panel().locator(".pui-draft")).toContainText("ready ·");
    const auth = await call<{ user: { id: string } }>("personalAuth"),
      key = `pui.personal.${encodeURIComponent(auth.user.id)}.${sourceObject.id}.${canvasId}`;
    await expect
      .poll(
        async () =>
          (await call<UiDraft>("getPersonalTransfer", { key }))?.status,
      )
      .toBe("ready");
    const draft = await call<UiDraft>("getPersonalTransfer", { key });
    expect(draft.runId).toBe(runId);
    expect(draft.source).toBe("fixture");
    expect((await document()).objects).toEqual(edited.objects);
    await writeFile(
      join(directory, "private-draft.json"),
      JSON.stringify(draft, null, 2),
    );
    await screenshot("03-draft-after-panel-reopen");
    await page!
      .getByRole("button", { name: "원본 화면 보기", exact: true })
      .click();

    await page!.setViewportSize({ width: 390, height: 844 });
    await command("시안 스타일");
    await expect(page!.getByLabel("화면 주요 색", { exact: true })).toHaveValue(
      "#236346",
    );
    await expect(
      page!.getByRole("button", { name: "명령 검색", exact: true }),
    ).toBeVisible();
    const headerCommand = await page!
      .getByRole("button", { name: "명령 검색", exact: true })
      .boundingBox();
    expect(headerCommand!.x).toBeGreaterThanOrEqual(0);
    expect(headerCommand!.x + headerCommand!.width).toBeLessThanOrEqual(390);
    await screenshot("04-compact-style-header-command");
    await page!
      .getByRole("button", { name: "속성 패널 닫기", exact: true })
      .click();
    await expect(
      frame().getByRole("heading", { name: "문화센터 예약", exact: true }),
    ).toBeVisible();
    await expect(actionButton).toHaveCSS("background-color", "rgb(35, 99, 70)");
    await screenshot("05-compact-canvas");
    await command("선택 화면 수정");
    await expect(
      panel().getByLabel("UI 요소 선택", { exact: true }),
    ).toHaveValue("title");
    await command("시안 대안");
    await expect(page!.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
      request,
    );
    expect((await call<UiDraft>("getPersonalTransfer", { key })).runId).toBe(
      runId,
    );
    expect((await document()).objects).toEqual(edited.objects);
    await expect(saved()).toContainText("이 기기에 저장됨");
    await close();

    await start();
    expect((await document()).objects).toEqual(edited.objects);
    await object()
      .locator(".pui-canvas-hit-area")
      .click({ position: { x: 30, y: 30 } });
    await command("시안 대안");
    await expect(panel().locator(".pui-draft")).toContainText("ready ·");
    expect((await call<UiDraft>("getPersonalTransfer", { key })).runId).toBe(
      runId,
    );
    await page!
      .getByRole("button", { name: "원본 화면 보기", exact: true })
      .click();
    await expect(
      frame().getByRole("heading", { name: "문화센터 예약", exact: true }),
    ).toBeVisible();
    await expect(
      frame().getByRole("button", { name: "시작하기", exact: true }),
    ).toHaveCSS("background-color", "rgb(35, 99, 70)");
    await command("시안 스타일");
    await expect(page!.getByLabel("화면 주요 색", { exact: true })).toHaveValue(
      "#236346",
    );
    await expect(
      page!.getByLabel("기준 화면 너비", { exact: true }),
    ).toHaveValue("390");
    await screenshot("06-reopened-original-and-style");
    const finalHashes = await sourceHashes();
    expect(finalHashes).toEqual(initialHashes);
    expect(errors).toEqual([]);
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          passed: true,
          actualElectron: true,
          fixture: true,
          realModel: false,
          hidden,
          teardownConfirmationBypassIsNotLifecycleEvidence: hidden,
          profile,
          canvasId,
          savedCanvasTitle,
          objectId: sourceObject.id,
          runId,
          canonicalPreservedAcrossPrivateDraftAndRestart: true,
          sameDraftRunPreserved: true,
          viewports: ["1440x900", "390x844"],
          sourceUnchangedDuringRun: true,
          initialHashes,
          finalHashes,
          gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
            cwd: repository,
            encoding: "utf8",
          }).trim(),
          versions: await electron!.evaluate(() => process.versions),
          pageErrors: errors,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    if (page && !page.isClosed()) {
      await screenshot("failure").catch(() => {});
      await writeFile(
        join(directory, "failure.html"),
        await page.content(),
      ).catch(() => {});
    }
    throw error;
  } finally {
    await close().catch(() => {});
    await vite.close();
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});
