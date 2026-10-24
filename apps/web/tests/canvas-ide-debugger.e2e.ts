import {
  _electron,
  expect,
  test,
  type Page,
  type ElectronApplication,
} from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as tcpServer } from "node:net";
import type { Server } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { copyFile, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createIdeHost } from "../../ide-host/main.mjs";
import { TEST_RUN_DIR } from "./artifacts";
import type { CanvasObject } from "../src/document";

const repository = resolve(import.meta.dirname, "../../..");
const token = "debugger-fixture-".repeat(5);
const source = [
  "let getterHits=0;",
  "function calculate(input) {",
  "  const base=input+1;",
  "  const model={speed:4,get hidden(){getterHits++;return 99;}};",
  "  let total=base*model.speed;",
  "  total+=2;",
  "  document.querySelector('#result').textContent='result '+total+' getter '+getterHits;",
  "  return total;",
  "}",
  "document.querySelector('#run').onclick=()=>calculate(7);",
].join("\n");
const sha = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
async function port() {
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
    width: 850,
    height: 1000,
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
  const project = object("ide-project", "디버거 프로젝트"),
    html = object("ide-file", "index.html"),
    js = object("ide-file", "src/main.js"),
    view = object("ide-view", "디버거 실제 CanvasView");
  project.x = html.x = js.x = 1800;
  project.data.ide = {
    namespace: "workanything.ide-project.v1",
    version: 1,
    source: "managed",
    entries: { main: { id: "main", fileId: html.id, profileId: "static" } },
    profiles: { static: { id: "static", kind: "web-static", version: 1 } },
  };
  html.text =
    '<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:20px;background:#edf2ed;color:#173b2a;font:20px system-ui}button{font:20px system-ui;padding:10px 30px}p{margin:16px 0}</style><button id="run">계산하기</button><p id="result">result 0 getter 0</p><script src="./src/main.js"></script></html>';
  js.text = source;
  for (const [file, path, mime] of [
    [html, "index.html", "text/html"],
    [js, "src/main.js", "text/javascript"],
  ] as const)
    file.data.ideFile = {
      namespace: "workanything.ide-file.v1",
      projectId: project.id,
      path,
      mediaType: mime,
      encoding: "utf-8",
    };
  view.data.ideView = {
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
      operations: [project, html, js, view].map((object) => ({
        type: "create",
        object,
      })),
    },
  });
  return { canvasId, projectId: project.id, viewId: view.id, jsId: js.id };
}
async function replace(page: Page, canvasId: string, id: string, text: string) {
  const doc = await personal(page, "readDocument", { id: canvasId }),
    file = doc.objects.find((item: any) => item.id === id);
  await personal(page, "command", {
    id: canvasId,
    command: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      expectedRevision: doc.revision,
      operations: [
        { type: "textDelete", id, index: 0, length: file.text.length },
        { type: "textInsert", id, index: 0, text },
      ],
    },
  });
}

test("실제 Electron CanvasView JS 중단점·변수·step·stale·재연결·권한 회수", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron/Chromium 디버거는 명시 실행합니다.",
  );
  test.setTimeout(180_000);
  const directory = join(TEST_RUN_DIR, "canvas-ide-debugger");
  await mkdir(join(directory, "bin"), { recursive: true });
  const binaryPaths = Object.fromEntries(
    await Promise.all(
      ["wa-server", "wa"].map(async (name) => {
        const filename = process.platform === "win32" ? name + ".exe" : name,
          path = join(directory, "bin", filename);
        await copyFile(join(repository, "target/debug", filename), path);
        await chmod(path, 0o700);
        return [name, path] as const;
      }),
    ),
  );
  const binaryHashes = Object.fromEntries(
    await Promise.all(
      Object.entries(binaryPaths).map(async ([name, path]) => [
        name,
        await sha(path),
      ]),
    ),
  );
  const paths = [
    "apps/web/src/CanvasIdeDebugger.tsx",
    "apps/web/src/canvas-ide-debugger.css",
    "apps/web/src/CanvasIdeRuntime.tsx",
    "apps/web/src/BrowserPanel.tsx",
    "crates/wa-server/src/content_debugger.rs",
    "crates/wa-server/src/content_host.rs",
    "crates/wa-server/src/live_browser.rs",
    "apps/desktop/main.cjs",
    "apps/desktop/personal-preload.cjs",
    "apps/desktop/gateway.cjs",
    "apps/ide-host/main.mjs",
  ];
  const sources = async () =>
      Object.fromEntries(
        await Promise.all(
          paths.map(async (path) => [path, await sha(join(repository, path))]),
        ),
      ),
    sourceHashes = await sources();
  const hook = join(directory, "frozen.cjs");
  await writeFile(
    hook,
    `const Module=require('node:module'),load=Module._load;Module._load=function(request,parent,...rest){const value=load.call(this,request,parent,...rest);if(request==='./development.cjs'&&parent?.filename.endsWith('/apps/desktop/main.cjs'))return{...value,desktopDevelopment(...args){const result=value.desktopDevelopment(...args);return result?{...result,server:${JSON.stringify(binaryPaths["wa-server"])},cli:${JSON.stringify(binaryPaths.wa)}}:result}};return value};`,
  );
  let vite: ViteDevServer | undefined,
    host: Server | undefined,
    electron: ElectronApplication | undefined;
  const logs: string[] = [],
    errors: string[] = [];
  try {
    const webPort = await port(),
      hostPort = await port(),
      hostOrigin = `http://localhost:${hostPort}`;
    vite = await createServer({
      root: join(repository, "apps/web"),
      cacheDir: join(directory, "vite"),
      server: {
        host: "127.0.0.1",
        port: webPort,
        hmr: false,
        strictPort: true,
      },
    });
    await vite.listen();
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: `http://127.0.0.1:${webPort}`,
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
      const window = BrowserWindow.getAllWindows()[0];
      window.setBounds({ width: 1500, height: 1250 });
      window.showInactive();
    });
    const appOrigin = new URL(page.url()).origin;
    host = createIdeHost({ token, appOrigin, port: hostPort });
    await new Promise<void>((done, reject) => {
      host!.once("error", reject);
      host!.listen(hostPort, "127.0.0.1", done);
    });
    const ids = await seed(page);
    await page.locator(".personal-recent-grid button").first().click();
    const runtime = page.locator(
      `[data-object-id="${ids.viewId}"] .ide-runtime`,
    );
    await expect(runtime).toBeVisible();
    const settingsReady = electron.waitForEvent("window", {
      predicate: (window) => window !== page,
    });
    await personal(page, "openRuntimeSettings");
    const settings = await settingsReady;
    await expect(settings.locator("#enable-runtime")).toBeVisible();
    await settings.locator("#enable-runtime").click();
    await expect(settings.locator("#runtime-state")).toContainText("켜짐");
    await runtime.getByLabel("IDE 실행 위치").selectOption("device");
    await runtime.getByLabel("호스트 주소", { exact: true }).fill(hostOrigin);
    await runtime.getByLabel("연결 키", { exact: true }).fill(token);
    await runtime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    const native = runtime.locator(".browser-stage > img");
    await expect(native).toBeVisible({ timeout: 30_000 });
    const endpoint = `/canvases/${ids.canvasId}/runtime/browsers`,
      firstNative = (await native.getAttribute("data-browser-session-id"))!,
      firstSnapshot = (await native.getAttribute("data-source-snapshot"))!;
    await runtime
      .getByRole("button", { name: "JavaScript 디버거", exact: true })
      .click();
    const debug = runtime.getByRole("region", {
      name: "JavaScript 디버거",
      exact: true,
    });
    await debug
      .getByRole("button", { name: "디버거 연결", exact: true })
      .click();
    await expect(
      debug.getByRole("button", { name: "중단점 추가" }),
    ).toBeEnabled();
    await debug.getByLabel("중단점 행", { exact: true }).fill("6");
    await debug.getByRole("button", { name: "중단점 추가" }).click();
    await expect(
      debug.getByRole("list", { name: "중단점 목록" }),
    ).toContainText("src/main.js:6:1");
    const clickProject = async () => {
      await runtime
        .getByRole("button", { name: "입력 시작", exact: true })
        .click();
      const state = (
          await device(
            page,
            `${endpoint}/${await native.getAttribute("data-browser-session-id")}/state`,
          )
        ).session,
        box = (await native.boundingBox())!,
        scale = Math.min(
          box.width / state.device.width,
          box.height / state.device.height,
        );
      await page.mouse.click(
        box.x + (box.width - state.device.width * scale) / 2 + 80 * scale,
        box.y + (box.height - state.device.height * scale) / 2 + 42 * scale,
      );
    };
    await clickProject();
    await expect(debug.getByRole("status")).toContainText("중단됨");
    await expect(
      runtime.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeVisible();
    const stack = debug.getByRole("list", { name: "호출 스택" });
    await expect(stack).toContainText("calculate · src/main.js:6");
    await stack.getByRole("button", { name: /^calculate/ }).click();
    const variables = debug.locator('[aria-label="변수와 범위"]');
    await expect(variables).toContainText("base");
    await expect(variables).toContainText("32");
    await variables.locator("dd button").first().click();
    await expect(debug.locator('[aria-label="변수 속성"]')).toContainText(
      "접근자 · 자동 평가하지 않음",
    );
    await page.screenshot({ path: join(directory, "paused-variables.png") });
    await debug.getByRole("button", { name: "다음 줄", exact: true }).click();
    await expect(stack).toContainText("src/main.js:7");
    await stack.getByRole("button", { name: /^calculate/ }).click();
    await expect(variables).toContainText("34");
    await debug.getByRole("button", { name: "계속 실행", exact: true }).click();
    await expect(debug.getByRole("status")).toContainText("실행 중");
    await debug.getByRole("button", { name: "중단점 제거" }).click();
    await expect(
      debug.getByRole("list", { name: "중단점 목록" }).locator("li"),
    ).toHaveCount(0);
    await debug.getByRole("button", { name: "디버거 해제" }).click();
    await expect(
      debug.getByRole("button", { name: "디버거 연결", exact: true }),
    ).toBeVisible();
    const after = (
      await device(page, `${endpoint}/${firstNative}/actions`, "POST", {
        type: "pick",
        x: 40,
        y: 95,
      })
    ).pick;
    expect(after.text).toContain("result 34 getter 0");
    await debug
      .getByRole("button", { name: "디버거 연결", exact: true })
      .click();
    await expect(
      debug.getByRole("button", { name: "중단점 추가" }),
    ).toBeEnabled();
    await replace(
      page,
      ids.canvasId,
      ids.jsId,
      source.replace("base*model.speed", "base*model.speed+1"),
    );
    await expect(
      debug.getByRole("button", { name: "중단점 추가" }),
    ).toBeDisabled();
    await expect(debug).toContainText("소스가 변경되었습니다");
    await expect(async () => {
      await device(page, `${endpoint}/${firstNative}/actions`, "POST", {
        type: "debug",
        action: "breakpoint",
        snapshotId: firstSnapshot,
        fileId: ids.jsId,
        path: "src/main.js",
        digest: createHash("sha256").update(source).digest("hex"),
        line: 6,
        column: 1,
      });
    }).rejects.toThrow();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect
      .poll(() => native.getAttribute("data-source-snapshot"))
      .not.toBe(firstSnapshot);
    await expect(
      debug.getByRole("button", { name: "디버거 연결", exact: true }),
    ).toBeVisible();
    await debug
      .getByRole("button", { name: "디버거 연결", exact: true })
      .click();
    await debug.getByLabel("중단점 행", { exact: true }).fill("6");
    await debug.getByRole("button", { name: "중단점 추가" }).click();
    await clickProject();
    await expect(debug.getByRole("status")).toContainText("중단됨");
    await runtime
      .getByRole("button", { name: "화면 캡처", exact: true })
      .click();
    await expect(runtime.getByAltText(/고정 기기 화면 캡처/)).toBeVisible();
    await page.screenshot({
      path: join(directory, "restarted-paused-capture.png"),
    });
    const hostCount = async () => {
      const response = await fetch(hostOrigin + "/health", {
        headers: { origin: appOrigin, authorization: `Bearer ${token}` },
      });
      return (await response.json()).runs;
    };
    await runtime.getByRole("button", { name: "중지", exact: true }).click();
    await expect(native).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    const startPaused = async () => {
      await runtime.getByRole("button", { name: "실행", exact: true }).click();
      await expect(native).toBeVisible();
      await debug
        .getByRole("button", { name: "디버거 연결", exact: true })
        .click();
      await debug.getByLabel("중단점 행", { exact: true }).fill("6");
      await debug.getByRole("button", { name: "중단점 추가" }).click();
      await clickProject();
      await expect(debug.getByRole("status")).toContainText("중단됨");
    };
    await startPaused();
    const hiddenNative = (await native.getAttribute(
      "data-browser-session-id",
    ))!;
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.hide(),
    );
    await expect(native).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    await expect(
      async () => await device(page, `${endpoint}/${hiddenNative}/state`),
    ).rejects.toThrow();
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) =>
          window.webContents.getURL().startsWith("http://127.0.0.1"),
        )
        ?.showInactive(),
    );
    await startPaused();
    const targetDoc = await personal(page, "readDocument", {
      id: ids.canvasId,
    });
    const targetProject = targetDoc.objects.find(
      (item: any) => item.id === ids.projectId,
    );
    const ide = targetProject.data.ide;
    await personal(page, "command", {
      id: ids.canvasId,
      command: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: targetDoc.revision,
        operations: [
          {
            type: "patch",
            id: ids.projectId,
            changes: {
              data: {
                ...targetProject.data,
                ide: {
                  ...ide,
                  entries: {
                    ...ide.entries,
                    main: { ...ide.entries.main, profileId: "retarget" },
                  },
                  profiles: {
                    ...ide.profiles,
                    retarget: {
                      id: "retarget",
                      kind: "web-static",
                      version: 1,
                    },
                  },
                },
              },
            },
          },
        ],
      },
    });
    await expect(native).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    await expect(
      runtime.getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      }),
    ).not.toBeChecked();
    await runtime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await startPaused();
    await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith("file:"))
        ?.showInactive(),
    );
    await settings.locator("#disable-runtime").click();
    await expect(native).toHaveCount(0);
    await expect(debug).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    const final = await personal(page, "readDocument", { id: ids.canvasId });
    expect(JSON.stringify(final)).not.toContain("callFrameId");
    expect(JSON.stringify(final)).not.toContain('objectId":"{');
    expect(JSON.stringify(final)).not.toContain("/r/");
    expect(JSON.stringify(final)).not.toContain(token);
    expect(JSON.stringify(final)).not.toContain(firstNative);
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          sourceHashes,
          endingSourceHashes: await sources(),
          binaryHashes,
          electron: await electron.evaluate(() => process.versions),
          sourceDigest: createHash("sha256").update(source).digest("hex"),
          firstSnapshot,
          checks: [
            "real CanvasView native input hits verified external JS breakpoint",
            "scopes locals readonly property getter not evaluated",
            "stepOver 6 to 7 and total32 to34",
            "resume/remove/detach/reconnect",
            "canonical source stale rejects old breakpoint",
            "restart resets debugger IDs and maps new snapshot",
            "full viewport screenshot while paused",
            "explicit stop and actual main-window hide clean paused debugger",
            "profile retarget clears both sessions and requires renewed consent",
            "native approval revoke clears Node and browser",
            "no debug state or capability in shared document",
          ],
          errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    if (electron) await electron.close();
    if (host) {
      host.closeAllConnections();
      await new Promise<void>((done) => host!.close(() => done()));
    }
    await vite?.close();
    await writeFile(join(directory, "process.log"), logs.join(""));
  }
});
