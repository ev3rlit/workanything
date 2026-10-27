import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { artifactPath } from "./artifacts";
import type { UiDraft } from "../src/progressiveSession";

const saved = (page: Page) => page.locator(".save-status:visible");
const panel = (page: Page) => page.locator(".pui-panel:visible");
const screens = (page: Page) => page.getByTestId("object-ui-screen");
const screenFrame = (page: Page, index = 0) =>
  screens(page).nth(index).frameLocator("iframe");
const sourceFiles = [
  "apps/web/src/App.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/uiStyleEditing.ts",
  "apps/web/src/ui-style-controls.css",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/progressive-panel.css",
  "apps/web/src/style.css",
  "apps/web/tests/design-prototyping.e2e.ts",
];
const repository = resolve(import.meta.dirname, "../../..");
let initialSource: Record<string, string>;
async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(resolve(repository, path)))
          .digest("hex"),
      ]),
    ),
  );
}

test.beforeAll(async () => {
  initialSource = await hashes();
});
test.afterAll(async ({ browser, baseURL }) => {
  const finalSource = await hashes();
  await writeFile(
    artifactPath(`design-prototyping-browser-source-${process.pid}.json`),
    JSON.stringify(
      {
        recordedAt: new Date().toISOString(),
        gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: repository,
          encoding: "utf8",
        }).trim(),
        initialSource,
        finalSource,
        sourceUnchangedDuringRun:
          JSON.stringify(initialSource) === JSON.stringify(finalSource),
        origin: baseURL,
        browser: browser.version(),
        platform: process.platform,
        architecture: process.arch,
        storage: "Fresh Playwright contexts, personal IndexedDB, no account",
        modelCalled: false,
        inputScope:
          "Real browser DOM/keyboard through product UI; synthetic composition events are not OS IME verification",
        viewports: ["1440x900", "1024x768", "390x844"],
      },
      null,
      2,
    ) + "\n",
    { encoding: "utf8", flag: "wx" },
  );
  expect(finalSource).toEqual(initialSource);
});

async function blankCanvas(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(screens(page)).toHaveCount(0);
}
async function command(page: Page, label: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(label);
  await dialog.getByRole("option", { name: new RegExp(`^${label}`) }).click();
  await expect(dialog).not.toBeVisible();
}
async function commit(input: Locator, value: string) {
  await input.fill(value);
  await input.press("Tab");
}
async function selectedScreen(page: Page, index = 0) {
  const object = screens(page).nth(index);
  if (!(await object.getAttribute("class"))?.split(" ").includes("selected"))
    await object.locator(".pui-canvas-hit-area").click({
      position: { x: 20, y: 20 },
    });
  await expect(object).toHaveClass(/selected/);
}
async function exportedDraft(page: Page, filename: string): Promise<UiDraft> {
  const downloaded = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "초안·수신 기록 저장", exact: true })
    .click();
  const download = await downloaded,
    path = artifactPath(filename);
  await download.saveAs(path);
  return JSON.parse(await readFile(path, "utf8")) as UiDraft;
}

test("DP B: AI 없는 시안 시작·일반 문구/색·undo/redo·개인 저장 재열기", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [],
    remoteWrites: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/api/"))
      remoteWrites.push(`${request.method()} ${request.url()}`);
  });
  await blankCanvas(page);
  await page
    .getByRole("button", { name: "시안 만들기", exact: true })
    .first()
    .click();
  await expect(screens(page)).toHaveCount(1);
  const originalHeading = screenFrame(page).getByRole("heading", {
      name: "새 UI 화면",
      exact: true,
    }),
    button = screenFrame(page).getByRole("button", {
      name: "시작하기",
      exact: true,
    });
  await expect(originalHeading).toBeVisible();
  const originalPrimary = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await page.screenshot({
    path: artifactPath("design-prototyping-manual-initial-1440.png"),
  });
  await command(page, "선택 화면 수정");
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("title");
  await commit(
    page.getByLabel("제목 문구", { exact: true }),
    "동네 문화센터 클래스",
  );
  const heading = screenFrame(page).getByRole("heading", {
    name: "동네 문화센터 클래스",
    exact: true,
  });
  await expect(heading).toBeVisible();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(originalHeading).toBeVisible();
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect(heading).toBeVisible();

  await command(page, "시안 스타일");
  await commit(page.getByLabel("화면 주요 색", { exact: true }), "#a33c28");
  await expect(button).toHaveCSS("background-color", "rgb(163, 60, 40)");
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(button).toHaveCSS("background-color", originalPrimary);
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect(button).toHaveCSS("background-color", "rgb(163, 60, 40)");
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await page.screenshot({
    path: artifactPath("design-prototyping-manual-edited-1440.png"),
  });

  // Opening the saved personal document uses the shipped UI, not a renderer
  // harness or a replacement DocumentSession created behind the product.
  const canvasTitle = (
    await page.locator(".canvas-title:visible").innerText()
  ).trim();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "개인 작업", exact: true }),
  ).toBeVisible();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: canvasTitle, exact: true })
    .click();
  await expect(screens(page)).toHaveCount(1);
  await expect(heading).toBeVisible();
  await expect(button).toHaveCSS("background-color", "rgb(163, 60, 40)");
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await selectedScreen(page);
  await command(page, "시안 스타일");
  await expect(page.getByLabel("화면 주요 색", { exact: true })).toHaveValue(
    "#a33c28",
  );
  await page.screenshot({
    path: artifactPath("design-prototyping-manual-reopened-1440.png"),
  });
  expect(remoteWrites).toEqual([]);
  expect(errors).toEqual([]);
});

test("DP B: 명령 대상·다중 선택·입력 단축키 경계·Escape 초점 복구", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await blankCanvas(page);
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page
    .locator(".object-menu")
    .getByRole("button", {
      name: "시안 만들기",
      exact: true,
    })
    .click();
  await expect(screens(page)).toHaveCount(1);
  await command(page, "선택 화면 수정");
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("title");
  const text = page.getByLabel("제목 문구", { exact: true });
  await text.focus();
  await text.press("Control+k");
  await expect(
    page.getByRole("dialog", { name: "명령 검색", exact: true }),
  ).toHaveCount(0);
  await text.press("u");
  await text.press("Delete");
  await expect(screens(page)).toHaveCount(1);
  // This probes JavaScript's composition guard. It does not emulate a Korean
  // input method, candidate window, physical keyboard or operating system.
  await text.dispatchEvent("compositionstart", { data: "문" });
  await text.fill("조합 중 문구");
  await text.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
    bubbles: true,
  });
  await expect(
    screenFrame(page).getByRole("heading", { name: "새 UI 화면", exact: true }),
  ).toBeVisible();
  await text.dispatchEvent("keydown", {
    key: "k",
    code: "KeyK",
    ctrlKey: true,
    isComposing: true,
    bubbles: true,
  });
  await text.dispatchEvent("compositionend", { data: "문" });
  await expect(
    page.getByRole("dialog", { name: "명령 검색", exact: true }),
  ).toHaveCount(0);
  await expect(screens(page)).toHaveCount(1);
  await text.fill("입력 중인 문구");
  await text.press("Tab");
  await expect(
    screenFrame(page).getByRole("heading", {
      name: "입력 중인 문구",
      exact: true,
    }),
  ).toBeVisible();

  const opener = page.getByRole("button", { name: "명령 검색", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await expect(dialog.getByLabel("명령 검색어", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  await page.getByTestId("canvas-surface").focus();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("명령 검색어", { exact: true }).fill("시안 만들기");
  await page.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible();
  await expect(screens(page)).toHaveCount(2);
  await page.getByTestId("canvas-surface").focus();
  await page.keyboard.press("Control+a");
  await expect(page.locator(".object-ui-screen.selected")).toHaveCount(2);
  await opener.click();
  await dialog
    .getByLabel("명령 검색어", { exact: true })
    .fill("선택 화면 수정");
  const editing = dialog.getByRole("option", {
    name: /^선택 화면 수정/,
  });
  await expect(editing).toBeDisabled();
  await page.screenshot({
    path: artifactPath("design-prototyping-multiple-disabled-command.png"),
  });
  await page.keyboard.press("Enter");
  await expect(screens(page)).toHaveCount(2);
  await expect(page.locator(".object-ui-screen.selected")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(
    screenFrame(page).getByRole("heading", {
      name: "입력 중인 문구",
      exact: true,
    }),
  ).toBeVisible();
});

test("DP B: 세 창 크기의 스타일 제어·viewport와 줌·시연 폭", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await blankCanvas(page);
  await command(page, "시안 만들기");
  await expect(screens(page)).toHaveCount(1);
  await command(page, "시안 스타일");
  await commit(page.getByLabel("기준 화면 너비", { exact: true }), "390");
  await commit(page.getByLabel("기준 화면 높이", { exact: true }), "844");
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  const sizes = [];
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await command(page, "시안 스타일");
    const style = page.getByRole("region", {
      name: "화면 기본 스타일",
      exact: true,
    });
    await expect(
      page.getByLabel("화면 주요 색", { exact: true }),
    ).toBeVisible();
    const measurements = await style.evaluate((container) => {
      const parent = container.getBoundingClientRect();
      return [...container.querySelectorAll("input,select,button")]
        .filter((element) => element.getClientRects().length)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label: element.getAttribute("aria-label"),
            width: rect.width,
            left: rect.left,
            right: rect.right,
            containerLeft: parent.left,
            containerRight: parent.right,
            viewportWidth: innerWidth,
          };
        });
    });
    expect(measurements.length).toBeGreaterThan(3);
    for (const value of measurements) {
      expect(value.width).toBeGreaterThan(0);
      expect(value.left).toBeGreaterThanOrEqual(value.containerLeft - 1);
      expect(value.right).toBeLessThanOrEqual(value.containerRight + 1);
      expect(value.left).toBeGreaterThanOrEqual(-1);
      expect(value.right).toBeLessThanOrEqual(value.viewportWidth + 1);
    }
    await expect(
      page.getByLabel("기준 화면 너비", { exact: true }),
    ).toHaveValue("390");
    sizes.push({ viewport, measurements });
    await page.screenshot({
      path: artifactPath(`design-prototyping-style-${viewport.width}.png`),
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await command(page, "시안 스타일");
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect(page.getByLabel("기준 화면 너비", { exact: true })).toHaveValue(
    "390",
  );
  await command(page, "시안 시연");
  const player = page.getByRole("dialog", { name: "UI 프로토타입 Play" });
  await expect(player).toBeVisible();
  await expect(
    player.getByLabel("시안 너비", { exact: true }).locator("option:checked"),
  ).toHaveText("원본 · 390px");
  await expect(
    player.frameLocator(".pui-player-stage iframe").getByRole("heading", {
      name: "새 UI 화면",
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: artifactPath("design-prototyping-play-390.png"),
  });
  await player.getByRole("button", { name: "Play 종료", exact: true }).click();
  await expect(player).not.toBeVisible();
  await writeFile(
    artifactPath("design-prototyping-control-bounds.json"),
    JSON.stringify(sizes, null, 2) + "\n",
    { encoding: "utf8", flag: "wx" },
  );
});

test("DP-07: 실행 중 속성 패널 닫기·재열기와 좁은 창 탭 전환이 개인 초안을 보존", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await blankCanvas(page);
  await command(page, "시안 만들기");
  await expect(screens(page)).toHaveCount(1);
  await command(page, "선택 화면 수정");
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("title");
  const objectId = await screens(page).first().getAttribute("data-object-id"),
    request = "문화센터 예약 시안 — 패널을 접어도 이 요청과 개인 초안을 보존";
  await command(page, "시안 대안");
  await page.getByLabel("UI 생성 요청", { exact: true }).fill(request);
  // Observe only renderer events emitted by the actual product. No stream,
  // DocumentSession or renderer implementation is replaced by this observer.
  await page.evaluate(() => {
    const observation = window as unknown as {
      __dp07Rendered: { objectId: string; runId: string; at: number }[];
    };
    observation.__dp07Rendered = [];
    window.addEventListener("workanything:ui-rendered", (event) => {
      const detail = (event as CustomEvent).detail;
      observation.__dp07Rendered.push({
        objectId: detail.objectId,
        runId: detail.runId,
        at: detail.at,
      });
    });
  });
  await page
    .getByRole("button", { name: "고정 스트림 예제", exact: true })
    .click();
  await expect(panel(page).locator(".pui-draft")).toContainText("streaming ·");
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          (
            window as unknown as {
              __dp07Rendered: { objectId: string; runId: string }[];
            }
          ).__dp07Rendered.find((event) => event.objectId === id)?.runId,
        objectId,
      ),
    )
    .toBeTruthy();
  const observedRun = await page.evaluate(
    (id) =>
      (
        window as unknown as {
          __dp07Rendered: { objectId: string; runId: string }[];
        }
      ).__dp07Rendered.find((event) => event.objectId === id)!.runId,
    objectId,
  );
  await expect(panel(page).locator(".pui-draft")).toContainText("streaming ·");
  await page
    .getByRole("button", { name: "속성 패널 열기/닫기", exact: true })
    .click();
  await expect(panel(page)).not.toBeVisible();
  await command(page, "시안 대안");
  await expect(page.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
    request,
  );
  await expect(panel(page).locator(".pui-draft")).toContainText("ready ·");
  await expect(panel(page).locator(".pui-draft")).not.toContainText("canceled");
  const ready = await exportedDraft(
    page,
    "design-prototyping-dp07-ready-draft.json",
  );
  expect(ready.runId).toBe(observedRun);
  expect(ready.status).toBe("ready");
  expect(ready.source).toBe("fixture");
  expect(ready.events.length).toBeGreaterThan(1);
  await page.screenshot({
    path: artifactPath("design-prototyping-dp07-reopened-running-draft.png"),
  });

  await command(page, "선택 화면 수정");
  await expect(
    panel(page).getByLabel("UI 요소 선택", { exact: true }),
  ).toHaveValue("title");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".dock-workspace.dock-compact")).toBeVisible();
  // Use the shipped docking tab and close control: the canvas toolbar is
  // intentionally hidden while the compact inspector occupies this tab.
  await page
    .locator(".flexlayout__tab_button")
    .filter({ hasText: /^속성$/ })
    .click();
  await expect(panel(page)).toBeVisible();
  await expect(
    panel(page).getByLabel("UI 요소 선택", { exact: true }),
  ).toHaveValue("title");
  await panel(page)
    .getByRole("button", { name: "생성·개인 초안", exact: true })
    .click();
  await expect(page.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
    request,
  );
  await expect(panel(page).locator(".pui-draft")).toContainText("ready ·");
  await page.screenshot({
    path: artifactPath("design-prototyping-dp07-compact-inspector.png"),
  });
  await page
    .getByRole("button", { name: "속성 패널 닫기", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "명령 검색", exact: true }),
  ).toBeVisible();
  await expect(panel(page)).not.toBeVisible();
  await expect(
    screenFrame(page).getByRole("heading", {
      name: "함께 만드는 다음 화면",
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: artifactPath("design-prototyping-dp07-compact-canvas.png"),
  });
  await command(page, "시안 대안");
  await expect(page.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
    request,
  );
  const afterTabs = await exportedDraft(
    page,
    "design-prototyping-dp07-after-tabs-draft.json",
  );
  expect(afterTabs).toEqual(ready);
  await page
    .getByRole("button", { name: "원본 화면 보기", exact: true })
    .click();
  await page
    .getByRole("button", { name: "속성 패널 닫기", exact: true })
    .click();
  await expect(
    screenFrame(page).getByRole("heading", { name: "새 UI 화면", exact: true }),
  ).toBeVisible();
  await writeFile(
    artifactPath("design-prototyping-dp07-observed-render-events.json"),
    JSON.stringify(
      await page.evaluate(
        () =>
          (window as unknown as { __dp07Rendered: unknown[] }).__dp07Rendered,
      ),
      null,
      2,
    ) + "\n",
    { encoding: "utf8", flag: "wx" },
  );
});
