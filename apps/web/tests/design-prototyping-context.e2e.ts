import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
  type APIRequestContext,
  type BrowserContext,
} from "@playwright/test";
import {
  createServer as createHttpServer,
  type Server as HttpServer,
} from "node:http";
import { createServer as createTcpServer } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { TEST_RUN_DIR } from "./artifacts";
import {
  createUiScreen,
  readScreen,
  screenData,
  type UiScreen,
  type UiSpec,
} from "../src/progressiveUi";
import type { CanvasObject } from "../src/document";
import type { UiDraft } from "../src/progressiveSession";
import {
  validateUiDesignContext,
  type UiDesignContextV1,
} from "../src/uiDesignContext";
import type { UiGenerationRequestV1 } from "../src/uiGenerationContext";

const root = resolve(import.meta.dirname, "../../..");
const suffix = process.platform === "win32" ? ".exe" : "";
const serverBinary = join(root, `target/debug/wa-server${suffix}`);
const directory = join(
  TEST_RUN_DIR,
  `design-prototyping-context-${process.pid}`,
);
const sourceFiles = [
  `target/debug/wa-server${suffix}`,
  `target/debug/wa${suffix}`,
  "Cargo.lock",
  "package-lock.json",
  "apps/desktop/main.cjs",
  "apps/desktop/personal-preload.cjs",
  "apps/desktop/progressive-stream.cjs",
  "apps/web/src/App.tsx",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/UiGenerationComposer.tsx",
  "apps/web/src/UiDraftRecoveryPanel.tsx",
  "apps/web/src/uiGenerationContext.ts",
  "apps/web/src/uiGenerationPrompts.ts",
  "apps/web/src/uiDesignContext.ts",
  "apps/web/src/uiDraftApplication.ts",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/progressiveStream.ts",
  "apps/web/src/progressiveUi.ts",
  "apps/web/src/progressivePresentation.ts",
  "apps/web/src/progressiveRenderer.tsx",
  "apps/web/src/progressive-frame.tsx",
  "apps/web/src/document.ts",
  "crates/wa-core/src/ui_design_context.rs",
  "crates/wa-core/src/progressive_ui.rs",
  "crates/wa-core/src/lib.rs",
  "crates/wa-cli/src/agent.rs",
  "crates/wa-cli/src/progressive_stream.rs",
  "apps/web/tests/design-prototyping-context.e2e.ts",
];
const hash = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const sourceHashes = async () =>
  Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (file) => [
        file,
        hash(await readFile(join(root, file))),
      ]),
    ),
  );
let before: Record<string, string>;
let service: ChildProcess | undefined,
  vite: ViteDevServer | undefined,
  provider: HttpServer | undefined;
let origin = "",
  apiOrigin = "",
  providerOrigin = "";
const captured: {
  prompt: string;
  body: unknown;
  path: string;
  fixtureAuthorizationMatched: boolean;
  responseText: string;
}[] = [];
const providerKey = "LOCAL_FIXTURE_AUTH_NOT_A_REAL_CREDENTIAL";
let nextSpec: UiSpec;
let fencedResponse = false;
let finalResponse = false;
const fixedSpec = (title: string): UiSpec => ({
  root: "layout",
  elements: {
    layout: {
      type: "Stack",
      props: { direction: "vertical", padding: 24, gap: 16 },
      children: ["title", "description", "button"],
    },
    title: { type: "Heading", props: { text: title, level: 1 }, children: [] },
    description: {
      type: "Text",
      props: {
        text: "고정 응답 서버로 문맥 전달과 개인 초안만 검사합니다.",
        muted: false,
      },
      children: [],
    },
    button: {
      type: "Button",
      props: { label: "예약 확인", variant: "default" },
      children: [],
    },
  },
});
async function freePort() {
  const socket = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", resolve);
  });
  const address = socket.address();
  if (!address || typeof address === "string")
    throw Error("포트를 할당하지 못했습니다.");
  const port = address.port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}
async function stopServer(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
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
test.beforeAll(async () => {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  before = await sourceHashes();
  const port = await freePort();
  apiOrigin = `http://127.0.0.1:${port}`;
  const log = createWriteStream(join(directory, "server.log"), {
    flags: "wx",
    mode: 0o600,
  });
  service = spawn(
    serverBinary,
    [
      "--bind",
      `127.0.0.1:${port}`,
      "--data-dir",
      join(directory, "team-data"),
      "--web-dir",
      join(root, "apps/web/dist"),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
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
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      strictPort: true,
      watch: null,
      hmr: false,
      proxy: { "/api": { target: apiOrigin, ws: true } },
    },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
  nextSpec = fixedSpec("고정 응답 · 첫 번째 개인 초안");
  provider = createHttpServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const prompt = body.messages.find(
      (message: { role: string }) => message.role === "user",
    )?.content;
    const observation = {
      prompt,
      body,
      path: request.url ?? "",
      fixtureAuthorizationMatched:
        request.headers.authorization === `Bearer ${providerKey}`,
      responseText: "",
    };
    captured.push(observation);
    const spec = structuredClone(nextSpec);
    if (finalResponse) {
      observation.responseText = JSON.stringify(spec);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [
            {
              message: { content: observation.responseText },
              finish_reason: "stop",
            },
          ],
        }),
      );
      return;
    }
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    });
    const lines = [
      { op: "add", path: "/root", value: spec.root },
      ...Object.entries(spec.elements).map(([id, element]) => ({
        op: "add",
        path: `/elements/${id}`,
        value: element,
      })),
    ];
    const output = [
      ...(fencedResponse ? ["```jsonl\n"] : []),
      ...lines.map((line) => JSON.stringify(line) + "\n"),
      ...(fencedResponse ? ["```\n"] : []),
    ];
    observation.responseText = output.join("");
    for (const content of output) {
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, 35));
    }
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) =>
    provider!.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (!address || typeof address === "string")
    throw Error("고정 응답 서버 포트가 없습니다.");
  providerOrigin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async ({ browser }) => {
  const after = await sourceHashes();
  await writeFile(
    join(directory, "source.json"),
    JSON.stringify(
      {
        before,
        after,
        unchanged: JSON.stringify(before) === JSON.stringify(after),
        gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
        }).trim(),
        origin,
        apiOrigin,
        providerOrigin,
        providerKind: "Fixed local HTTP SSE response fixture; no real model",
        actualModelCalled: false,
        browser: browser.version(),
        platform: process.platform,
        recordedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(directory, "provider-requests.json"),
    JSON.stringify(captured, null, 2),
    { mode: 0o600 },
  );
  await vite?.close();
  await stopServer(service);
  if (provider)
    await new Promise<void>((resolve) => provider!.close(() => resolve()));
  expect(after).toEqual(before);
});

const panel = (page: Page) => page.locator(".pui-panel:visible");
async function command(page: Page, name: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(name);
  await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog).not.toBeVisible();
}
async function details(page: Page, name: string | RegExp) {
  const summary = panel(page)
    .locator("summary")
    .filter({ hasText: name })
    .first();
  if (
    !(await summary
      .locator("..")
      .evaluate((node) => (node as HTMLDetailsElement).open))
  )
    await summary.click();
}
async function commit(input: Locator, value: string) {
  await input.fill(value);
  await input.press("Tab");
}
async function choose(input: Locator, value: string) {
  await input.selectOption(value);
  await input.press("Tab");
}
async function rawPrompt(page: Page) {
  await details(page, /^실제 전송 요청 원문$/);
  return page.getByLabel("실제 전송 요청 원문", { exact: true }).inputValue();
}
async function browserDownload<T>(
  page: Page,
  button: Locator,
  name: string,
): Promise<T> {
  const pending = page.waitForEvent("download");
  await button.click();
  const file = await pending;
  const path = join(directory, name);
  await file.saveAs(path);
  return JSON.parse(await readFile(path, "utf8"));
}
async function electronDownload<T>(
  app: ElectronApplication,
  button: Locator,
  name: string,
): Promise<T> {
  const path = join(directory, name);
  await app.evaluate(({ BrowserWindow }, path) => {
    const window = BrowserWindow.getAllWindows().find((value) =>
      value.webContents.getURL().startsWith("http"),
    );
    if (!window) throw Error("테스트 다운로드 창이 없습니다.");
    (globalThis as any).__contextDownload = new Promise((resolve) =>
      window.webContents.session.once("will-download", (_event, item) => {
        item.setSavePath(path);
        item.once("done", (_event, state) => resolve(state));
      }),
    );
  }, path);
  await button.click();
  expect(await app.evaluate(() => (globalThis as any).__contextDownload)).toBe(
    "completed",
  );
  return JSON.parse(await readFile(path, "utf8"));
}
async function restoreElectronArchive(
  app: ElectronApplication,
  page: Page,
  runId: string,
  tag: string,
) {
  await details(page, /^보존 초안 목록$/);
  const rows = panel(page).locator(".pui-history > ul > li");
  await expect(rows.first()).toBeVisible();
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    const backup = await electronDownload<{
      alternatives: Record<string, { alternative?: { runId: string } }>;
    }>(
      app,
      row.getByRole("button", { name: "보존 초안 원문 저장", exact: true }),
      `${tag}-archive-scan-${i}.json`,
    );
    if (
      Object.values(backup.alternatives).some(
        (entry) => entry?.alternative?.runId === runId,
      )
    ) {
      await row
        .getByRole("button", { name: "초안 다시 열기", exact: true })
        .click();
      return;
    }
  }
  throw Error(`요청한 runId의 보관본을 찾지 못했습니다: ${runId}`);
}
async function addMarkdown(
  page: Page,
  name: string,
  text: string,
  count: () => Promise<number>,
) {
  await details(page, /^디자인 규칙·참조 자료/);
  await details(page, /^로컬 문서 가져오기$/);
  const before = await count();
  const path = join(directory, name);
  await writeFile(path, text, { encoding: "utf8", flag: "wx" });
  await page
    .getByLabel("디자인 문서 파일 가져오기", { exact: true })
    .setInputFiles(path);
  const preview = page.getByLabel("가져올 문서 원문", { exact: true });
  await expect(preview).toBeVisible();
  expect(await preview.inputValue()).toContain(
    text.replace(/^\ufeff/, "").split(/\r\n|\n/)[0],
  );
  expect(await count()).toBe(before);
  await panel(page)
    .locator(".ui-generation-import")
    .getByRole("button", { name: "문서 추가", exact: true })
    .click();
  await expect.poll(count).toBe(before + 1);
  expect(hash(await readFile(path))).toBe(hash(Buffer.from(text, "utf8")));
  await expect(
    page.getByRole("checkbox", {
      name: `디자인 규칙 포함: ${name}`,
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", {
      name: `참조 문서 포함: ${name}`,
      exact: true,
    }),
  ).not.toBeChecked();
}
async function review(page: Page) {
  // These C scenarios deliberately start a fresh request from the canonical screen.
  const source = page.getByLabel("UI 생성 기준", { exact: true });
  if ((await source.count()) && (await source.inputValue()) === "draft")
    await source.selectOption("canonical");
  const original = page.getByRole("button", {
    name: "정식 화면을 생성 기준으로 보기",
    exact: true,
  });
  if (await original.isVisible()) await original.click();
  await page
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "검토한 생성 요청", exact: true }),
  ).toContainText("이 내용으로 요청을 검토했습니다");
}
async function selectScreen(page: Page, id: string) {
  const object = page.locator(`[data-object-id="${id}"]`);
  await expect(object).toBeAttached();
  if (!(await object.getAttribute("class"))?.split(" ").includes("selected")) {
    const layers = page
      .locator(".flexlayout__tab_button:visible")
      .filter({ hasText: /^레이어$/ });
    if (await layers.count()) await layers.first().click();
    const row = page.locator(`[data-layer-id="${id}"]:visible`);
    if (await row.count()) await row.click();
    else
      await object
        .locator(".pui-canvas-hit-area")
        .click({ position: { x: 20, y: 20 } });
  }
  await expect(object).toHaveClass(/selected/);
}

test("C 실제 Electron: 선택 자료·정확한 전송·고정 HTTP 응답·개인 초안·새 사본·재실행 복구", async ({
  request,
}) => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "격리 Electron 명시 실행 전용",
  );
  test.setTimeout(300_000);
  const profile = join(directory, "electron-profile"),
    logs: string[] = [],
    errors: string[] = [];
  const hook = join(directory, "hide-context-window.cjs");
  await writeFile(
    hook,
    'const {app,BrowserWindow}=require("electron");BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)};app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n',
  );
  let app: ElectronApplication | undefined,
    page: Page | undefined,
    canvasId = "";
  const call = <T>(action: string, payload: unknown = {}): Promise<T> =>
    page!.evaluate(
      async ({ action, payload }) =>
        (window as any).workanythingPersonal.call(action, payload),
      { action, payload },
    );
  const document = () =>
    call<{ revision: string; objects: CanvasObject[] }>("readDocument", {
      id: canvasId,
    });
  const close = async () => {
    if (!app) return;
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
  const start = async () => {
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: origin,
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
        DP_CONTEXT_FIXTURE_KEY: providerKey,
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      args: ["-r", hook, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30_000,
    });
    app.process().stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    app.process().stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    page = await app.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1600, height: 1050 });
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  };
  try {
    await start();
    await page!
      .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
      .click();
    canvasId = await call<string>("getPersonalLastCanvas");
    await page!
      .getByRole("button", { name: "시안 만들기", exact: true })
      .first()
      .click();
    await expect(page!.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const original = (await document()).objects.find(
      (object) => object.kind === "ui-screen",
    )!;
    await command(page!, "선택 화면 수정");
    await page!
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("button");
    await command(page!, "화면 연결");
    await page!
      .getByLabel("UI 연결 동작", { exact: true })
      .selectOption("navigate");
    await page!
      .getByLabel("UI 연결 목적 화면", { exact: true })
      .selectOption(original.id);
    await page!.getByRole("button", { name: "연결 저장", exact: true }).click();
    await command(page!, "시안 스타일");
    const imagePng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    await page!.getByLabel("시안 이미지 추가", { exact: true }).setInputFiles({
      name: "개인-사진-픽셀.png",
      mimeType: "image/png",
      buffer: Buffer.from(imagePng, "base64"),
    });
    await expect
      .poll(
        async () =>
          Object.keys(
            readScreen(
              (await document()).objects.find(
                (object) => object.id === original.id,
              )!,
            )!.images ?? {},
          ).length,
      )
      .toBe(1);
    await command(page!, "시안 대안");
    const count = async () =>
      (await document()).objects.filter((object) => object.kind === "markdown")
        .length;
    const ruleText =
      "\ufeff# 문화센터 규칙\r\nRULE-SELECTED: 주요 색은 녹색, 문구는 존댓말.\r\n";
    await addMarkdown(page!, "문화센터 규칙.md", ruleText, count);
    await addMarkdown(
      page!,
      "예약 과제.md",
      "REFERENCE-SELECTED: 수업 비교 후 예약 확인을 제공하세요.",
      count,
    );
    await addMarkdown(
      page!,
      "제외할 문서.md",
      "EXCLUDED-CONTEXT-SECRET: 이 원문은 외부에 보내지 않습니다.",
      count,
    );
    expect(
      (await document()).objects.find(
        (object) => object.title === "문화센터 규칙.md",
      )!.text,
    ).toBe(ruleText);
    await page!
      .getByRole("checkbox", {
        name: "디자인 규칙 포함: 문화센터 규칙.md",
        exact: true,
      })
      .check();
    await page!
      .getByRole("checkbox", {
        name: "참조 문서 포함: 예약 과제.md",
        exact: true,
      })
      .check();
    await page!
      .getByRole("checkbox", {
        name: "참조 문서 포함: 제외할 문서.md",
        exact: true,
      })
      .check();
    await page!
      .getByRole("checkbox", {
        name: "참조 문서 포함: 제외할 문서.md",
        exact: true,
      })
      .uncheck();
    await page!
      .getByRole("checkbox", {
        name: "참조 이미지 포함: 개인-사진-픽셀.png",
        exact: true,
      })
      .check();
    await details(page!, /^디자인 요구 보완/);
    for (const [name, value] of [
      ["대상 사용자", "동네 주민"],
      ["주요 사용자 과제", "수업을 비교하고 예약하기"],
      ["플랫폼·화면 크기", "모바일 웹 390px"],
      ["원하는 분위기", "차분한 녹색 안내"],
      ["필요 화면·상태", "목록·상세·예약 완료·빈 목록"],
    ])
      await page!.getByLabel(name, { exact: true }).fill(value);
    await page!
      .getByLabel("디자인 요청 가정", { exact: true })
      .fill("실제 결제 없이 시연합니다.");
    await page!
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("문화센터 예약 시안 — 고정 HTTP 전송 검사");
    await page!
      .getByLabel("UI 생성 범위", { exact: true })
      .selectOption("new-screen");
    const desktop = JSON.parse(
      await readFile(join(profile, "desktop.json"), "utf8"),
    );
    const ownerOrigin = `http://127.0.0.1:${desktop.localPort}`;
    const fixtureProfile = {
      id: "context-fixed-http",
      label: "고정 HTTP 출력 · 모델 아님",
      model: "fixed-context-fixture",
      transport: "local-http",
      endpoint: `${providerOrigin}/PRIVATE-PROFILE-ENDPOINT/chat/completions`,
      keyEnv: "DP_CONTEXT_FIXTURE_KEY",
      maxTokens: 512,
      timeoutSeconds: 30,
      source: {
        privateMarker: "PRIVATE-PROFILE-SOURCE-SECRET",
        localPath: "/private/context-profile-path",
      },
    };
    await writeFile(
      join(profile, "agents.json"),
      JSON.stringify({
        adapters: {
          [JSON.stringify([ownerOrigin, "agent", fixtureProfile.id])]:
            fixtureProfile,
        },
      }),
      { mode: 0o600 },
    );
    await page!
      .getByRole("button", { name: "모델 목록 새로고침", exact: true })
      .click();
    await expect(page!.getByLabel("UI 생성 모델", { exact: true })).toHaveValue(
      "",
    );
    await page!
      .getByLabel("UI 생성 모델", { exact: true })
      .selectOption(fixtureProfile.id);
    await review(page!);
    const reviewed = await rawPrompt(page!);
    expect(captured).toHaveLength(0);
    expect(reviewed).toContain("RULE-SELECTED");
    expect(reviewed).toContain("REFERENCE-SELECTED");
    for (const secret of [
      "EXCLUDED-CONTEXT-SECRET",
      "PRIVATE-PROFILE-ENDPOINT",
      "PRIVATE-PROFILE-SOURCE-SECRET",
      "/private/context-profile-path",
      providerKey,
      "DP_CONTEXT_FIXTURE_KEY",
      "data:image/",
      imagePng,
    ])
      expect(reviewed).not.toContain(secret);
    const reviewFile = await electronDownload<any>(
      app!,
      page!.getByRole("button", { name: "검토한 요청 저장", exact: true }),
      "reviewed-request.json",
    );
    expect(reviewFile.format).toBe("workanything.ui-generation-export.v1");
    expect(Object.keys(reviewFile).sort()).toEqual([
      "bytes",
      "format",
      "payload",
      "prompt",
    ]);
    expect(reviewFile.prompt).toBe(reviewed);
    expect(reviewFile.bytes).toBe(Buffer.byteLength(reviewed, "utf8"));
    expect(reviewFile).not.toHaveProperty("request");
    expect(JSON.stringify(reviewFile)).not.toContain("EXCLUDED-CONTEXT-SECRET");
    expect(JSON.stringify(reviewFile)).not.toContain(imagePng);
    await page!
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("검토 후 바뀐 요청");
    await expect(
      page!.getByRole("region", { name: "검토한 생성 요청", exact: true }),
    ).toContainText("검토 이후");
    expect(await rawPrompt(page!)).toBe(reviewed);
    expect(captured).toHaveLength(0);
    await page!
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("문화센터 예약 시안 — 고정 HTTP 전송 검사");
    await review(page!);
    const sent = await rawPrompt(page!),
      canonical = await document();
    await page!
      .getByRole("button", { name: "선택한 모델로 생성", exact: true })
      .click();
    await expect.poll(() => captured.length).toBe(1);
    expect(captured[0].prompt).toBe(sent);
    expect(captured[0].fixtureAuthorizationMatched).toBe(true);
    for (const secret of [
      "EXCLUDED-CONTEXT-SECRET",
      "PRIVATE-PROFILE-ENDPOINT",
      "PRIVATE-PROFILE-SOURCE-SECRET",
      "/private/context-profile-path",
      providerKey,
      "DP_CONTEXT_FIXTURE_KEY",
      imagePng,
    ])
      expect(JSON.stringify(captured[0].body)).not.toContain(secret);
    await expect(panel(page!).locator(".pui-draft")).toContainText("ready");
    expect((await document()).objects).toEqual(canonical.objects);
    const firstDraft = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "first-private-draft.json",
    );
    expect(firstDraft.request?.target.scope).toBe("new-screen");
    expect(firstDraft.request?.proposedDesignContext).toBeTruthy();
    expect(JSON.stringify(firstDraft.request?.references)).toContain(
      "EXCLUDED-CONTEXT-SECRET",
    );
    expect(JSON.stringify(firstDraft.request?.base.screen.images)).toContain(
      imagePng,
    );
    await page!
      .getByRole("button", { name: "새 화면 사본으로 보존", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await document()).objects.filter(
            (object) => object.kind === "ui-screen",
          ).length,
      )
      .toBe(2);
    const adopted = await document();
    const copy = adopted.objects.find(
      (object) => object.kind === "ui-screen" && object.id !== original.id,
    )!;
    expect(adopted.objects.find((object) => object.id === original.id)).toEqual(
      canonical.objects.find((object) => object.id === original.id),
    );
    const copiedScreen = readScreen(copy)!,
      sourceScreen = readScreen(
        canonical.objects.find((object) => object.id === original.id)!,
      )!;
    expect(copiedScreen.screenId).not.toBe(sourceScreen.screenId);
    expect(Object.keys(sourceScreen.interactions)).toHaveLength(1);
    expect(Object.keys(copiedScreen.interactions)).toHaveLength(1);
    expect(
      Object.keys(copiedScreen.interactions).every(
        (id) => !Object.hasOwn(sourceScreen.interactions, id),
      ),
    ).toBe(true);
    expect(
      Object.keys(copiedScreen.images ?? {}).every(
        (id) => !Object.hasOwn(sourceScreen.images ?? {}, id),
      ),
    ).toBe(true);
    expect(
      Object.keys(copiedScreen.ui.elements).every(
        (id) => !Object.hasOwn(firstDraft.screen.ui.elements, id),
      ),
    ).toBe(true);
    expect(
      Object.values(copiedScreen.interactions).every(
        (interaction) =>
          interaction.action.type !== "navigate" ||
          interaction.action.screenId === copiedScreen.screenId,
      ),
    ).toBe(true);
    expect(validateUiDesignContext(copy.data.designContext)).toEqual([]);
    expect(
      Object.values((copy.data.designContext as UiDesignContextV1).rules)[0]
        .text,
    ).toBe(ruleText);
    const authToken = (
      await readFile(join(profile, "personal-owner.key"), "utf8")
    ).trim();
    const authoritative = await request.get(
      `${ownerOrigin}/api/canvases/${canvasId}`,
      { headers: { Authorization: `Bearer ${authToken}` } },
    );
    expect(authoritative.ok()).toBe(true);
    const metadataBase = await authoritative.json();
    const invalidData = structuredClone(copy.data);
    (invalidData.designContext as UiDesignContextV1).rules[
      Object.keys((invalidData.designContext as UiDesignContextV1).rules)[0]
    ].sha256 = "0".repeat(64);
    const invalid = await request.post(
      `${ownerOrigin}/api/canvases/${canvasId}/commands`,
      {
        headers: { Authorization: `Bearer ${authToken}` },
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: metadataBase.revision,
          operations: [
            { type: "patch", id: copy.id, changes: { data: invalidData } },
          ],
        },
      },
    );
    expect(invalid.ok()).toBe(false);
    expect([400, 422]).toContain(invalid.status());
    expect(await invalid.text()).toMatch(/SHA-256|디자인 규칙/);
    expect((await document()).objects).toEqual(adopted.objects);
    await selectScreen(page!, original.id);
    await command(page!, "시안 대안");
    await expect(page!.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
      "문화센터 예약 시안 — 고정 HTTP 전송 검사",
    );
    await page!
      .getByLabel("UI 생성 범위", { exact: true })
      .selectOption("screen");
    nextSpec = fixedSpec("고정 응답 · 두 번째 개인 초안");
    fencedResponse = true;
    await review(page!);
    await page!
      .getByRole("button", { name: "선택한 모델로 생성", exact: true })
      .click();
    await expect.poll(() => captured.length).toBe(2);
    await expect(panel(page!).locator(".pui-draft")).toContainText("ready");
    const secondDraft = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "second-private-draft.json",
    );
    expect(secondDraft.runId).not.toBe(firstDraft.runId);
    expect(secondDraft.manualInteractions).toBeUndefined();
    expect(captured[1].responseText.startsWith("```jsonl\n")).toBe(true);
    expect(secondDraft.rawOutput?.text).toBe(captured[1].responseText);
    expect(secondDraft.screen.ui.elements.title.props.text).toBe(
      "고정 응답 · 두 번째 개인 초안",
    );
    finalResponse = true;
    nextSpec = fixedSpec("고정 응답 · 협상된 완성본");
    await review(page!);
    await page!.evaluate(() => {
      (window as any).__contextFinalFrames = [];
      window.addEventListener("workanything:ui-rendered", (event) => {
        const detail = (event as CustomEvent).detail;
        (window as any).__contextFinalFrames.push({
          runId: detail.runId,
          elements: detail.elements,
        });
      });
    });
    await page!
      .getByRole("button", { name: "선택한 모델로 생성", exact: true })
      .click();
    await expect.poll(() => captured.length).toBe(3);
    await expect(panel(page!).locator(".pui-draft")).toContainText("ready");
    const thirdDraft = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "negotiated-final-private-draft.json",
    );
    expect(thirdDraft.request?.connection.capability).toBe("patch-stream");
    expect(thirdDraft.capability).toBe("final-only");
    expect(thirdDraft.status).toBe("ready");
    expect(thirdDraft.rawOutput?.text).toBe(captured[2].responseText);
    expect(thirdDraft.events).toHaveLength(1);
    await expect
      .poll(async () =>
        page!.evaluate(
          (runId) =>
            (window as any).__contextFinalFrames.filter(
              (entry: { runId: string }) => entry.runId === runId,
            ).length,
          thirdDraft.runId,
        ),
      )
      .toBeGreaterThan(0);
    const finalFrames = await page!.evaluate(
      (runId) =>
        (window as any).__contextFinalFrames.filter(
          (entry: { runId: string }) => entry.runId === runId,
        ),
      thirdDraft.runId,
    );
    expect(
      finalFrames.every((entry: { elements: number }) => entry.elements === 4),
    ).toBe(true);
    await writeFile(
      join(directory, "negotiated-final-frames.json"),
      JSON.stringify(finalFrames, null, 2),
    );
    await details(page!, /^보존 초안 목록$/);
    await expect(
      panel(page!)
        .getByRole("button", { name: "초안 다시 열기", exact: true })
        .first(),
    ).toBeVisible();
    await panel(page!)
      .getByRole("button", { name: "초안 다시 열기", exact: true })
      .first()
      .click();
    const restored = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "restored-private-draft.json",
    );
    expect(restored.runId).toBe(firstDraft.runId);
    expect(restored.request).toEqual(firstDraft.request);
    await expect(page!.getByLabel("UI 생성 범위", { exact: true })).toHaveValue(
      "screen",
    );
    const canvasTitle = (
      await page!.locator(".canvas-title:visible").innerText()
    ).trim();
    await page!.screenshot({
      path: join(directory, "electron-context-private-archive.png"),
    });
    await close();
    await start();
    await page!
      .locator(".personal-recent-grid")
      .getByRole("button", { name: canvasTitle, exact: true })
      .click();
    await selectScreen(page!, original.id);
    await command(page!, "시안 대안");
    await expect(page!.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
      "문화센터 예약 시안 — 고정 HTTP 전송 검사",
    );
    const reopened = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "reopened-private-draft.json",
    );
    expect(reopened.runId).toBe(firstDraft.runId);
    expect(reopened.request).toEqual(firstDraft.request);
    await expect(page!.getByLabel("UI 생성 범위", { exact: true })).toHaveValue(
      "screen",
    );
    expect(captured).toHaveLength(3);
    await page!
      .getByRole("button", { name: "모델 목록 새로고침", exact: true })
      .click();
    await page!
      .getByLabel("UI 생성 모델", { exact: true })
      .selectOption(fixtureProfile.id);
    await review(page!);
    const beforeProfileChange = await document();
    await writeFile(
      join(profile, "agents.json"),
      JSON.stringify({
        adapters: {
          [JSON.stringify([ownerOrigin, "agent", fixtureProfile.id])]: {
            ...fixtureProfile,
            model: "fixed-profile-changed-after-review",
          },
        },
      }),
      { mode: 0o600 },
    );
    await page!
      .getByRole("button", { name: "선택한 모델로 생성", exact: true })
      .click();
    await expect(panel(page!)).toContainText(/검토.*변경|프로필.*변경/);
    expect(captured).toHaveLength(3);
    expect((await document()).objects).toEqual(beforeProfileChange.objects);
    await page!.screenshot({
      path: join(directory, "electron-profile-changed-after-review.png"),
    });
    await restoreElectronArchive(
      app!,
      page!,
      thirdDraft.runId,
      "negotiated-final",
    );
    await expect(
      page!
        .locator(`[data-object-id="${original.id}"]`)
        .frameLocator("iframe")
        .getByRole("heading", {
          name: "고정 응답 · 협상된 완성본",
          exact: true,
        }),
    ).toBeVisible();
    const finalRestored = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "reloaded-negotiated-final-draft.json",
    );
    expect(finalRestored.runId).toBe(thirdDraft.runId);
    expect(finalRestored.capability).toBe("final-only");
    expect(finalRestored.request?.connection.capability).toBe("patch-stream");
    expect(finalRestored.rawOutput).toEqual(thirdDraft.rawOutput);
    await restoreElectronArchive(app!, page!, secondDraft.runId, "manual");
    await expect(
      page!
        .locator(`[data-object-id="${original.id}"]`)
        .frameLocator("iframe")
        .getByRole("heading", {
          name: "고정 응답 · 두 번째 개인 초안",
          exact: true,
        }),
    ).toBeVisible();
    await command(page!, "선택 화면 수정");
    await page!
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("button");
    await command(page!, "화면 연결");
    await panel(page!)
      .getByRole("button", { name: "button 연결 삭제", exact: true })
      .click();
    const manual = await electronDownload<UiDraft>(
      app!,
      page!.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "manually-unlinked-private-draft.json",
    );
    expect(manual.runId).toBe(secondDraft.runId);
    expect(manual.manualInteractions).toBe(true);
    expect(manual.screen.interactions).toEqual({});
    const beforeManualApply = await document();
    expect(
      Object.keys(
        readScreen(
          beforeManualApply.objects.find((value) => value.id === original.id)!,
        )!.interactions,
      ),
    ).toHaveLength(1);
    await page!
      .getByRole("button", { name: "검토한 초안 적용", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          Object.keys(
            readScreen(
              (await document()).objects.find(
                (value) => value.id === original.id,
              )!,
            )!.interactions,
          ).length,
      )
      .toBe(0);
    await page!.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () =>
        (await document()).objects.find((value) => value.id === original.id),
      )
      .toEqual(
        beforeManualApply.objects.find((value) => value.id === original.id),
      );
    expect(
      (await document()).objects.find((value) => value.id === copy.id),
    ).toEqual(copy);
    expect(captured).toHaveLength(3);
    expect(errors).toEqual([]);
    await writeFile(
      join(directory, "electron-result.json"),
      JSON.stringify(
        {
          result: "pass",
          providerKind: "Fixed local SSE, not a model quality result",
          ownerOrigin,
          canvasId,
          initial: canonical,
          adopted,
          firstDraftRun: firstDraft.runId,
          restoredRun: restored.runId,
          reviewExport: reviewFile,
          metadataRejectionStatus: invalid.status(),
          modelCalled: false,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    if (page) {
      await page
        .screenshot({ path: join(directory, "electron-failure.png") })
        .catch(() => {});
      await writeFile(
        join(directory, "electron-failure.html"),
        await page.content().catch(() => ""),
      );
    }
    throw error;
  } finally {
    await close();
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});

test("C 실제 팀 웹: 외부 파일은 개인 초안·연결 보존·peer/권한/삭제 충돌과 명시 복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const register = async (name: string) => {
    const response = await request.post(`${apiOrigin}/api/register`, {
      data: {
        name,
        email: `${name}-${randomUUID()}@context.test`,
        password: "context-tests-password-123",
      },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const owner = await register("context-owner"),
    peer = await register("context-peer"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post(`${apiOrigin}/api/projects`, {
      headers,
      data: { title: "문맥·초안 팀 인수" },
    })
  ).json();
  const member = async (role: string) => {
    const response = await request.post(
      `${apiOrigin}/api/projects/${project.id}/members`,
      { headers, data: { email: peer.user.email, role } },
    );
    expect(response.ok()).toBe(true);
  };
  await member("editor");
  const { canvas } = await (
    await request.post(`${apiOrigin}/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "개인 파일 초안 경계" },
    })
  ).json();
  const source = createUiScreen("context-source"),
    sourceUi = readScreen(source)!;
  source.title = "팀 문화센터 시안";
  sourceUi.interactions.go = {
    id: "go",
    elementId: "button",
    event: "press",
    action: { type: "navigate", screenId: source.id },
  };
  source.data = screenData(sourceUi);
  const rule = {
    ...createUiScreen("context-rule"),
    kind: "markdown",
    title: "팀 규칙",
    text: "# 팀 규칙\n화면 문구는 존댓말로 통일합니다.",
    data: {},
  };
  const read = async () => {
    const response = await request.get(
      `${apiOrigin}/api/canvases/${canvas.id}`,
      { headers },
    );
    expect(response.ok()).toBe(true);
    return response.json() as Promise<{
      revision: string;
      objects: CanvasObject[];
    }>;
  };
  const send = async (operations: unknown[]) => {
    const response = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: (await read()).revision,
          operations,
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
  };
  await send([
    { type: "create", object: source },
    { type: "create", object: rule },
  ]);
  const contexts: BrowserContext[] = [],
    pages: Page[] = [];
  try {
    for (const auth of [owner, peer]) {
      const context = await browser.newContext({
        viewport: { width: 1600, height: 1050 },
      });
      contexts.push(context);
      const page = await context.newPage();
      pages.push(page);
      await page.addInitScript(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        { ...auth, scope: "team", serverUrl: origin },
      );
      await page.goto(`${origin}/#canvas=${canvas.id}`);
      await expect(page.locator(".save-status:visible")).toContainText(
        "팀 서버에 동기화됨",
      );
      await selectScreen(page, source.id);
    }
    const [other, page] = pages,
      callsBefore = captured.length;
    await command(page, "시안 대안");
    await page
      .getByLabel("UI 생성 범위", { exact: true })
      .selectOption("screen");
    await page
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("팀 문서를 지키는 외부 파일 초안");
    await details(page, /^디자인 규칙·참조 자료/);
    await page
      .getByRole("checkbox", { name: "디자인 규칙 포함: 팀 규칙", exact: true })
      .check();
    await review(page);
    const original = await read(),
      output = fixedSpec("외부 파일 · 첫 초안");
    await details(page, /^외부 도구의 요청·결과$/);
    await page
      .getByLabel("외부 UI 완성본 가져오기", { exact: true })
      .setInputFiles({
        name: "external-ui.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(output)),
      });
    await expect(panel(page).locator(".pui-draft")).toContainText("ready");
    expect((await read()).objects).toEqual(original.objects);
    expect(captured.length).toBe(callsBefore);
    const draft = await browserDownload<UiDraft>(
      page,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "team-file-private-draft.json",
    );
    expect(draft.source).toBe("file");
    expect(draft.request?.connection.source).toBe("file");
    await page
      .getByRole("button", { name: "검토한 초안 적용", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          readScreen(
            (await read()).objects.find((object) => object.id === source.id)!,
          )!.ui.elements.title.props.text,
      )
      .toBe("외부 파일 · 첫 초안");
    const applied = await read(),
      currentSource = applied.objects.find(
        (object) => object.id === source.id,
      )!;
    expect(readScreen(currentSource)!.interactions).toEqual(
      sourceUi.interactions,
    );
    expect(validateUiDesignContext(currentSource.data.designContext)).toEqual(
      [],
    );
    const appliedRules = currentSource.data.designContext as UiDesignContextV1;
    expect(Object.keys(appliedRules.rules)).toEqual([rule.id]);
    expect(appliedRules.rules[rule.id].text).toBe(rule.text);
    expect(appliedRules.rules[rule.id].sha256).toBe(
      hash(Buffer.from(rule.text, "utf8")),
    );
    await command(page, "시안 대안");
    await review(page);
    await page
      .getByLabel("외부 UI 완성본 가져오기", { exact: true })
      .setInputFiles({
        name: "conflicting-ui.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(fixedSpec("외부 파일 · 충돌 초안"))),
      });
    await expect(panel(page).locator(".pui-draft")).toContainText("ready");
    const conflictDraft = await browserDownload<UiDraft>(
      page,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "team-conflict-private-draft.json",
    );
    await page.reload();
    await selectScreen(page, source.id);
    await command(page, "시안 대안");
    await expect(page.getByLabel("UI 생성 요청", { exact: true })).toHaveValue(
      "팀 문서를 지키는 외부 파일 초안",
    );
    const reloaded = await browserDownload<UiDraft>(
      page,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "team-reloaded-private-draft.json",
    );
    expect(reloaded.request).toEqual(conflictDraft.request);
    expect(reloaded.runId).toBe(conflictDraft.runId);
    await command(other, "선택 화면 수정");
    await other
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("description");
    await commit(
      other.getByLabel("본문 문구", { exact: true }),
      "다른 참여자의 후속 문구는 보존되어야 합니다.",
    );
    const staleApply = page.getByRole("button", {
      name: "검토한 초안 적용",
      exact: true,
    });
    if (await staleApply.isEnabled()) await staleApply.click();
    await expect(panel(page)).toContainText(/기준.*변경|화면.*변경|후속 변경/);
    expect(
      readScreen(
        (await read()).objects.find((object) => object.id === source.id)!,
      )!.ui.elements.title.props.text,
    ).toBe("외부 파일 · 첫 초안");
    await member("viewer");
    await expect(
      page.getByLabel("UI 생성 요청", { exact: true }),
    ).toBeDisabled();
    const denied = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers: { Authorization: `Bearer ${peer.token}` },
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            {
              type: "patch",
              id: source.id,
              changes: {
                data: (await read()).objects.find(
                  (object) => object.id === source.id,
                )!.data,
              },
            },
          ],
        },
      },
    );
    expect(denied.status()).toBe(403);
    const afterRevocation = await browserDownload<UiDraft>(
      page,
      page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
      "team-revoked-private-draft.json",
    );
    expect(afterRevocation.runId).toBe(conflictDraft.runId);
    await member("editor");
    await expect(
      page.getByLabel("UI 생성 요청", { exact: true }),
    ).toBeEnabled();
    await send([{ type: "delete", id: source.id }]);
    await expect(page.locator(`[data-object-id="${source.id}"]`)).toHaveCount(
      0,
    );
    const recovery = page
      .locator("details")
      .filter({
        has: page.locator("summary", { hasText: /^이 문서의 개인 시안 초안$/ }),
      })
      .first();
    if (!(await recovery.evaluate((node) => (node as HTMLDetailsElement).open)))
      await recovery.locator("summary").first().click();
    const recoveryTarget = recovery.locator(
      `[data-ui-recovery-target="${source.id}"]`,
    );
    await expect(recoveryTarget).toBeVisible();
    if (
      !(await recoveryTarget.evaluate(
        (node) => (node as HTMLDetailsElement).open,
      ))
    )
      await recoveryTarget.locator("summary").first().click();
    const activeRecovery = recoveryTarget.locator(
      `[data-ui-recovery-candidate="active:${conflictDraft.runId}"]`,
    );
    await activeRecovery
      .getByRole("button", { name: "새 화면으로 복구", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter((object) => object.kind === "ui-screen")
            .length,
      )
      .toBe(1);
    const recovered = await read(),
      screen = recovered.objects.find((object) => object.kind === "ui-screen")!;
    expect(screen.id).not.toBe(source.id);
    expect(recovered.objects.some((object) => object.id === source.id)).toBe(
      false,
    );
    expect(
      Object.values(readScreen(screen)!.ui.elements).some(
        (element) => element.props.text === "외부 파일 · 충돌 초안",
      ),
    ).toBe(true);
    expect(validateUiDesignContext(screen.data.designContext)).toEqual([]);
    expect(screen.data.designContext).toEqual(
      conflictDraft.request?.proposedDesignContext,
    );
    expect(captured.length).toBe(callsBefore);
    await page.screenshot({
      path: join(directory, "team-orphan-explicit-recovery.png"),
    });
    await selectScreen(page, screen.id);
    await command(page, "시안 대안");
    await page
      .getByLabel("UI 생성 범위", { exact: true })
      .selectOption("screen");
    await page
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("기존 연결 출발 ID가 빠진 외부 파일은 원본에 적용하지 않습니다.");
    await review(page);
    const missingButton = fixedSpec("연결 출발 요소가 없는 초안");
    await details(page, /^외부 도구의 요청·결과$/);
    delete missingButton.elements.button;
    missingButton.elements.layout.children =
      missingButton.elements.layout.children.filter((id) => id !== "button");
    await page
      .getByLabel("외부 UI 완성본 가져오기", { exact: true })
      .setInputFiles({
        name: "missing-linked-element.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(missingButton)),
      });
    await expect(
      panel(page)
        .locator(".field-error")
        .filter({ hasText: /출발.*요소|유효하지|기존 연결/ })
        .first(),
    ).toBeVisible();
    const missingLinkApply = page.getByRole("button", {
      name: "검토한 초안 적용",
      exact: true,
    });
    if (
      (await missingLinkApply.count()) &&
      (await missingLinkApply.isEnabled())
    )
      await missingLinkApply.click();
    expect((await read()).objects).toEqual(recovered.objects);
    await page.screenshot({
      path: join(directory, "team-missing-linked-element-blocked.png"),
    });
    await writeFile(
      join(directory, "team-result.json"),
      JSON.stringify(
        {
          result: "pass",
          original,
          applied,
          recovered,
          draftRunId: conflictDraft.runId,
          recoveredIntoNewId: screen.id,
          permissionStatus: denied.status(),
          actualModelCalled: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
