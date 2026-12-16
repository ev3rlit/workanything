import { expect, test, type Page } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import type { Auth, Canvas } from "../src/api";
import type { CanvasObject } from "../src/document";
import type { UiDraft } from "../src/progressiveSession";
import { createUiScreen, readScreen, screenData } from "../src/progressiveUi";

const repository = resolve(import.meta.dirname, "../../..");
const binary = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa-server.exe" : "wa-server",
);
const run = join(
  TEST_RUN_DIR,
  "design-prototyping-states",
  String(process.pid),
);
const longTitle =
  "토요일 오전에 배우는 생활 도자기 첫걸음 — 동네 문화센터 클래스 예약 목록과 상세 화면을 함께 검토하는 긴 이름";
const longHeading =
  "토요일 오전에 배우는 생활 도자기 첫걸음 클래스의 일정과 신청 방법을 확인하세요";
const sourceFiles = [
  "package-lock.json",
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/canvas-chrome.css",
  "apps/web/src/PresentationView.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/uiStyleEditing.ts",
  "apps/web/src/ui-style-controls.css",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/progressiveUi.ts",
  "apps/web/src/progressiveStream.ts",
  "apps/web/src/progressiveRenderer.tsx",
  "apps/web/src/progressive-frame.tsx",
  "apps/web/src/progressive-panel.css",
  "apps/web/src/document.ts",
  "apps/web/src/style.css",
  "apps/web/src/docking.css",
  "crates/wa-core/src/progressive_ui.rs",
  "crates/wa-core/src/ui-presentation-rules.json",
  "apps/web/tests/design-prototyping-states.e2e.ts",
];
let child: ChildProcess | undefined;
let web: ViteDevServer | undefined;
let apiOrigin = "",
  origin = "";
let owner: Auth, viewer: Auth;
let projectId = "";
let initialSource: Record<string, string>;
const checks: { id: string; detail: unknown }[] = [];
const pageErrors: { test: string; message: string }[] = [];
const failures: { test: string; error?: string }[] = [];

async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      [...sourceFiles, binary].map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(resolve(repository, file)))
          .digest("hex"),
      ]),
    ),
  );
}
async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("격리 포트를 할당하지 못했습니다");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const owned = child;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      owned.kill("SIGKILL");
      reject(Error("소유 테스트 서버 종료 지연"));
    }, 8000);
    owned.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    owned.kill("SIGTERM");
  });
}
async function api<T>(
  path: string,
  token?: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const response = await fetch(`${apiOrigin}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await response.text();
  if (!response.ok)
    throw Error(`${method} ${path}: ${response.status} ${text}`);
  return JSON.parse(text) as T;
}
async function seed(title: string, multiple = false) {
  const { canvas } = await api<{ canvas: Canvas }>(
    `/projects/${projectId}/canvases`,
    owner.token,
    "POST",
    { title },
  );
  const main = createUiScreen();
  main.title = longTitle;
  main.x = 0;
  main.y = 20;
  main.width = 360;
  main.height = 480;
  main.z = 1;
  const spec = readScreen(main)!;
  spec.ui.elements.title.props.text = longHeading;
  main.data = screenData(spec);
  const objects = [main];
  if (multiple) {
    const second = createUiScreen();
    Object.assign(second, {
      title: "두 번째 시안",
      x: 400,
      y: 20,
      width: 320,
      height: 480,
      z: 2,
    });
    objects.push(second, {
      id: randomUUID(),
      kind: "sticky",
      title: "시안 밖의 수동 메모",
      text: "이 메모는 UI 화면이 아닙니다",
      x: 450,
      y: 530,
      width: 180,
      height: 130,
      z: 3,
      color: "#fff1a8",
      contentVersion: 1,
      data: {},
    });
  }
  await api(`/canvases/${canvas.id}/commands`, owner.token, "POST", {
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    operations: objects.map((object) => ({ type: "create", object })),
  });
  return { canvas, main, objects };
}
async function document(canvasId: string) {
  return api<{ revision: string; objects: CanvasObject[] }>(
    `/canvases/${canvasId}`,
    owner.token,
  );
}
async function openTeam(page: Page, auth: Auth, canvas: Canvas) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(
    ({ auth, origin }) => {
      if (window.top !== window) return;
      localStorage.setItem(
        "workanything.auth.v1",
        JSON.stringify({ ...auth, scope: "team", serverUrl: origin }),
      );
    },
    { auth, origin },
  );
  await page.goto(
    `${origin}/#canvas=${encodeURIComponent(canvas.id)}&server=${encodeURIComponent(origin)}`,
  );
  await expect(page.locator(".dock-workspace:visible")).toHaveCount(1);
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
}
const panel = (page: Page) => page.locator(".pui-panel:visible");
const object = (page: Page, id: string) =>
  page.locator(`[data-object-id="${id}"]`);
const palette = (page: Page) =>
  page.getByRole("dialog", { name: "명령 검색", exact: true });
const option = (page: Page, label: string) =>
  palette(page).getByRole("option", { name: new RegExp(`^${label}`) });
async function search(page: Page, text = "") {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  await palette(page).getByLabel("명령 검색어", { exact: true }).fill(text);
  return palette(page);
}
async function command(page: Page, label: string) {
  await search(page, label);
  await option(page, label).click();
  await expect(palette(page)).not.toBeVisible();
}
async function selectScreen(page: Page, id: string) {
  await object(page, id)
    .locator(".pui-canvas-hit-area")
    .click({ position: { x: 18, y: 35 } });
  await expect(object(page, id)).toHaveClass(/selected/);
}
async function screenshot(page: Page, name: string) {
  await page.screenshot({
    path: artifactPath(`design-states-${process.pid}-${name}.png`),
  });
}
async function downloadDraft(page: Page, name: string): Promise<UiDraft> {
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "초안·수신 기록 저장", exact: true })
    .click();
  const path = artifactPath(`design-states-${process.pid}-${name}.json`);
  await (await downloading).saveAs(path);
  return JSON.parse(await readFile(path, "utf8")) as UiDraft;
}

test.beforeAll(async () => {
  await mkdir(run, { recursive: true, mode: 0o700 });
  initialSource = await hashes();
  const apiPort = await freePort();
  apiOrigin = `http://127.0.0.1:${apiPort}`;
  const log = createWriteStream(join(run, "server.log"), {
    flags: "wx",
    mode: 0o600,
  });
  child = spawn(
    binary,
    [
      "--bind",
      `127.0.0.1:${apiPort}`,
      "--data-dir",
      join(run, "data"),
      "--web-dir",
      join(repository, "apps/web/dist"),
    ],
    { cwd: repository, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout!.pipe(log, { end: false });
  child.stderr!.pipe(log, { end: false });
  child.once("exit", () => log.end());
  await expect
    .poll(
      () =>
        fetch(`${apiOrigin}/api/health`)
          .then((response) => response.status)
          .catch(() => 0),
      { timeout: 20000 },
    )
    .toBe(200);
  web = await createServer({
    root: join(repository, "apps/web"),
    cacheDir: join(run, "vite-cache"),
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      strictPort: true,
      hmr: false,
      watch: null,
      proxy: { "/api": { target: apiOrigin, ws: true } },
    },
  });
  await web.listen();
  const address = web.httpServer!.address();
  if (!address || typeof address === "string")
    throw Error("격리 웹 포트가 없습니다");
  origin = `http://127.0.0.1:${address.port}`;
  const register = (name: string) =>
    api<Auth>("/register", undefined, "POST", {
      name,
      email: `${name}-${randomUUID()}@design-states.test`,
      password: "design-states-local-fixture-2026!",
    });
  [owner, viewer] = await Promise.all([
    register("states-owner"),
    register("states-viewer"),
  ]);
  const { project } = await api<{ project: { id: string } }>(
    "/projects",
    owner.token,
    "POST",
    { title: "디자인 프로토타이핑 상태 격리 평가" },
  );
  projectId = project.id;
  await api(`/projects/${projectId}/members`, owner.token, "POST", {
    email: viewer.user.email,
    role: "viewer",
  });
});
test.beforeEach(async ({ page }, info) => {
  page.on("pageerror", (error) =>
    pageErrors.push({ test: info.title, message: error.message }),
  );
});
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) {
    failures.push({ test: info.title, error: info.error?.message });
    await screenshot(
      page,
      `failure-${createHash("sha256").update(info.title).digest("hex").slice(0, 10)}`,
    );
  }
});
test.afterAll(async ({ browser }) => {
  const finalSource = await hashes();
  try {
    await writeFile(
      artifactPath(`design-states-evidence-${process.pid}.json`),
      JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          head: execFileSync("git", ["rev-parse", "HEAD"], {
            cwd: repository,
            encoding: "utf8",
          }).trim(),
          platform: process.platform,
          arch: process.arch,
          browser: browser.version(),
          origin,
          apiOrigin,
          data: join(run, "data"),
          viewport: "1440x900",
          deviceScaleFactor: 1,
          actors: {
            owner: owner?.user.id,
            viewer: viewer?.user.id,
            viewerRole: "viewer",
          },
          initialSource,
          finalSource,
          sourceUnchangedDuringRun:
            JSON.stringify(initialSource) === JSON.stringify(finalSource),
          scope:
            "Full shipped React product UI, fresh browser contexts, isolated real server and viewer ACL; no renderer harness or replacement session",
          modelCalled: false,
          checks,
          pageErrors,
          failures,
          limitations: [
            "No OS IME, physical mobile, screen reader or geometry matrix",
            "Malformed/stale JSON input and malformed file rejection; no bypass to persist invalid canonical schema",
            "Fixed producer cancellation only; no synthetic transport/model error treated as real stream failure",
          ],
        },
        null,
        2,
      ) + "\n",
      { encoding: "utf8", flag: "wx" },
    );
  } finally {
    try {
      await web?.close();
    } finally {
      await stop();
    }
  }
  expect(finalSource).toEqual(initialSource);
  expect(pageErrors).toEqual([]);
});

test("DP states: 미선택·긴 한글 화면/요소·다중 선택·다른 종류와 검색 키보드", async ({
  page,
}) => {
  test.setTimeout(120000);
  const seeded = await seed("상태와 키보드", true);
  const before = (await document(seeded.canvas.id)).objects;
  await openTeam(page, owner, seeded.canvas);
  const surface = page.getByTestId("canvas-surface");
  await surface.focus();
  await page.keyboard.press("Escape");
  await search(page, "선택 화면 수정");
  await expect(option(page, "선택 화면 수정")).toBeDisabled();
  await expect(option(page, "선택 화면 수정")).toContainText(
    "UI 화면 하나를 선택하세요",
  );
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await screenshot(page, "no-selection");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "명령 검색", exact: true }),
  ).toBeFocused();

  await selectScreen(page, seeded.main.id);
  await surface.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
  const query = palette(page).getByLabel("명령 검색어", { exact: true });
  await query.fill("시안");
  const options = palette(page).getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await query.fill("선택 화면 수정");
  await query.dispatchEvent("compositionstart", { data: "문" });
  await query.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    bubbles: true,
    isComposing: false,
  });
  await expect(palette(page)).toBeVisible();
  await query.dispatchEvent("compositionend", { data: "문" });
  await page.keyboard.press("Enter");
  await expect(palette(page)).not.toBeVisible();
  await expect(
    object(page, seeded.main.id).locator(
      ".pui-canvas-content[data-ui-mode=edit] iframe:not([inert])",
    ),
  ).toBeVisible();
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("title");
  await expect(panel(page).locator(".pui-target")).toContainText(longTitle);
  await expect(panel(page).locator(".pui-target")).toContainText(
    `Heading · ${longHeading}`,
  );
  await expect(
    page.getByRole("button", { name: "시안 도구 열기", exact: true }),
  ).toHaveAttribute("title", `${longTitle} / Heading · ${longHeading}`);
  await screenshot(page, "long-korean-element-context");

  await surface.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".canvas-object.selected")).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "시안 도구 열기", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator(
      ".canvas-object.selected .pui-canvas-content[data-ui-mode=canvas] iframe[inert]",
    ),
  ).toHaveCount(2);
  await search(page, "선택 화면 수정");
  await expect(option(page, "선택 화면 수정")).toBeDisabled();
  await expect(option(page, "선택 화면 수정")).toContainText(
    "UI 화면 하나만 선택하세요",
  );
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await screenshot(page, "multiple-selection");
  await page.keyboard.press("Escape");
  await page
    .getByRole("list", { name: "캔버스 하이어라키" })
    .getByRole("button", { name: longTitle, exact: true })
    .click();
  await expect(object(page, seeded.main.id)).toHaveClass(/selected/);
  await expect(page.locator(".canvas-object.selected")).toHaveCount(1);

  const note = seeded.objects.find((item) => item.kind === "sticky")!;
  await object(page, note.id).click({ position: { x: 16, y: 16 } });
  await expect(object(page, note.id)).toHaveClass(/selected/);
  await search(page, "선택 화면 수정");
  await expect(option(page, "선택 화면 수정")).toBeDisabled();
  await expect(palette(page)).toContainText("다른 종류의 오브젝트 선택");
  await screenshot(page, "non-ui-selection");
  await page.keyboard.press("Escape");
  expect((await document(seeded.canvas.id)).objects).toEqual(before);
  checks.push({
    id: "V02-V09-targets-keyboard",
    detail: {
      noSelection: true,
      longKorean: true,
      elementContext: true,
      multipleNoFirstItemMutation: true,
      nonUiBlocked: true,
      keyboard:
        "search/arrows/Enter/Escape/focus + synthetic composition event guard only",
      canonicalUnchanged: true,
    },
  });
});

test("DP states: 실제 viewer의 변경 명령 차단·서버 403·개인 시연 원문 보존", async ({
  page,
}) => {
  test.setTimeout(90000);
  const seeded = await seed("실제 읽기 전용");
  const before = (await document(seeded.canvas.id)).objects;
  const commandRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      /\/api\/canvases\/[^/]+\/commands/.test(request.url())
    )
      commandRequests.push(request.method());
  });
  await openTeam(page, viewer, seeded.canvas);
  await expect(page.locator(".role-pill:visible")).toContainText("보기 전용");
  await selectScreen(page, seeded.main.id);
  await search(page);
  for (const label of [
    "시안 만들기",
    "선택 화면 수정",
    "시안 스타일",
    "시안 대안",
    "화면 연결",
    "선택 복제",
    "선택 삭제",
  ]) {
    await expect(option(page, label)).toBeDisabled();
    await expect(option(page, label)).toContainText(
      "읽기 전용에서는 수정할 수 없습니다",
    );
  }
  await expect(option(page, "시안 시연")).toBeEnabled();
  await palette(page)
    .getByLabel("명령 검색어", { exact: true })
    .fill("시안 만들기");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await screenshot(page, "real-viewer-disabled");
  await page.keyboard.press("Escape");
  const forbidden = await fetch(
    `${apiOrigin}/api/canvases/${seeded.canvas.id}/commands`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${viewer.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [
          {
            type: "patch",
            id: seeded.main.id,
            changes: { title: "viewer가 바꾸면 안 되는 제목" },
          },
        ],
      }),
    },
  );
  expect(forbidden.status).toBe(403);
  await command(page, "시안 시연");
  const player = page.getByRole("dialog", {
    name: "UI 프로토타입 Play",
    exact: true,
  });
  await expect(player).toBeVisible();
  await expect(
    player
      .frameLocator(".pui-player-stage iframe")
      .getByRole("heading", { name: longHeading, exact: true }),
  ).toBeVisible();
  await screenshot(page, "viewer-play");
  await player.getByRole("button", { name: "Play 종료", exact: true }).click();
  await expect(player).not.toBeVisible();
  expect((await document(seeded.canvas.id)).objects).toEqual(before);
  expect(commandRequests).toEqual([]);
  checks.push({
    id: "V02-real-viewer",
    detail: {
      mutationCommandsDisabled: 7,
      disabledEnterNoRequest: true,
      serverForbiddenStatus: forbidden.status,
      playAllowed: true,
      canonicalUnchanged: true,
    },
  });
});

test("DP states: 잘못된 JSON·외부 후속 변경의 초안 보존과 최신 원문 복구", async ({
  page,
}) => {
  test.setTimeout(90000);
  const seeded = await seed("JSON 실패와 기준 변경");
  await openTeam(page, owner, seeded.canvas);
  await selectScreen(page, seeded.main.id);
  await command(page, "선택 화면 수정");
  const editor = panel(page)
    .locator("details")
    .filter({
      has: page.locator("summary", { hasText: /^UI Spec JSON 편집$/ }),
    });
  await editor.locator("summary").click();
  const raw = editor.getByLabel("UI Spec JSON", { exact: true });
  const malformed = '{"format": "사용자가 복구할 미완성 JSON",';
  const before = (await document(seeded.canvas.id)).objects;
  await raw.fill(malformed);
  await editor.getByRole("button", { name: "JSON 적용", exact: true }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(raw).toHaveValue(malformed);
  expect((await document(seeded.canvas.id)).objects).toEqual(before);
  await screenshot(page, "malformed-json-preserved");

  const changed = readScreen(
    before.find((item) => item.id === seeded.main.id)!,
  )!;
  changed.ui.elements.title.props.text =
    "다른 편집에서 새로 확정한 클래스 목록";
  await api(`/canvases/${seeded.canvas.id}/commands`, owner.token, "POST", {
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    operations: [
      {
        type: "patch",
        id: seeded.main.id,
        changes: {
          data: {
            ...before.find((item) => item.id === seeded.main.id)!.data,
            ...screenData(changed),
          },
        },
      },
    ],
  });
  await expect(
    object(page, seeded.main.id).frameLocator("iframe").getByRole("heading", {
      name: "다른 편집에서 새로 확정한 클래스 목록",
      exact: true,
    }),
  ).toBeVisible();
  await expect(raw).toHaveValue(malformed);
  await expect(
    editor.getByRole("button", { name: "JSON 적용", exact: true }),
  ).toBeDisabled();
  await expect(editor).toContainText("다른 변경이 있습니다");
  await screenshot(page, "stale-json-preserved");
  await editor
    .getByRole("button", { name: "최신 값 불러오기", exact: true })
    .click();
  expect(JSON.parse(await raw.inputValue()).ui.elements.title.props.text).toBe(
    "다른 편집에서 새로 확정한 클래스 목록",
  );
  const latest = (await document(seeded.canvas.id)).objects;
  const badFile = Buffer.from('{"format":');
  await writeFile(
    artifactPath(`design-states-${process.pid}-invalid-import.json`),
    badFile,
    {
      flag: "wx",
    },
  );
  await panel(page)
    .getByLabel("Spec 파일 가져오기", { exact: true })
    .setInputFiles({
      name: "invalid-spec.json",
      mimeType: "application/json",
      buffer: badFile,
    });
  await expect(panel(page).getByRole("alert")).toBeVisible();
  expect((await document(seeded.canvas.id)).objects).toEqual(latest);
  await screenshot(page, "invalid-file-original-preserved");
  checks.push({
    id: "V02-JSON-recovery",
    detail: {
      malformedInputPreserved: true,
      canonicalUnchangedOnError: true,
      externalRevisionBlocksStaleApply: true,
      latestExplicitRecovery: true,
      malformedFileRejected: true,
      scope: "Invalid editor input, not persisted malformed canonical schema",
    },
  });
});

test("DP states: 고정 producer 중단·보존 초안 재열기·명시 재시도와 정본 불변", async ({
  page,
}) => {
  test.setTimeout(120000);
  const seeded = await seed("개인 fixture 중단과 복구");
  const before = (await document(seeded.canvas.id)).objects;
  await openTeam(page, owner, seeded.canvas);
  await selectScreen(page, seeded.main.id);
  await command(page, "시안 대안");
  await page
    .getByLabel("UI 생성 요청", { exact: true })
    .fill("문화센터 클래스 예약 — 중단 초안을 보존할 명시 요청");
  await page
    .getByRole("button", { name: "고정 스트림 예제", exact: true })
    .click();
  await expect(panel(page).locator(".pui-draft")).toContainText("streaming ·");
  await page
    .getByRole("button", { name: "중단·수동 인수", exact: true })
    .click();
  await expect(panel(page).locator(".pui-draft")).toContainText("canceled ·");
  const canceled = await downloadDraft(page, "canceled-draft");
  expect(canceled.source).toBe("fixture");
  expect(canceled.status).toBe("canceled");
  expect(JSON.parse(canceled.baseScreen)).toEqual(
    readScreen(before.find((item) => item.id === seeded.main.id)!),
  );
  expect((await document(seeded.canvas.id)).objects).toEqual(before);
  await screenshot(page, "fixture-canceled");
  await page.reload();
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
  await selectScreen(page, seeded.main.id);
  await command(page, "시안 대안");
  await expect(panel(page).locator(".pui-draft")).toContainText("canceled ·");
  const restored = await downloadDraft(page, "restored-canceled-draft");
  expect(restored).toEqual(canceled);
  const retry = page.getByRole("button", {
    name: "고정 스트림 예제",
    exact: true,
  });
  // The preserved draft may stop between announcing a root and receiving it.
  // Keep the incomplete result intact and explicitly retry from the document.
  const basis = page.getByLabel("UI 생성 기준", { exact: true });
  if (
    canceled.screen.ui.root &&
    !canceled.screen.ui.elements[canceled.screen.ui.root]
  ) {
    await expect(basis).toHaveValue("draft");
    await expect(
      page.getByText("미완성 초안은 생성 기준으로", { exact: false }),
    ).toBeVisible();
    await expect(retry).toBeDisabled();
  }
  await basis.selectOption("canonical");
  await expect(basis).toHaveValue("canonical");
  await expect(retry).toBeEnabled({ timeout: 5000 });
  await retry.click();
  await expect(panel(page).locator(".pui-draft")).toContainText("ready ·", {
    timeout: 15000,
  });
  const retried = await downloadDraft(page, "explicit-retry-draft");
  expect(retried.runId).not.toBe(canceled.runId);
  expect(retried.source).toBe("fixture");
  expect(retried.baseScreen).toEqual(canceled.baseScreen);
  expect((await document(seeded.canvas.id)).objects).toEqual(before);
  await screenshot(page, "fixture-explicit-retry-not-applied");
  checks.push({
    id: "V04-V05-fixture-cancel",
    detail: {
      canceledRunId: canceled.runId,
      retryRunId: retried.runId,
      canceledEvents: canceled.events.length,
      restoredExactDraft: true,
      explicitRetryOnly: true,
      canonicalUnchanged: true,
      modelCalled: false,
    },
  });
});
