import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import {
  createUiScreen,
  readScreen,
  screenData,
  type UiScreen,
} from "../src/progressiveUi";
import type { CanvasObject } from "../src/document";
import type { Auth } from "../src/api";

const repository = resolve(import.meta.dirname, "../../..");
const binary = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa-server.exe" : "wa-server",
);
const files = [
  process.platform === "win32"
    ? "target/debug/wa-server.exe"
    : "target/debug/wa-server",
  "package-lock.json",
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/uiStyleEditing.ts",
  "apps/web/src/ui-style-controls.css",
  "apps/web/src/progressiveUi.ts",
  "apps/web/src/progressivePresentation.ts",
  "apps/web/src/progressiveRenderer.tsx",
  "apps/web/src/progressive-frame.tsx",
  "apps/web/src/progressive-renderer.css",
  "apps/web/src/document.ts",
  "crates/wa-core/src/progressive_ui.rs",
  "crates/wa-core/src/ui-presentation-rules.json",
  "apps/web/tests/design-prototyping-editing.e2e.ts",
];
let service: ChildProcess | undefined;
let vite: ViteDevServer | undefined;
let apiOrigin = "",
  origin = "";
let before: Record<string, string>;
const hashes = async () =>
  Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(join(repository, file)))
          .digest("hex"),
      ]),
    ),
  );

async function port() {
  const socket = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", resolve);
  });
  const address = socket.address();
  if (!address || typeof address === "string")
    throw Error("테스트 포트를 찾지 못했습니다.");
  const value = address.port;
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return value;
}

test.beforeAll(async () => {
  before = await hashes();
  const directory = join(
    TEST_RUN_DIR,
    `design-prototyping-editing-authority-${process.pid}`,
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const apiPort = await port();
  apiOrigin = `http://127.0.0.1:${apiPort}`;
  const log = createWriteStream(join(directory, "server.log"), {
    flags: "wx",
    mode: 0o600,
  });
  service = spawn(
    binary,
    [
      "--bind",
      `127.0.0.1:${apiPort}`,
      "--data-dir",
      join(directory, "data"),
      "--web-dir",
      join(repository, "apps/web/dist"),
    ],
    { cwd: repository, stdio: ["ignore", "pipe", "pipe"] },
  );
  service.stdout!.pipe(log, { end: false });
  service.stderr!.pipe(log, { end: false });
  service.once("exit", () => log.end());
  await expect
    .poll(
      async () =>
        fetch(`${apiOrigin}/api/health`)
          .then((response) => response.status)
          .catch(() => 0),
      { timeout: 20_000 },
    )
    .toBe(200);
  vite = await createServer({
    root: join(repository, "apps/web"),
    configFile: join(repository, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: await port(),
      strictPort: true,
      hmr: false,
      watch: null,
      proxy: { "/api": { target: apiOrigin, ws: true } },
    },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
});
test.afterAll(async ({ browser }) => {
  const after = await hashes();
  await writeFile(
    artifactPath(`design-prototyping-editing-source-${process.pid}.json`),
    JSON.stringify(
      {
        recordedAt: new Date().toISOString(),
        gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: repository,
          encoding: "utf8",
        }).trim(),
        before,
        after,
        unchanged: JSON.stringify(before) === JSON.stringify(after),
        origin,
        apiOrigin,
        browser: browser.version(),
        platform: process.platform,
        storage:
          "Fresh browser contexts, one isolated self-hosted server data directory",
        client:
          "Full shipped App with Vite development modules; no replacement DocumentSession or mocked renderer",
        modelCalled: false,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  await vite?.close();
  if (service && service.exitCode === null && service.signalCode === null) {
    const child = service;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 8000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill("SIGTERM");
    });
  }
  expect(after).toEqual(before);
});

const panel = (page: Page) => page.locator(".pui-panel:visible");
const frame = (page: Page) =>
  page.getByTestId("object-ui-screen").first().frameLocator("iframe");
const saved = (page: Page) => page.locator(".save-status:visible");
async function command(page: Page, name: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(name);
  await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog).not.toBeVisible();
}
async function commit(input: Locator, value: string) {
  await input.fill(value);
  await input.press("Tab");
}
async function choose(input: Locator, value: string) {
  await input.selectOption(value);
  await input.press("Tab");
}
async function editElement(page: Page, id: string) {
  await command(page, "선택 화면 수정");
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption(id);
}
async function openDetails(page: Page, name: string) {
  const summary = panel(page).getByText(name, { exact: true });
  const details = summary.locator("..");
  if (!(await details.getAttribute("open"))) {
    if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open)))
      await summary.click();
  }
}
async function fixture(request: APIRequestContext) {
  const register = async (name: string): Promise<Auth> => {
    const response = await request.post(`${apiOrigin}/api/register`, {
      data: {
        name,
        email: `${name}-${randomUUID()}@editing.test`,
        password: "design-editing-password-123",
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const owner = await register("editing-owner"),
    peer = await register("editing-peer");
  const headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post(`${apiOrigin}/api/projects`, {
      headers,
      data: { title: "디자인 일반 편집 인수" },
    })
  ).json();
  expect(
    (
      await request.post(`${apiOrigin}/api/projects/${project.id}/members`, {
        headers,
        data: { email: peer.user.email, role: "editor" },
      })
    ).ok(),
  ).toBe(true);
  const { canvas } = await (
    await request.post(`${apiOrigin}/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "문화센터 클래스 예약" },
    })
  ).json();
  const object = createUiScreen(`screen-${randomUUID()}`);
  object.title = "문화센터 예약 시안";
  object.width = 520;
  object.height = 650;
  const initial = readScreen(object)!;
  initial.ui.elements.title.props.text = "문화센터 클래스 예약";
  initial.ui.elements.description.props = {
    text: "도예·수채화 수업을 비교하고 신청하세요.",
    muted: false,
  };
  initial.design = { colors: { foreground: "#202631" } };
  initial.interactions.reserve = {
    id: "reserve",
    elementId: "button",
    event: "press",
    action: { type: "setMockState", key: "reserved", value: true },
  };
  object.data = screenData(initial);
  const created = await request.post(
    `${apiOrigin}/api/canvases/${canvas.id}/commands`,
    {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object }],
      },
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const read = async () => {
    const response = await request.get(
      `${apiOrigin}/api/canvases/${canvas.id}`,
      { headers },
    );
    expect(response.ok()).toBe(true);
    const document = await response.json();
    return readScreen(
      (document.objects as CanvasObject[]).find(
        (value) => value.id === object.id,
      )!,
    )!;
  };
  return { owner, peer, canvas, initial, read };
}
async function open(browser: Browser, auth: Auth, canvasId: string) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await page.addInitScript(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    { ...auth, scope: "team", serverUrl: origin },
  );
  await page.goto(`${origin}/#canvas=${canvasId}`);
  await expect(saved(page)).toContainText("팀 서버에 동기화됨");
  const object = page.getByTestId("object-ui-screen").first();
  await expect(object).toBeVisible();
  await object
    .locator(".pui-canvas-hit-area")
    .click({ position: { x: 20, y: 20 } });
  await expect(object).toHaveClass(/selected/);
  return { page, context };
}

test("DP-08: 일반 제어·고급 JSON 정본·한 번 undo·초기화와 breakpoint 오류 보존", async ({
  browser,
  request,
}) => {
  test.setTimeout(150_000);
  const f = await fixture(request),
    { page, context } = await open(browser, f.owner, f.canvas.id);
  try {
    await command(page, "시안 스타일");
    await commit(page.getByLabel("화면 글자색", { exact: true }), "#174b3a");
    await expect(
      frame(page).getByText("도예·수채화 수업을 비교하고 신청하세요.", {
        exact: true,
      }),
    ).toHaveCSS("color", "rgb(23, 75, 58)");
    await editElement(page, "title");
    await commit(page.getByLabel("요소 글자색", { exact: true }), "#a33c28");
    await commit(page.getByLabel("요소 글자 크기", { exact: true }), "24");
    const heading = frame(page).getByRole("heading", {
      name: "문화센터 클래스 예약",
      exact: true,
    });
    await expect(heading).toHaveCSS("color", "rgb(163, 60, 40)");
    await expect(heading).toHaveCSS("font-size", "24px");
    await openDetails(page, "고급 요소 JSON");
    const advanced = page.getByLabel("선택 UI 요소 속성", { exact: true });
    const properties = JSON.parse(await advanced.inputValue());
    expect(properties.style).toEqual({ color: "#a33c28", fontSize: 24 });
    const invalidJson = '{"text":"적용 전 JSON 입력을 보존합니다."';
    await advanced.fill(invalidJson);
    await commit(page.getByLabel("요소 글자 크기", { exact: true }), "26");
    await expect(advanced).toHaveValue(invalidJson);
    await expect(
      page.getByRole("button", { name: "요소 속성 적용", exact: true }),
    ).toBeDisabled();
    expect((await f.read()).ui.elements.title.props.text).toBe(
      "문화센터 클래스 예약",
    );
    await advanced
      .locator("../..")
      .getByRole("button", { name: "다른 변경 불러오기", exact: true })
      .click();
    const refreshed = JSON.parse(await advanced.inputValue());
    expect(refreshed.style).toEqual({ color: "#a33c28", fontSize: 26 });
    await advanced.fill(
      JSON.stringify({
        ...refreshed,
        style: { ...refreshed.style, fontSize: 30 },
      }),
    );
    await page
      .getByRole("button", { name: "요소 속성 적용", exact: true })
      .click();
    await expect(
      page.getByLabel("요소 글자 크기", { exact: true }),
    ).toHaveValue("30");
    await expect(heading).toHaveCSS("font-size", "30px");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(heading).toHaveCSS("font-size", "26px");
    await page.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(heading).toHaveCSS("font-size", "30px");
    await page
      .getByRole("button", { name: "요소 글자 크기 기본값 복귀", exact: true })
      .click();
    await expect(heading).toHaveCSS("font-size", "28px");
    await expect(heading).toHaveCSS("color", "rgb(163, 60, 40)");
    const size = page.getByLabel("요소 글자 크기", { exact: true });
    const field = size.locator("..");
    await size.fill("9");
    await size.press("Enter");
    await expect(field).toContainText("허용 값");
    await page.getByLabel("스타일 적용 폭", { exact: true }).selectOption("md");
    await expect(size).toHaveValue("");
    await page
      .getByLabel("스타일 적용 폭", { exact: true })
      .selectOption("base");
    await expect(size).toHaveValue("9");
    await expect(field).toContainText("허용 값");
    await field
      .getByRole("button", { name: "현재 값 불러오기", exact: true })
      .click();
    await expect(size).toHaveValue("");
    await expect(heading).toHaveCSS("font-size", "28px");
    await expect
      .poll(async () => (await f.read()).ui.elements.title.props.style)
      .toEqual({ color: "#a33c28" });
    const final = await f.read();
    expect(Object.keys(final.ui.elements).sort()).toEqual(
      Object.keys(f.initial.ui.elements).sort(),
    );
    expect(final.interactions).toEqual(f.initial.interactions);
    expect(final.ui.elements.description).toEqual(
      f.initial.ui.elements.description,
    );
    await page.screenshot({
      path: artifactPath("design-prototyping-editing-json-reset.png"),
    });
    await writeFile(
      artifactPath("design-prototyping-editing-json-reset.json"),
      JSON.stringify(
        {
          initial: f.initial,
          final,
          evidence:
            "Full App input, renderer computed CSS, server canonical values, JSON/general editing and undo/redo",
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("DP-08: 실제 두 사용자의 dirty field 충돌·무관한 수정 보존·개인 undo", async ({
  browser,
  request,
}) => {
  test.setTimeout(150_000);
  const f = await fixture(request);
  const a = await open(browser, f.owner, f.canvas.id),
    b = await open(browser, f.peer, f.canvas.id);
  try {
    await editElement(a.page, "title");
    await editElement(b.page, "title");
    const mine = a.page.getByLabel("요소 글자 크기", { exact: true });
    await mine.fill("36");
    await commit(b.page.getByLabel("요소 글자 크기", { exact: true }), "42");
    await expect
      .poll(
        async () =>
          (
            (await f.read()).ui.elements.title.props.style as Record<
              string,
              unknown
            >
          ).fontSize,
      )
      .toBe(42);
    await expect(mine).toHaveValue("36");
    await expect(mine.locator("..")).toContainText("입력 중 이 값이 변경");
    await mine.press("Enter");
    await expect(mine).toHaveValue("36");
    await expect(mine.locator("..")).toContainText("입력을 보존");
    expect(
      (
        (await f.read()).ui.elements.title.props.style as Record<
          string,
          unknown
        >
      ).fontSize,
    ).toBe(42);
    await editElement(b.page, "description");
    await commit(
      b.page.getByLabel("본문 문구", { exact: true }),
      "동료가 수정한 수업 안내를 보존합니다.",
    );
    await expect(
      frame(a.page).getByText("동료가 수정한 수업 안내를 보존합니다.", {
        exact: true,
      }),
    ).toBeVisible();
    await mine
      .locator("..")
      .getByRole("button", { name: "현재 값 불러오기", exact: true })
      .click();
    await expect(mine).toHaveValue("42");
    await commit(mine, "38");
    await expect(
      frame(b.page).getByRole("heading", { name: "문화센터 클래스 예약" }),
    ).toHaveCSS("font-size", "38px");
    await a.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(
      frame(b.page).getByRole("heading", { name: "문화센터 클래스 예약" }),
    ).toHaveCSS("font-size", "42px");
    await expect
      .poll(async () => (await f.read()).ui.elements.description.props.text)
      .toBe("동료가 수정한 수업 안내를 보존합니다.");
    await expect
      .poll(
        async () =>
          (
            (await f.read()).ui.elements.title.props.style as Record<
              string,
              unknown
            >
          ).fontSize,
      )
      .toBe(42);
    const final = await f.read();
    expect(final.interactions).toEqual(f.initial.interactions);
    expect(Object.keys(final.ui.elements).sort()).toEqual(
      Object.keys(f.initial.ui.elements).sort(),
    );
    await a.page.screenshot({
      path: artifactPath("design-prototyping-editing-two-user-owner.png"),
    });
    await b.page.screenshot({
      path: artifactPath("design-prototyping-editing-two-user-peer.png"),
    });
    await writeFile(
      artifactPath("design-prototyping-editing-two-user.json"),
      JSON.stringify(
        {
          initial: f.initial,
          final,
          evidence:
            "Two distinct accounts/contexts editing same self-hosted authority through shipped full App; no role override or simulated remote mutation",
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all([a.context.close(), b.context.close()]);
  }
});

test("DP-08/09: 일반 이미지 입력·Grid·줄바꿈·너비와 실제 반응형 Play", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const f = await fixture(request),
    { page, context } = await open(browser, f.owner, f.canvas.id);
  try {
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 40;
      const drawing = canvas.getContext("2d")!;
      drawing.fillStyle = "#174b3a";
      drawing.fillRect(0, 0, 80, 40);
      drawing.fillStyle = "#f4ce67";
      drawing.fillRect(8, 8, 24, 24);
      return canvas.toDataURL("image/png");
    });
    const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
    await writeFile(
      artifactPath("design-prototyping-editing-authored-fixture.png"),
      bytes,
    );
    await command(page, "시안 스타일");
    await page.getByLabel("시안 이미지 추가", { exact: true }).setInputFiles({
      name: "문화센터-직접-작성.png",
      mimeType: "image/png",
      buffer: bytes,
    });
    await expect
      .poll(async () => Object.keys((await f.read()).images ?? {}).length)
      .toBe(1);
    await editElement(page, "layout");
    await page
      .getByLabel("추가할 UI 컴포넌트", { exact: true })
      .selectOption("Image");
    await panel(page)
      .getByRole("button", { name: "추가", exact: true })
      .click();
    const imageId = await page
      .getByLabel("UI 요소 선택", { exact: true })
      .inputValue();
    const assetId = Object.keys((await f.read()).images!)[0];
    await choose(page.getByLabel("시안 이미지 선택", { exact: true }), assetId);
    await choose(page.getByLabel("이미지 맞춤", { exact: true }), "contain");
    await commit(
      page.getByLabel("이미지 대체 설명", { exact: true }),
      "직접 작성한 문화센터 색상 도형",
    );
    await openDetails(page, "크기·간격·배치");
    await commit(page.getByLabel("요소 너비", { exact: true }), "120");
    await commit(page.getByLabel("요소 높이", { exact: true }), "60");
    const image = frame(page).getByRole("img", {
      name: "직접 작성한 문화센터 색상 도형",
      exact: true,
    });
    await expect(image).toHaveCSS("object-fit", "contain");
    await expect(image).toHaveJSProperty("naturalWidth", 80);
    await expect(image).toHaveCSS("width", "120px");
    await expect(image).toHaveCSS("height", "60px");
    await editElement(page, "layout");
    await openDetails(page, "크기·간격·배치");
    await choose(page.getByLabel("줄바꿈", { exact: true }), "wrap");
    await commit(page.getByLabel("요소 너비", { exact: true }), "100%");
    await page
      .getByLabel("추가할 UI 컴포넌트", { exact: true })
      .selectOption("Grid");
    await panel(page)
      .getByRole("button", { name: "추가", exact: true })
      .click();
    const gridId = await page
      .getByLabel("UI 요소 선택", { exact: true })
      .inputValue();
    await commit(page.getByLabel("기본 Grid 열", { exact: true }), "2");
    for (const text of ["도예 입문", "수채화 기초"]) {
      await page
        .getByLabel("UI 요소 선택", { exact: true })
        .selectOption(gridId);
      await page
        .getByLabel("추가할 UI 컴포넌트", { exact: true })
        .selectOption("Text");
      await panel(page)
        .getByRole("button", { name: "추가", exact: true })
        .click();
      await commit(page.getByLabel("본문 문구", { exact: true }), text);
    }
    await page.getByLabel("UI 요소 선택", { exact: true }).selectOption(gridId);
    await page.getByLabel("스타일 적용 폭", { exact: true }).selectOption("md");
    await openDetails(page, "크기·간격·배치");
    await commit(page.getByLabel("반응형 Grid 열", { exact: true }), "3");
    await expect(saved(page)).toContainText("팀 서버에 동기화됨");
    const authored = await f.read();
    expect(authored.ui.elements[imageId].props).toMatchObject({
      assetId,
      fit: "contain",
      alt: "직접 작성한 문화센터 색상 도형",
      style: { width: 120, height: 60 },
    });
    expect(authored.ui.elements[gridId].props).toMatchObject({
      columns: 2,
      responsive: { md: { columns: 3 } },
    });
    expect(authored.interactions).toEqual(f.initial.interactions);
    await command(page, "시안 시연");
    const player = page.getByRole("dialog", { name: "UI 프로토타입 Play" });
    const replay = player.frameLocator(".pui-player-stage iframe");
    const measurements = [];
    for (const width of [390, 768]) {
      await player
        .getByLabel("시안 너비", { exact: true })
        .selectOption(String(width));
      const grid = replay.locator(
        `[data-pui-element="${gridId}"]>fieldset>:first-child`,
      );
      await expect
        .poll(async () =>
          grid.evaluate(
            (node) =>
              getComputedStyle(node).gridTemplateColumns.split(" ").length,
          ),
        )
        .toBe(width >= 768 ? 3 : 2);
      const root = replay.locator(
        '[data-pui-element="layout"]>fieldset>:first-child',
      );
      await expect(root).toHaveCSS("flex-wrap", "wrap");
      const replayImage = replay.getByRole("img", {
        name: "직접 작성한 문화센터 색상 도형",
        exact: true,
      });
      await expect(replayImage).toHaveJSProperty("naturalWidth", 80);
      await expect(replayImage).toHaveCSS("object-fit", "contain");
      measurements.push({
        width,
        columns: await grid.evaluate(
          (node) => getComputedStyle(node).gridTemplateColumns,
        ),
        image: await replayImage.boundingBox(),
      });
      await page.screenshot({
        path: artifactPath(
          `design-prototyping-editing-responsive-${width}.png`,
        ),
      });
    }
    await player
      .getByRole("button", { name: "Play 종료", exact: true })
      .click();
    expect(await f.read()).toEqual(authored);
    await writeFile(
      artifactPath("design-prototyping-editing-image-layout.json"),
      JSON.stringify(
        {
          authored,
          fixture: {
            source:
              "Authored HTML canvas geometric pixels in this test; no remote asset",
            sha256: createHash("sha256").update(bytes).digest("hex"),
            bytes: bytes.length,
            width: 80,
            height: 40,
          },
          measurements,
          evidence:
            "General shipped controls through full App; actual isolated renderer at 390/768px; document unchanged by Play",
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});
