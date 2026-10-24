import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as tcpServer } from "node:net";
import { createServer as httpServer, type Server } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { copyFile, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createIdeHost } from "../../ide-host/main.mjs";
import { TEST_RUN_DIR } from "./artifacts";
import type { CanvasObject } from "../src/document";

const repository = resolve(import.meta.dirname, "../../..");
const token = "native-ui-test-".repeat(5);
const hash = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
async function freePort() {
  const server = tcpServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}
async function personal<T = any>(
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
async function device<T = any>(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  return personal(page, "deviceRequest", { path, method, body });
}
function object(kind: string, title: string): CanvasObject {
  return {
    id: randomUUID(),
    kind,
    title,
    x: 30,
    y: 20,
    width: 740,
    height: 680,
    z: 1,
    color: "#fff",
    text: "",
    data: {},
    contentVersion: 1,
  };
}
async function seed(page: Page) {
  const workspace = await personal(page, "ensurePersonalWorkspace"),
    canvasId = workspace.canvases[0].id;
  const binary = await personal(page, "putPersonalAsset", {
    canvasId,
    name: "native-icon.svg",
    mime: "image/svg+xml",
    base64: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#f4c661"/></svg>',
    ).toString("base64"),
  });
  const project = object("ide-project", "원본 프로젝트"),
    html = object("ide-file", "index.html"),
    js = object("ide-file", "src/main.js"),
    data = object("ide-file", "data/config.json"),
    asset = object("ide-file", "assets/icon.svg"),
    runtime = object("ide-view", "실제 CanvasView 실행");
  project.x = 1600;
  project.data.ide = {
    namespace: "workanything.ide-project.v1",
    version: 1,
    source: "managed",
    entries: { main: { id: "main", fileId: html.id, profileId: "static" } },
    profiles: { static: { id: "static", kind: "web-static", version: 1 } },
  };
  html.text =
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>body{margin:16px;background:#193b35;color:#fcf9e9;font:18px/1.5 system-ui}h1{font-size:22px;line-height:1.3;margin:0}p{margin:8px 0}.row{display:flex;gap:12px;align-items:center}label{display:flex;gap:8px;align-items:center}input{width:180px}input,button{font:16px system-ui;padding:6px}img{width:24px;height:24px;vertical-align:middle}</style></head><body><h1><img src="./assets/icon.svg" alt="프로젝트 자산"> 개인 기기 화면</h1><p id="price">가격 준비 중</p><div class="row"><label>메모<input id="note" aria-label="프로젝트 메모"></label><button id="increment">증가</button></div><p id="echo">입력 비어 있음</p><p id="count">횟수 0</p><script type="module" src="./src/main.js"></script></body></html>';
  js.text =
    "const config=await(await fetch(new URL('../data/config.json',import.meta.url))).json();document.querySelector('#price').textContent='가격 '+config.price;let count=0;document.querySelector('#increment').onclick=()=>document.querySelector('#count').textContent='횟수 '+(++count);document.querySelector('#note').oninput=e=>document.querySelector('#echo').textContent='입력 '+e.target.value;window.nativeProbe={getCount:()=>count};";
  data.text = '{"price":1000}';
  for (const [file, path, mime] of [
    [html, "index.html", "text/html"],
    [js, "src/main.js", "text/javascript"],
    [data, "data/config.json", "application/json"],
  ] as const)
    file.data.ideFile = {
      namespace: "workanything.ide-file.v1",
      projectId: project.id,
      path,
      mediaType: mime,
      encoding: "utf-8",
    };
  asset.data.ideFile = {
    namespace: "workanything.ide-file.v1",
    projectId: project.id,
    path: "assets/icon.svg",
    mediaType: "image/svg+xml",
    encoding: "binary",
    assetRef: binary.url,
  };
  runtime.data.ideView = {
    namespace: "workanything.ide-view.v1",
    projectId: project.id,
    targetId: "main",
    view: "runtime",
  };
  const doc = await personal(page, "readDocument", { id: canvasId });
  await personal(page, "command", {
    id: canvasId,
    command: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      expectedRevision: doc.revision,
      operations: [project, html, js, data, asset, runtime].map((object) => ({
        type: "create",
        object,
      })),
    },
  });
  return {
    canvasId,
    projectId: project.id,
    runtimeId: runtime.id,
    dataId: data.id,
    jsId: js.id,
    originalJs: js.text,
    binaryRef: binary.url,
  };
}
async function textChange(
  page: Page,
  canvasId: string,
  id: string,
  text: string,
) {
  const doc = await personal(page, "readDocument", { id: canvasId });
  const file = doc.objects.find((item: any) => item.id === id);
  await personal(page, "command", {
    id: canvasId,
    command: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      expectedRevision: doc.revision,
      operations: [
        ...(file.text.length
          ? [{ type: "textDelete", id, index: 0, length: file.text.length }]
          : []),
        { type: "textInsert", id, index: 0, text },
      ],
    },
  });
}

test("실제 CanvasView·Electron 기기 승인·native 화면·입력·PNG/당시 ZIP·watch·종료", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron/Chromium 기기 경로는 명시 실행합니다.",
  );
  test.setTimeout(240_000);
  const directory = join(TEST_RUN_DIR, "canvas-ide-device");
  await mkdir(directory, { recursive: true });
  const frozen = join(directory, "bin");
  await mkdir(frozen);
  const serverBinary = join(
      frozen,
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    ),
    cliBinary = join(frozen, process.platform === "win32" ? "wa.exe" : "wa");
  await copyFile(
    join(
      repository,
      "target/debug",
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    ),
    serverBinary,
  );
  await copyFile(
    join(
      repository,
      "target/debug",
      process.platform === "win32" ? "wa.exe" : "wa",
    ),
    cliBinary,
  );
  await chmod(serverBinary, 0o700);
  await chmod(cliBinary, 0o700);
  const binaryHashes = {
    server: await hash(serverBinary),
    cli: await hash(cliBinary),
  };
  const paths = [
    "apps/web/src/CanvasIdeRuntime.tsx",
    "apps/web/src/BrowserPanel.tsx",
    "apps/web/src/CanvasView.tsx",
    "apps/desktop/main.cjs",
    "apps/desktop/gateway.cjs",
    "apps/desktop/personal-preload.cjs",
    "apps/ide-host/main.mjs",
    "crates/wa-server/src/content_host.rs",
    "crates/wa-server/src/live_browser.rs",
    "crates/wa-server/src/device.rs",
  ];
  const sourceHashes = Object.fromEntries(
    await Promise.all(
      paths.map(async (path) => [path, await hash(join(repository, path))]),
    ),
  );
  const hook = join(directory, "frozen-development.cjs");
  await writeFile(
    hook,
    `const Module=require('node:module'),load=Module._load;
Module._load=function(request,parent,...rest){const value=load.call(this,request,parent,...rest);if(request==='./development.cjs'&&parent?.filename.endsWith('/apps/desktop/main.cjs'))return{...value,desktopDevelopment(...args){const result=value.desktopDevelopment(...args);return result?{...result,server:${JSON.stringify(serverBinary)},cli:${JSON.stringify(cliBinary)}}:result}};return value};
\n`,
    { flag: "wx" },
  );
  let vite: ViteDevServer | undefined,
    host: Server | undefined,
    ordinary: Server | undefined,
    electron: ElectronApplication | undefined;
  const logs: string[] = [],
    errors: string[] = [],
    origins: unknown[] = [];
  try {
    const port = await freePort(),
      hostPort = await freePort(),
      hostOrigin = `http://localhost:${hostPort}`;
    vite = await createServer({
      root: join(repository, "apps/web"),
      cacheDir: join(directory, "vite"),
      server: { host: "127.0.0.1", port, hmr: false, strictPort: true },
    });
    await vite.listen();
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: `http://127.0.0.1:${port}`,
        WA_DESKTOP_DEV_PROFILE: join(directory, "profile"),
        WA_DESKTOP_TEST_MODE: "1",
        WA_IDE_HOST_ORIGIN: hostOrigin,
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: ["-r", hook, join(repository, "apps/desktop")],
      cwd: repository,
      env,
      timeout: 30_000,
    });
    electron
      .process()
      .stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    electron
      .process()
      .stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    const page = await electron.firstWindow();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await electron.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().startsWith("http://127.0.0.1"),
      )!;
      (globalThis as any).nativeWindowSignals = [];
      const recordEvent = (event: string) => {
        (globalThis as any).nativeWindowSignals.push({
          event,
          visible: window.isVisible(),
          minimized: window.isMinimized(),
        });
      };
      window.on("hide", () => recordEvent("hide"));
      window.on("show", () => recordEvent("show"));
      window.on("minimize", () => recordEvent("minimize"));
      window.on("restore", () => recordEvent("restore"));
      const send = window.webContents.send.bind(window.webContents);
      window.webContents.send = (channel, ...args) => {
        if (channel === "desktop:window-visibility")
          (globalThis as any).nativeWindowSignals.push({ sent: args[0] });
        return send(channel, ...args);
      };
      window.setBounds({ width: 1440, height: 1100 });
      window.showInactive();
    });
    await page.evaluate(() => {
      (window as any).windowVisibilityEvents = [];
      (window as any).workanythingPersonal.onWindowVisibility(
        (hidden: boolean) =>
          (window as any).windowVisibilityEvents.push(hidden),
      );
    });
    await page.waitForFunction(
      () => (window as any).windowVisibilityEvents.length > 0,
    );
    const initialEvents = await page.evaluate(
      () => (window as any).windowVisibilityEvents.length,
    );
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.hide(),
    );
    try {
      await page.waitForFunction(
        (count) => (window as any).windowVisibilityEvents.length > count,
        initialEvents,
        { timeout: 5000 },
      );
    } finally {
      await writeFile(
        join(directory, "early-visibility.json"),
        JSON.stringify(
          {
            events: await page.evaluate(
              () => (window as any).windowVisibilityEvents,
            ),
            native: await electron.evaluate(
              () => (globalThis as any).nativeWindowSignals,
            ),
          },
          null,
          2,
        ),
      );
    }
    const earlyHidden = await page.evaluate(() =>
      (window as any).windowVisibilityEvents.at(-1),
    );
    await writeFile(
      join(directory, "early-visibility-check.json"),
      JSON.stringify(
        {
          hiddenSignal: earlyHidden,
          events: await page.evaluate(
            () => (window as any).windowVisibilityEvents,
          ),
        },
        null,
        2,
      ),
    );
    expect(earlyHidden).toBe(true);
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.showInactive(),
    );
    await electron.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.setBounds({ width: 1440, height: 1100 });
      window.showInactive();
    });
    const appOrigin = new URL(page.url()).origin;
    host = createIdeHost({ token, appOrigin, port: hostPort });
    host.on("request", (request) =>
      origins.push({
        method: request.method,
        path: request.url?.startsWith("/r/")
          ? "snapshot-resource"
          : request.url,
        origin: request.headers.origin ?? null,
        appOrigin,
      }),
    );
    await new Promise<void>((done, reject) => {
      host!.once("error", reject);
      host!.listen(hostPort, "127.0.0.1", done);
    });
    const ids = await seed(page);
    await page.locator(".personal-recent-grid button").first().click();
    const target = page.locator(`[data-object-id="${ids.runtimeId}"]`),
      runtime = target.locator(".ide-runtime");
    await expect(runtime).toBeVisible();
    await runtime.getByLabel("호스트 주소", { exact: true }).fill(hostOrigin);
    await runtime.getByLabel("연결 키", { exact: true }).fill(token);
    await runtime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    const frame = target.frameLocator("iframe");
    await expect(frame.locator("#price")).toHaveText("가격 1000");
    const before = await personal(page, "readDocument", { id: ids.canvasId });
    const position = before.objects.find(
      (item: any) => item.id === ids.runtimeId,
    );
    const cover = runtime.locator(".ide-input-cover");
    await expect(cover).toHaveAttribute("aria-hidden", "true");
    const bounds = (await cover.boundingBox())!;
    await page.mouse.move(bounds.x + 80, bounds.y + 70);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 125, bounds.y + 95, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const doc = await personal(page, "readDocument", { id: ids.canvasId });
        return doc.objects.find((item: any) => item.id === ids.runtimeId)?.x;
      })
      .toBeGreaterThan(position.x + 30);
    await expect(
      runtime.getByRole("button", { name: "입력 시작", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await runtime
      .getByRole("button", { name: "입력 시작", exact: true })
      .click();
    await frame.locator("#note").fill("브라우저 입력");
    const moved = await personal(page, "readDocument", { id: ids.canvasId });
    const stable = moved.objects.find((item: any) => item.id === ids.runtimeId);
    await frame.locator("#note").press("ArrowRight");
    await frame.locator("#note").press("Space");
    await frame.locator("#note").evaluate((node) =>
      node.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          isComposing: true,
          bubbles: true,
        }),
      ),
    );
    await expect(
      runtime.getByRole("button", {
        name: "입력 사용 중 · Esc로 돌아가기",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await frame.locator("#note").press("Escape");
    await expect(
      runtime.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeFocused();
    const unchanged = await personal(page, "readDocument", {
      id: ids.canvasId,
    });
    expect(
      unchanged.objects.find((item: any) => item.id === ids.runtimeId)?.x,
    ).toBe(stable.x);
    expect(
      unchanged.objects.find((item: any) => item.id === ids.runtimeId)?.y,
    ).toBe(stable.y);
    await runtime.getByRole("button", { name: "중지", exact: true }).click();
    await expect(target.locator("iframe")).toHaveCount(0);
    const settingsReady = electron.waitForEvent("window", {
      predicate: (window) => window !== page,
    });
    await personal(page, "openRuntimeSettings");
    const settings = await settingsReady;
    await expect(settings.locator("#disable-runtime")).toBeVisible();
    await settings.locator("#disable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText("꺼짐");
    await runtime
      .getByLabel("IDE 실행 위치", { exact: true })
      .selectOption("device");
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(runtime.getByRole("alert")).toContainText("승인");
    const hostCount = async () => {
      const response = await fetch(hostOrigin + "/health", {
        headers: { origin: appOrigin, authorization: `Bearer ${token}` },
      });
      return (await response.json()).runs;
    };
    await expect.poll(hostCount).toBe(0);
    await settings.locator("#enable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText("켜짐");
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    const native = runtime.locator(".browser-stage > img");
    await expect(native).toBeVisible({ timeout: 30_000 });
    await expect(runtime.getByRole("status")).toContainText(
      "기기 화면 표시 중",
    );
    await expect(target.locator("iframe")).toHaveCount(0);
    const nativeId = (await native.getAttribute("data-browser-session-id"))!;
    const nativeSnapshot = (await native.getAttribute("data-source-snapshot"))!;
    const endpoint = `/canvases/${ids.canvasId}/runtime/browsers`;
    const state = (await device(page, `${endpoint}/${nativeId}/state`)).session;
    expect(state.source.snapshotId).toBe(nativeSnapshot);
    expect(state.url).toBe("");
    expect(state.publicUrl).toBe("");
    await runtime
      .getByRole("button", { name: "입력 시작", exact: true })
      .click();
    const nativePoint = async (x: number, y: number) => {
      const box = (await native.boundingBox())!,
        scale = Math.min(
          box.width / state.device.width,
          box.height / state.device.height,
        );
      return {
        x: box.x + (box.width - state.device.width * scale) / 2 + x * scale,
        y: box.y + (box.height - state.device.height * scale) / 2 + y * scale,
      };
    };
    let point = await nativePoint(140, 102);
    await page.mouse.click(point.x, point.y);
    await page.keyboard.type("abc");
    const pick = async (x: number, y: number) =>
      (
        await device(page, `${endpoint}/${nativeId}/actions`, "POST", {
          type: "pick",
          x,
          y,
        })
      ).pick.text;
    await expect.poll(() => pick(25, 146)).toContain("abc");
    point = await nativePoint(285, 102);
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => pick(25, 177)).toContain("1");
    const keyboard = runtime.getByLabel("웹 페이지 키보드 입력");
    await keyboard.dispatchEvent("compositionstart", { data: "ㅎ" });
    await keyboard.dispatchEvent("keydown", {
      key: "Escape",
      isComposing: true,
    });
    await expect(
      runtime.getByRole("button", {
        name: "입력 사용 중 · Esc로 돌아가기",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await keyboard.dispatchEvent("compositionend", { data: "" });
    await keyboard.press("Escape");
    await expect(
      runtime.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeFocused();
    await runtime
      .getByRole("button", { name: "화면 캡처", exact: true })
      .click();
    await expect(runtime.getByAltText(/고정 기기 화면 캡처/)).toBeVisible();
    await runtime
      .getByRole("button", { name: "캔버스에 결과 남기기", exact: true })
      .click();
    await expect
      .poll(async () => {
        const doc = await personal(page, "readDocument", { id: ids.canvasId });
        return doc.objects.find((item: any) => item.data.ideResult)?.data
          .ideResult.archiveRef;
      })
      .toMatch(/^personal-asset:/);
    const saved = await personal(page, "readDocument", { id: ids.canvasId }),
      result = saved.objects.find((item: any) => item.data.ideResult).data
        .ideResult;
    expect(result.snapshotId).toBe(nativeSnapshot);
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(JSON.stringify(saved)).not.toContain("/r/");
    expect(JSON.stringify(saved)).not.toContain(nativeId);
    const archive = await personal(page, "readPersonalAsset", {
      url: result.archiveRef,
    });
    const verifiedArchive = await page.evaluate(
      async ({ base64, expected }) => {
        const load = (path: string) => import(path);
        const module = await load("/src/canvasIdeRunArchive.ts");
        const value = await module.readIdeRunArchive(
          Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
        );
        return {
          snapshotId: value.snapshot.id,
          binaryCount: value.binaries.size,
          hasExpected: value.binaries.has(expected),
        };
      },
      { base64: archive.base64, expected: ids.binaryRef },
    );
    expect(verifiedArchive).toEqual({
      snapshotId: nativeSnapshot,
      binaryCount: 1,
      hasExpected: true,
    });
    await page.screenshot({
      path: join(directory, "native-input-capture.png"),
    });
    await runtime.getByRole("checkbox", { name: "저장 후 다시 실행" }).check();
    await textChange(page, ids.canvasId, ids.dataId, '{"price":2500}');
    await expect
      .poll(() => native.getAttribute("data-source-snapshot"))
      .not.toBe(nativeSnapshot);
    await expect
      .poll(
        async () =>
          ((await device(page, endpoint)).sessions as any[]).filter(
            (item) => item.objectId === ids.runtimeId,
          ).length,
      )
      .toBe(1);
    const watchedId = (await native.getAttribute("data-browser-session-id"))!;
    await textChange(page, ids.canvasId, ids.jsId, "const = invalid");
    await expect(runtime.getByRole("alert")).toContainText("구문 오류");
    await expect(native).toHaveAttribute("data-browser-session-id", watchedId);
    await expect(runtime.getByRole("status")).toContainText(
      "소스가 바뀐 이전 화면",
    );
    await textChange(page, ids.canvasId, ids.jsId, ids.originalJs);
    await expect(runtime.getByRole("alert")).toHaveCount(0);
    await runtime.getByRole("button", { name: "중지", exact: true }).click();
    await expect(native).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(runtime.getByRole("status")).toContainText(
      "기기 화면 연결 중",
    );
    await runtime.getByRole("button", { name: "중지", exact: true }).click();
    await expect.poll(hostCount).toBe(0);
    await expect
      .poll(
        async () =>
          ((await device(page, endpoint)).sessions as any[]).filter(
            (item) => item.objectId === ids.runtimeId,
          ).length,
      )
      .toBe(0);
    await expect(
      runtime.getByRole("button", { name: "실행", exact: true }),
    ).toBeEnabled();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(native).toBeVisible();
    const beforeSettingsHide = await native.getAttribute("src");
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith("file:"))
        ?.hide(),
    );
    await expect
      .poll(() => native.getAttribute("src"))
      .not.toBe(beforeSettingsHide);
    expect(await hostCount()).toBe(1);
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.webContents.setBackgroundThrottling(true),
    );
    const beforeHide = await electron.evaluate(({ BrowserWindow, app }) => ({
      hidden: app.isHidden(),
      windows: BrowserWindow.getAllWindows().map((window) => ({
        visible: window.isVisible(),
        minimized: window.isMinimized(),
        throttling: window.webContents.getBackgroundThrottling(),
        url: new URL(window.webContents.getURL()).origin,
      })),
    }));
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.hide(),
    );
    await writeFile(
      join(directory, "visibility.json"),
      JSON.stringify(
        {
          beforeHide,
          document: await page.evaluate(() => ({
            hidden: document.hidden,
            state: document.visibilityState,
            lifecycleEvents: (window as any).windowVisibilityEvents,
          })),
          afterHide: await electron.evaluate(({ BrowserWindow, app }) => ({
            hidden: app.isHidden(),
            windows: BrowserWindow.getAllWindows().map((window) => ({
              visible: window.isVisible(),
              minimized: window.isMinimized(),
              throttling: window.webContents.getBackgroundThrottling(),
              url: new URL(window.webContents.getURL()).origin,
            })),
          })),
        },
        null,
        2,
      ),
    );
    await expect.poll(hostCount).toBe(0);
    await expect
      .poll(
        async () =>
          ((await device(page, endpoint)).sessions as any[]).filter(
            (item) => item.objectId === ids.runtimeId,
          ).length,
      )
      .toBe(0);
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.showInactive(),
    );
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const stop = (window as any).workanythingPersonal.onWindowVisibility(
            (hidden: boolean) => {
              if (!hidden) {
                stop();
                done();
              }
            },
          );
        }),
    );
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(native).toBeVisible();
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.minimize(),
    );
    await expect.poll(hostCount).toBe(0);
    await expect
      .poll(
        async () =>
          ((await device(page, endpoint)).sessions as any[]).filter(
            (item) => item.objectId === ids.runtimeId,
          ).length,
      )
      .toBe(0);
    await electron.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().startsWith("http://127.0.0.1"),
      );
      window?.restore();
      window?.showInactive();
    });
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const stop = (window as any).workanythingPersonal.onWindowVisibility(
            (hidden: boolean) => {
              if (!hidden) {
                stop();
                done();
              }
            },
          );
        }),
    );
    const setHidden = async (id: string, hidden: boolean) => {
      const doc = await personal(page, "readDocument", { id: ids.canvasId });
      const item = doc.objects.find((value: any) => value.id === id);
      await personal(page, "command", {
        id: ids.canvasId,
        command: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: doc.revision,
          operations: [
            { type: "patch", id, changes: { data: { ...item.data, hidden } } },
          ],
        },
      });
    };
    await setHidden(ids.runtimeId, true);
    ordinary = httpServer((request, response) => {
      expect(request.headers.authorization).toBeUndefined();
      response.setHeader("content-type", "text/html");
      response.end(
        '<!doctype html><title>counter:0</title><style>body{margin:0;background:#fcf4d7}button{position:absolute;left:40px;top:40px;width:120px;height:40px}input{position:absolute;left:40px;top:110px;width:200px;height:40px}</style><button id="increment">증가</button><input id="note"><script>let count=0;document.querySelector("#increment").onclick=()=>document.title="counter:"+(++count);document.querySelector("#note").oninput=e=>document.title="typed:"+e.target.value</script>',
      );
    });
    await new Promise<void>((done) => ordinary!.listen(0, "127.0.0.1", done));
    const ordinaryOrigin = `http://127.0.0.1:${(ordinary.address() as { port: number }).port}`;
    for (const kind of ["browser", "preview"]) {
      const normal = object(kind, `기존 ${kind} 회귀`);
      normal.height = 560;
      normal.data = { workspaceRef: "main" };
      const doc = await personal(page, "readDocument", { id: ids.canvasId });
      await personal(page, "command", {
        id: ids.canvasId,
        command: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: doc.revision,
          operations: [{ type: "create", object: normal }],
        },
      });
      const normalTarget = page.locator(`[data-object-id="${normal.id}"]`);
      await expect(normalTarget).toBeVisible();
      await normalTarget.click({ position: { x: 20, y: 70 } });
      const panel = page.locator(".inspector .browser-panel");
      await expect(panel).toBeVisible();
      await panel.getByLabel("실행 브라우저 URL").fill(ordinaryOrigin);
      await panel.getByLabel("브라우저 화면 크기").selectOption("phone");
      await expect(
        panel.getByRole("button", { name: "개인 브라우저 시작", exact: true }),
      ).toBeEnabled();
      await panel
        .getByRole("button", { name: "개인 브라우저 시작", exact: true })
        .click();
      const pixels = normalTarget.locator(".browser-stage > img");
      await expect(pixels).toBeVisible();
      const sessionId = (await pixels.getAttribute("data-browser-session-id"))!;
      const normalState = (await device(page, `${endpoint}/${sessionId}/state`))
        .session;
      expect(normalState.isolation).toBeUndefined();
      await normalTarget
        .getByRole("button", { name: "페이지 조작", exact: true })
        .click();
      const point = async (x: number, y: number) => {
        const box = (await pixels.boundingBox())!,
          scale = Math.min(
            box.width / normalState.device.width,
            box.height / normalState.device.height,
          );
        return {
          x:
            box.x +
            (box.width - normalState.device.width * scale) / 2 +
            x * scale,
          y:
            box.y +
            (box.height - normalState.device.height * scale) / 2 +
            y * scale,
        };
      };
      let p = await point(90, 60);
      await page.mouse.click(p.x, p.y);
      await expect
        .poll(
          async () =>
            (await device(page, `${endpoint}/${sessionId}/state`)).session
              .title,
        )
        .toBe("counter:1");
      p = await point(90, 130);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type("legacy");
      await expect
        .poll(
          async () =>
            (await device(page, `${endpoint}/${sessionId}/state`)).session
              .title,
        )
        .toBe("typed:legacy");
      await normalTarget.getByLabel("웹 페이지 키보드 입력").press("Escape");
      await expect(
        normalTarget.getByRole("button", { name: "페이지 조작", exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await panel
        .getByRole("button", { name: "브라우저 종료", exact: true })
        .click();
      await expect(pixels).toHaveCount(0);
      await setHidden(normal.id, true);
    }
    await setHidden(ids.runtimeId, false);
    await expect(runtime).toBeVisible();
    await runtime.getByLabel("IDE 실행 위치").selectOption("device");
    await runtime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(native).toBeVisible();
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith("file:"))
        ?.showInactive(),
    );
    await settings.locator("#disable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText("꺼짐");
    await expect.poll(hostCount).toBe(0);
    await expect(native).toHaveCount(0);
    const finalDoc = await personal(page, "readDocument", { id: ids.canvasId });
    expect(
      finalDoc.objects.filter((item: any) => item.kind === "ide-file"),
    ).toHaveLength(4);
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          sourceHashes,
          endingSourceHashes: Object.fromEntries(
            await Promise.all(
              paths.map(async (path) => [
                path,
                await hash(join(repository, path)),
              ]),
            ),
          ),
          binaryHashes,
          appOrigin,
          hostOrigin,
          electron: await electron.evaluate(() => process.versions),
          canvasId: ids.canvasId,
          objects: finalDoc.objects.length,
          checks: [
            "actual CanvasView cover drag without input entry",
            "iframe Escape/IME/Space/canvas shortcut boundary",
            "runtime approval rejected then enabled through settings",
            "real device authority + Chromium HTTP filter",
            "remote mouse/text and IME Escape",
            "full viewport PNG and exact source ZIP with binary asset",
            "managed source watch and syntax-error last good frame",
            "preparation cancel clears Node and native",
            "actual window hide closes both",
            "actual minimize/restore and settings-hide scope",
            "ordinary browser and preview mouse/text/exit regression",
            "runtime approval revoke closes native and Node",
          ],
          archive: verifiedArchive,
          errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    if (electron) {
      let forced = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        electron.close().catch((error) => logs.push(String(error))),
        new Promise<void>((done) => {
          timer = setTimeout(() => {
            forced = true;
            electron!.process().kill("SIGTERM");
            done();
          }, 8000);
        }),
      ]);
      clearTimeout(timer);
      await writeFile(
        join(directory, "teardown.json"),
        JSON.stringify({ forcedFixtureTermination: forced }),
      );
    }
    if (host) {
      host.closeAllConnections();
      await new Promise<void>((done) => host!.close(() => done()));
    }
    if (ordinary) {
      ordinary.closeAllConnections();
      await new Promise<void>((done) => ordinary!.close(() => done()));
    }
    await vite?.close();
    await writeFile(join(directory, "process.log"), logs.join(""));
    await writeFile(
      join(directory, "request-origins.json"),
      JSON.stringify(origins, null, 2),
    );
  }
});
