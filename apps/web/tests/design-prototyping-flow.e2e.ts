import { expect, test, type Locator, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as createTcpServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import {
  createUiScreen,
  readScreen,
  screenData,
  type UiAction,
  type UiScreen,
} from "../src/progressiveUi";
import type { CanvasObject } from "../src/document";

const repository = resolve(import.meta.dirname, "../../..");
const work = join(TEST_RUN_DIR, "flow-web", String(process.pid));
const sourceFiles = [
  "package-lock.json",
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/canvas-chrome.css",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/UiFlowEditor.tsx",
  "apps/web/src/ui-flow-editor.css",
  "apps/web/src/UiPrototypePlayer.tsx",
  "apps/web/src/ui-prototype-player.css",
  "apps/web/src/progressiveUi.ts",
  "apps/web/src/progressiveRenderer.tsx",
  "apps/web/src/progressive-frame.tsx",
  "apps/web/src/progressive-renderer.css",
  "apps/web/src/progressiveMockInputs.ts",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/uiDraftApplication.ts",
  "apps/web/src/document.ts",
  "apps/web/src/personalStore.ts",
  "apps/web/src/importExport.ts",
  "apps/web/src/TransferPanel.tsx",
  "apps/web/src/style.css",
  "apps/web/tests/design-prototyping-flow.e2e.ts",
];
let vite: ViteDevServer | undefined;
let origin = "";
let before: Record<string, string>;
const pageErrors: string[] = [],
  remoteRequests: string[] = [],
  serverWrites: string[] = [];
const checks: Record<string, unknown> = {};
const artifact = (name: string) => artifactPath(`flow-${process.pid}-${name}`);
const panel = (page: Page) => page.locator(".pui-panel:visible");
const flow = (page: Page) =>
  page.getByRole("region", { name: "UI 화면 연결", exact: true });
type CanvasExport = { canvasId: string; objects: CanvasObject[] };
async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(join(repository, file)))
          .digest("hex"),
      ]),
    ),
  );
}
async function freePort() {
  const socket = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", resolve);
  });
  const address = socket.address();
  if (!address || typeof address === "string")
    throw Error("개인 웹 포트를 할당하지 못했습니다");
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
function fixture() {
  const ids = [
    "flow-list",
    "flow-detail",
    "flow-complete",
    "flow-overlay",
    "flow-future",
  ];
  const names = [
    "수업 목록",
    "예약 상세",
    "예약 완료",
    "예약 확인 모달",
    "무관한 미래버전 화면",
  ];
  const objects = ids.map((id, index) => ({
    ...createUiScreen(id),
    title: names[index],
    x: index === 3 ? 500 : index === 4 ? 1500 : index * 500,
    y: index === 3 ? 600 : 0,
    width: 420,
    height: 480,
    z: index,
  }));
  const screens = objects.map((object) => readScreen(object)!);
  for (const screen of screens) screen.viewport = { width: 420, height: 480 };
  const interaction = (id: string, elementId: string, action: UiAction) => ({
    id,
    elementId,
    event: "press" as const,
    action,
  });
  screens[0].ui.elements.title.props.text = "동네 문화센터 수업";
  screens[0].ui.elements.description.props.text =
    "토요일 오전 생활 도자기 · 4주 과정";
  screens[0].ui.elements.button.props.label = "수업 상세 보기";
  screens[0].interactions = {};
  screens[1].ui.elements.title.props.text = "생활 도자기 예약";
  screens[1].ui.elements.applicant = {
    type: "Input",
    props: { name: "applicantName", label: "신청자 이름", value: "" },
    children: [],
  };
  screens[1].ui.elements.button.props.label = "예약 확인하기";
  screens[1].ui.elements.back = {
    type: "Button",
    props: { label: "목록으로", variant: "outline" },
    children: [],
  };
  screens[1].ui.elements.layout.children = [
    "title",
    "applicant",
    "button",
    "back",
  ];
  screens[1].interactions = {
    review: interaction("review", "button", {
      type: "openOverlay",
      screenId: "deleted-overlay",
    }),
    back: interaction("back", "back", { type: "back" }),
  };
  screens[2].ui.elements.title.props.text = "예약 신청을 받았어요";
  screens[2].ui.elements.description.props.text =
    "신청 내용은 시연 안에서만 유지됩니다.";
  screens[2].ui.elements.button.props.label = "처음으로";
  screens[2].interactions = {
    reset: interaction("reset", "button", { type: "resetFlow" }),
  };
  screens[3].ui.elements.title.props.text = "예약 내용을 확인하세요";
  screens[3].ui.elements.description.props.text =
    "토요일 10시 · 40,000원 · 실제 결제 없음";
  screens[3].ui.elements.button.props.label = "예약 확정";
  screens[3].ui.elements.cancel = {
    type: "Button",
    props: { label: "예약 수정", variant: "outline" },
    children: [],
  };
  screens[3].ui.elements.layout.children.push("cancel");
  screens[3].interactions = {
    confirm: interaction("confirm", "button", {
      type: "navigate",
      screenId: ids[2],
    }),
    cancel: interaction("cancel", "cancel", { type: "closeOverlay" }),
  };
  screens[4].ui.elements.title.props.text = "무관한 미래버전 화면";
  screens[4].catalog.version = "future-version";
  objects.forEach((object, index) => {
    object.data = screenData(screens[index]);
  });
  return objects;
}
async function select(page: Page, title: string) {
  await page.getByRole("tab", { name: "레이어", exact: true }).click();
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
    .getByRole("option", { name: title, exact: true })
    .click();
  await page.getByRole("tab", { name: "속성", exact: true }).click();
  await expect(panel(page).locator(".pui-target")).toContainText(title);
}
async function connect(page: Page) {
  await panel(page).getByRole("button", { name: "연결", exact: true }).click();
  await expect(flow(page)).toBeVisible();
}
async function exportCanvas(page: Page, name: string) {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "내보내기", exact: true }).click();
  const path = artifact(name);
  await (await downloading).saveAs(path);
  return JSON.parse(await readFile(path, "utf8")) as CanvasExport;
}
const screenByTitle = (snapshot: CanvasExport, title: string) =>
  readScreen(snapshot.objects.find((object) => object.title === title)!)!;
async function editorState(page: Page) {
  return {
    selected: await page
      .locator('[data-testid="object-ui-screen"].selected')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-object-id")).sort(),
      ),
    sourceElement: await flow(page)
      .getByLabel("연결 출발 요소", { exact: true })
      .inputValue(),
    camera: await page
      .locator(".canvas-world")
      .evaluate((node) => getComputedStyle(node).transform),
    drawable: await page.locator(".canvas-surface:visible").boundingBox(),
  };
}
async function clickEnabled(button: Locator) {
  await expect(button).toBeEnabled({ timeout: 5000 });
  await button.click();
}
test.beforeAll(async () => {
  await mkdir(work, { recursive: true, mode: 0o700 });
  before = await hashes();
  vite = await createServer({
    root: join(repository, "apps/web"),
    cacheDir: join(work, "vite-cache"),
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  await vite.listen();
  const address = vite.httpServer!.address();
  if (!address || typeof address === "string")
    throw Error("개인 웹 origin을 만들지 못했습니다");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async ({ browser }) => {
  const after = await hashes();
  try {
    await writeFile(
      artifact("evidence.json"),
      JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
            cwd: repository,
            encoding: "utf8",
          }).trim(),
          origin,
          browser: browser.version(),
          platform: process.platform,
          arch: process.arch,
          viewport: "1440x900",
          storage:
            "Fresh browser personal IndexedDB; full product App; no replacement renderer/session",
          before,
          after,
          sourceUnchanged: JSON.stringify(before) === JSON.stringify(after),
          modelCalls: 0,
          pageErrors,
          remoteRequests,
          serverWrites,
          checks,
          limitations: [
            "One focused personal-web scenario, not a viewport matrix or full V07 acceptance",
            "No live canonical change during Play: browser PersonalPersistence has no cross-page live refresh; stale closure has separate focused pure coverage",
            "No actual Electron, model, team collaboration, OS IME or human usability evaluation",
          ],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await vite?.close();
  }
  expect(after).toEqual(before);
  expect(pageErrors).toEqual([]);
  expect(remoteRequests).toEqual([]);
  expect(serverWrites).toEqual([]);
});
test("V07 개인 웹: 연결 생성·끊어진 목적지 복구·고정 Play 입력/모달/back/reset·편집 복귀", async ({
  page,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("request", (request) => {
    if (!/^https?:/.test(request.url())) return;
    const url = new URL(request.url());
    if (url.origin !== origin)
      remoteRequests.push(`${request.method()} ${url.origin}${url.pathname}`);
    if (url.pathname.startsWith("/api/") && request.method() !== "GET")
      serverWrites.push(`${request.method()} ${url.pathname}`);
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin);
    await page
      .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
      .click();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const input = {
      schemaVersion: 1,
      title: "문화센터 연결 평가",
      objects: fixture(),
    };
    await writeFile(
      artifact("authored-fixture.json"),
      JSON.stringify(input, null, 2) + "\n",
      { flag: "wx" },
    );
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const transfer = page.getByRole("region", {
      name: "가져오기와 내보내기",
      exact: true,
    });
    await transfer
      .getByRole("button", { name: "가져오기", exact: true })
      .click();
    await transfer
      .getByLabel("문서·이미지·HTML·SVG·Figma JSON", { exact: true })
      .setInputFiles({
        name: "culture-flow.wa.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(input), "utf8"),
      });
    await transfer
      .getByRole("button", { name: "파일 분석", exact: true })
      .click();
    await transfer
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await expect(transfer).toContainText(
      "5개 오브젝트를 캔버스에 추가했습니다",
    );
    await transfer
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();

    await select(page, "수업 목록");
    await connect(page);
    await flow(page)
      .getByLabel("연결 출발 요소", { exact: true })
      .selectOption({ label: "Button · 수업 상세 보기" });
    await flow(page)
      .getByLabel("UI 연결 동작", { exact: true })
      .selectOption("navigate");
    await flow(page)
      .getByLabel("UI 연결 목적 화면", { exact: true })
      .selectOption({ label: "예약 상세" });
    await clickEnabled(
      flow(page).getByRole("button", { name: "연결 저장", exact: true }),
    );
    await expect(flow(page)).toContainText("현재 화면의 연결 1개");
    await flow(page)
      .getByRole("button", { name: "목적 화면 선택", exact: true })
      .click();
    await expect(panel(page).locator(".pui-target")).toContainText("예약 상세");
    await expect(flow(page)).toBeVisible();
    const broken = flow(page)
      .locator(".ui-flow-connections > li")
      .filter({ hasText: "예약 확인하기" });
    await expect(broken).toContainText(
      "목적 화면이 없거나 현재 범위에서 시연할 수 없습니다",
    );
    await broken
      .getByRole("combobox")
      .selectOption({ label: "예약 확인 모달" });
    await clickEnabled(
      broken.getByRole("button", { name: "목적지 다시 연결", exact: true }),
    );
    await expect(broken.getByRole("combobox")).toHaveCount(0);
    await expect(flow(page)).toContainText("현재 화면의 연결 2개");
    await expect(broken).toContainText("예약 확인 모달");
    await page.screenshot({ path: artifact("link-repaired.png") });

    await select(page, "수업 목록");
    await connect(page);
    await flow(page)
      .getByRole("checkbox", { name: "흐름의 시작 화면", exact: true })
      .check();
    await flow(page)
      .getByLabel("연결 출발 요소", { exact: true })
      .selectOption({ label: "Button · 수업 상세 보기" });
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const canonicalBefore = await exportCanvas(
      page,
      "canonical-before-play.wa.json",
    );
    const list = screenByTitle(canonicalBefore, "수업 목록"),
      detail = screenByTitle(canonicalBefore, "예약 상세"),
      overlayScreen = screenByTitle(canonicalBefore, "예약 확인 모달"),
      complete = screenByTitle(canonicalBefore, "예약 완료"),
      future = screenByTitle(canonicalBefore, "무관한 미래버전 화면");
    expect(list.start).toBe(true);
    expect(Object.values(list.interactions)).toHaveLength(1);
    expect(Object.values(list.interactions)[0].action).toEqual({
      type: "navigate",
      screenId: detail.screenId,
    });
    expect(Object.values(detail.interactions)).toHaveLength(2);
    expect(
      Object.values(detail.interactions).map((value) => value.action),
    ).toContainEqual({ type: "openOverlay", screenId: overlayScreen.screenId });
    expect(future.catalog.version).toBe("future-version");
    const editorBefore = await editorState(page);
    const playButton = panel(page).getByRole("button", {
      name: "Play",
      exact: true,
    });
    await clickEnabled(playButton);
    const player = page.getByRole("dialog", {
      name: "UI 프로토타입 Play",
      exact: true,
    });
    await expect(player).toBeVisible();
    await expect(player).toContainText("UI 모의 시연");
    const starts = player.getByLabel("시연 시작 화면", { exact: true });
    await expect(starts).toHaveValue(list.screenId);
    expect(
      await starts
        .locator("option")
        .evaluateAll((nodes) =>
          nodes.map((node) => (node as HTMLOptionElement).value).sort(),
        ),
    ).toEqual(
      [
        list.screenId,
        detail.screenId,
        overlayScreen.screenId,
        complete.screenId,
      ].sort(),
    );
    const stage = player.frameLocator(".pui-player-stage iframe");
    await expect(
      stage.getByRole("heading", { name: "동네 문화센터 수업", exact: true }),
    ).toBeVisible();
    await stage
      .getByRole("button", { name: "수업 상세 보기", exact: true })
      .click();
    await expect(
      stage.getByRole("heading", { name: "생활 도자기 예약", exact: true }),
    ).toBeVisible();
    const applicant = stage.getByLabel("신청자 이름", { exact: true });
    const typed = `홍길동 · ${randomUUID().slice(0, 8)}`;
    await applicant.fill(typed);
    await stage
      .getByRole("button", { name: "예약 확인하기", exact: true })
      .click();
    const overlay = page.getByRole("dialog", {
      name: "확인 모달",
      exact: true,
    });
    await expect(overlay).toBeVisible();
    await expect(
      overlay
        .frameLocator("iframe")
        .getByRole("heading", { name: "예약 내용을 확인하세요", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: artifact("play-overlay.png") });
    await overlay
      .frameLocator("iframe")
      .getByRole("button", { name: "예약 수정", exact: true })
      .click();
    await expect(overlay).toHaveCount(0);
    await expect(applicant).toHaveValue(typed);
    await stage
      .getByRole("button", { name: "예약 확인하기", exact: true })
      .click();
    await overlay
      .getByRole("button", { name: "모달 닫기", exact: true })
      .click();
    await expect(overlay).toHaveCount(0);
    await expect(applicant).toHaveValue(typed);
    await expect
      .poll(() =>
        player
          .locator(".pui-player-stage iframe")
          .evaluate((node) => document.activeElement === node),
      )
      .toBe(true);
    await stage
      .getByRole("button", { name: "예약 확인하기", exact: true })
      .click();
    await overlay
      .frameLocator("iframe")
      .getByRole("button", { name: "예약 확정", exact: true })
      .click();
    await expect(overlay).toHaveCount(0);
    await expect(
      stage.getByRole("heading", { name: "예약 신청을 받았어요", exact: true }),
    ).toBeVisible();
    await player
      .getByRole("button", { name: "시연 뒤로 가기", exact: true })
      .click();
    await expect(applicant).toHaveValue(typed);
    await player
      .getByRole("button", { name: "시연 뒤로 가기", exact: true })
      .click();
    await expect(
      stage.getByRole("heading", { name: "동네 문화센터 수업", exact: true }),
    ).toBeVisible();
    await stage
      .getByRole("button", { name: "수업 상세 보기", exact: true })
      .click();
    await expect(applicant).toHaveValue(typed);
    await player
      .getByRole("button", { name: "시연 초기화", exact: true })
      .click();
    await expect(
      stage.getByRole("heading", { name: "동네 문화센터 수업", exact: true }),
    ).toBeVisible();
    await expect(
      player.getByRole("button", { name: "시연 뒤로 가기", exact: true }),
    ).toBeDisabled();
    await stage
      .getByRole("button", { name: "수업 상세 보기", exact: true })
      .click();
    await expect(applicant).toHaveValue("");
    await applicant.fill("재시작 전 개인 입력");
    await player.getByLabel("시안 너비", { exact: true }).selectOption("390");
    await expect(player.locator(".pui-player-stage")).toHaveCSS(
      "width",
      "390px",
    );
    await starts.selectOption(detail.screenId);
    await player
      .getByRole("button", { name: "선택한 화면에서 다시 시작", exact: true })
      .click();
    await expect(applicant).toHaveValue("");
    await expect(
      player.getByRole("button", { name: "시연 뒤로 가기", exact: true }),
    ).toBeDisabled();
    await expect(player.locator(".ui-prototype-footnote")).toContainText(
      "현재 시작: 생활 도자기 예약",
    );
    await expect(player.locator(".pui-player-stage")).toHaveCSS(
      "width",
      "390px",
    );
    await applicant.focus();
    await page.keyboard.press("Escape");
    await expect(player).toHaveCount(0);
    await expect(playButton).toBeFocused();
    const editorAfter = await editorState(page);
    expect(editorAfter).toEqual(editorBefore);
    await page.screenshot({ path: artifact("returned-to-editor.png") });
    const canonicalAfter = await exportCanvas(
      page,
      "canonical-after-play.wa.json",
    );
    expect(canonicalAfter.objects).toEqual(canonicalBefore.objects);
    checks.normalLinkCreation = true;
    checks.brokenDestinationRepairWithoutDuplicate = true;
    checks.unrelatedFutureExcluded = true;
    checks.privateInputBackResetAndOverlayClose = true;
    checks.explicitRestartResetsInputHistoryKeepsWidth = true;
    checks.selectionCameraDrawableAndSourcePreserved = {
      before: editorBefore,
      after: editorAfter,
    };
    checks.focusReturnedToPlayButton = true;
    checks.playCanonicalUnchanged = true;
    checks.canonicalObjectCount = canonicalAfter.objects.length;
  } catch (error) {
    await page.screenshot({ path: artifact("failure.png") });
    await writeFile(
      artifact("failure-dom.txt"),
      await page.locator("body").ariaSnapshot(),
      { flag: "wx" },
    );
    throw error;
  }
});
