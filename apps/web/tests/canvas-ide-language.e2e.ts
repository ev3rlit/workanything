import { test, expect, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as createTcpServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

let vite: ViteDevServer, origin: string;
const root = resolve("."),
  directory = join(TEST_RUN_DIR, "ide-language");
async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
test.beforeAll(async () => {
  await mkdir(directory, { recursive: true });
  vite = await createServer({
    root: join(root, "apps/web"),
    cacheDir: join(directory, "vite-cache"),
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      strictPort: true,
      hmr: false,
      watch: null,
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
    },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
});
test.afterAll(async () => {
  await vite?.close();
});
const helperText =
  "// 😀 한글 위치\r\nexport function 합계(value: number) { return value + 1; }\r\n";
const mainText =
  "import { 합계 } from './도구.js';\r\nconst result = 합계(2);\r\nconst bad: string = 123;\r\nconst label = 'hello';\r\nlabel.toU";
async function sourceEvidence(page: Page) {
  const paths = [
    "apps/web/src/ideLanguageEngine.ts",
    "apps/web/src/ideLanguageClient.ts",
    "apps/web/src/ideLanguageModel.ts",
    "apps/web/src/ideLanguage.worker.ts",
    "apps/web/src/ideLanguageTools.tsx",
    "apps/web/src/content.tsx",
    "apps/web/src/CanvasIdePanel.tsx",
    "apps/web/ideLanguageAssets.ts",
    "apps/web/package.json",
    "package-lock.json",
  ];
  return {
    sourceSha256: Object.fromEntries(
      await Promise.all(
        paths.map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(path))
            .digest("hex"),
        ]),
      ),
    ),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      browser: page.context().browser()?.version(),
      viewport: page.viewportSize(),
      client:
        "actual Vite source modules + real TypeScript WebWorker; fresh personal IndexedDB",
      network:
        "same-host; no simulated latency; fixed compiler/libs from same origin",
      crossOriginIsolated: await page.evaluate(() => crossOriginIsolated),
    },
  };
}
async function personalHarness(page: Page, projects = 1) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  page.setDefaultTimeout(20_000);
  await page.evaluate(
    async ({ projects, helperText, mainText }) => {
      const load = (path: string) => import(path),
        [documents, store, model, panel, libs, client] = await Promise.all([
          load("/src/document.ts"),
          load("/src/personalStore.ts"),
          load("/src/canvasIde.ts"),
          load("/src/CanvasIdePanel.tsx"),
          load("/tests/ide-language-test-libs.ts"),
          load("/src/ideLanguageClient.ts"),
        ]);
      await load("/src/style.css");
      const session = new documents.DocumentSession(
        (await store.ensurePersonalWorkspace()).canvases[0].id,
        await store.personalAuth(),
      );
      await new Promise<void>((resolve) => {
        if (session.snapshot().localReady) return resolve();
        const off = session.subscribe(() => {
          if (session.snapshot().localReady) {
            off();
            resolve();
          }
        });
      });
      const items: { projectId: string; helperId: string; mainId: string }[] =
        [];
      for (let index = 0; index < projects; index++) {
        const project = model.createIdeProject(`언어 도구 ${index + 1}`);
        session.add(project);
        const helper = model.createIdeFile(
            project.id,
            "src/도구.ts",
            helperText,
          ),
          main = model.createIdeFile(project.id, "src/main.ts", mainText);
        model.addIdeFiles(session, project.id, [helper, main]);
        items.push({
          projectId: project.id,
          helperId: helper.id,
          mainId: main.id,
        });
      }
      const { React, ReactDom, EditorView } = libs,
        reactRoot = ReactDom.createRoot(document.getElementById("root"));
      (window as any).ideLanguageTest = {
        session,
        model,
        client,
        items,
        root: reactRoot,
        EditorView,
      };
      function Harness() {
        const state = React.useSyncExternalStore(
          session.subscribe,
          session.snapshot,
        );
        return React.createElement(
          "main",
          {
            style: {
              display: "grid",
              gridTemplateColumns: `repeat(${projects},minmax(0,1fr))`,
              gap: 12,
              padding: 16,
              height: "100vh",
              boxSizing: "border-box",
            },
          },
          ...items.map((item, index) =>
            React.createElement(
              "section",
              {
                key: item.projectId,
                className: `language-project-${index}`,
                style: { height: "94vh", minWidth: 0 },
              },
              React.createElement(panel.default, {
                session,
                object: state.objects.find(
                  (object: any) => object.id === item.projectId,
                ),
              }),
            ),
          ),
        );
      }
      reactRoot.render(React.createElement(Harness));
    },
    { projects, helperText, mainText },
  );
  await expect(page.locator(".canvas-ide-panel")).toHaveCount(projects);
  return errors;
}
async function cursor(page: Page, path: string, needle: string) {
  await page.evaluate(
    ({ path, needle }) => {
      const t = (window as any).ideLanguageTest,
        editor = t.EditorView.findFromDOM(
          document.querySelector(".canvas-ide-panel .cm-editor"),
        );
      const source = editor.state.doc.toString(),
        position = source.indexOf(needle);
      if (position < 0) throw Error(`${path}: cursor text missing`);
      editor.dispatch({ selection: { anchor: position } });
      editor.focus();
    },
    { path, needle },
  );
}
async function memory(page: Page) {
  const browser = page.context().browser();
  if (browser) {
    const connection = await browser.newBrowserCDPSession();
    try {
      const { targetInfos } = await connection.send("Target.getTargets"),
        workers = targetInfos.filter(
          (target: any) =>
            target.type === "worker" &&
            target.url.includes("ideLanguage.worker"),
        );
      const heaps = [];
      for (const worker of workers) {
        const { sessionId } = await connection.send("Target.attachToTarget", {
          targetId: worker.targetId,
          flatten: false,
        });
        try {
          const response = new Promise<any>((resolve, reject) => {
            const timer = setTimeout(() => {
              connection.off("Target.receivedMessageFromTarget", listener);
              reject(Error("Worker heap reply timeout"));
            }, 3000);
            const listener = (event: any) => {
              if (event.sessionId !== sessionId) return;
              const value = JSON.parse(event.message);
              if (value.id !== 1) return;
              clearTimeout(timer);
              connection.off("Target.receivedMessageFromTarget", listener);
              value.error
                ? reject(Error(value.error.message))
                : resolve(value.result);
            };
            connection.on("Target.receivedMessageFromTarget", listener);
          });
          await connection.send("Target.sendMessageToTarget", {
            sessionId,
            message: JSON.stringify({ id: 1, method: "Runtime.getHeapUsage" }),
          });
          heaps.push({ url: worker.url, ...(await response) });
        } finally {
          await connection.send("Target.detachFromTarget", { sessionId });
        }
      }
      const pageConnection = await page.context().newCDPSession(page);
      const pageHeap = await pageConnection.send("Runtime.getHeapUsage");
      await pageConnection.detach();
      return {
        method:
          "CDP Runtime.getHeapUsage per actual page/worker isolate; no forced GC",
        pageHeap,
        workerHeaps: heaps,
      };
    } catch (error) {
      return {
        supported: false,
        method: "CDP isolate heap",
        reason: String(error),
      };
    } finally {
      await connection.detach();
    }
  }
  return page.evaluate(async () => {
    if (
      typeof (performance as any).measureUserAgentSpecificMemory !== "function"
    )
      return { supported: false };
    try {
      return await Promise.race([
        (performance as any).measureUserAgentSpecificMemory(),
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                supported: false,
                reason: "memory measurement timeout",
              }),
            10_000,
          ),
        ),
      ]);
    } catch (error) {
      return { supported: false, reason: String(error) };
    }
  });
}
async function actualWorkerCount(page: Page) {
  const connection = await page.context().browser()!.newBrowserCDPSession();
  try {
    const { targetInfos } = await connection.send("Target.getTargets");
    return targetInfos.filter(
      (target: any) =>
        target.type === "worker" && target.url.includes("ideLanguage.worker"),
    ).length;
  } finally {
    await connection.detach();
  }
}

test("real language worker: semantic completion·definition·diagnostics·stale rename·one undo", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = await personalHarness(page),
    panel = page.locator(".canvas-ide-panel");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  expect(
    await page.evaluate(
      () =>
        (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
          .workers,
    ),
  ).toBe(0);
  const baseline = await memory(page);
  await panel
    .getByRole("button", { name: "언어 도구 켜기", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(1);
  const main = panel.getByLabel("src/main.ts 파일 원문");
  await main.focus();
  await page.evaluate(() => {
    const t = (window as any).ideLanguageTest,
      editor = t.EditorView.findFromDOM(
        document.querySelector(".canvas-ide-panel .cm-editor"),
      );
    editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    editor.focus();
  });
  await main.press("Control+Space");
  await expect(page.getByRole("option", { name: /toUpperCase/ })).toBeVisible();
  await page.getByRole("option", { name: /toUpperCase/ }).click();
  await expect(main).toContainText("label.toUpperCase");
  await cursor(page, "src/main.ts", "합계(2)");
  await panel.getByRole("button", { name: "정의로 이동", exact: true }).click();
  await panel
    .getByRole("button", { name: "src/도구.ts:2:17", exact: true })
    .click();
  await expect(panel.getByLabel("src/도구.ts 파일 원문")).toBeFocused();
  const selected = await page.evaluate(() => {
    const t = (window as any).ideLanguageTest,
      editor = t.EditorView.findFromDOM(
        document.querySelector(".canvas-ide-panel .cm-editor"),
      );
    return {
      line: editor.state.doc.lineAt(editor.state.selection.main.head).number,
      position: editor.state.selection.main.head,
    };
  });
  expect(selected).toEqual({ line: 2, position: helperText.indexOf("합계") });
  await panel.getByRole("button", { name: "참조 찾기", exact: true }).click();
  await expect(panel.locator(".ide-language-results")).toContainText(
    "src/main.ts",
  );
  await expect(panel.locator(".ide-language-results")).toContainText(
    "src/도구.ts",
  );
  await panel
    .getByRole("navigation", { name: "프로젝트 파일" })
    .getByRole("button", { name: "src/main.ts", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "진단 새로고침", exact: true })
    .click();
  await expect(panel.locator(".ide-language-results")).toContainText("TS2322");
  await panel
    .getByRole("button", { name: /src\/main.ts:3:7 · TS2322/ })
    .click();
  await expect(main).toBeFocused();
  const stale = await page.evaluate(async () => {
    const t = (window as any).ideLanguageTest,
      item = t.items[0],
      client = t.client.ideLanguageClient(t.session, item.projectId);
    client.stop();
    client.start();
    const request = client.query({
      action: "diagnostics",
      fileId: item.mainId,
      position: 0,
    });
    while (!client.snapshot().busy)
      await new Promise((resolve) => setTimeout(resolve, 0));
    const file = t.session
      .snapshot()
      .objects.find((value: any) => value.id === item.mainId);
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text + "\r\n// peer revision",
    );
    return request.then(
      () => ({ rejected: false }),
      (error: Error) => ({ rejected: true, message: error.message }),
    );
  });
  expect(stale.rejected).toBe(true);
  expect((stale as any).message).toContain("오래된 언어 결과");
  await panel
    .getByRole("navigation", { name: "프로젝트 파일" })
    .getByRole("button", { name: "src/도구.ts", exact: true })
    .click();
  await cursor(page, "src/도구.ts", "합계");
  await panel.getByLabel("src/도구.ts 새 식별자 이름").fill("계산");
  await panel
    .getByRole("button", { name: "이름 변경 검토", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "검토한 이름 변경 적용", exact: true }),
  ).toBeEnabled();
  await page.evaluate(() => {
    const t = (window as any).ideLanguageTest,
      file = t.session
        .snapshot()
        .objects.find((value: any) => value.id === t.items[0].mainId);
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text + "\r\n// changed after review",
    );
  });
  await expect(
    panel.getByRole("button", { name: "검토한 이름 변경 적용", exact: true }),
  ).toBeDisabled();
  const before = await page.evaluate(() => {
    const t = (window as any).ideLanguageTest;
    return t.items.map((item: any) =>
      [item.helperId, item.mainId].map(
        (id) =>
          t.session.snapshot().objects.find((file: any) => file.id === id).text,
      ),
    );
  });
  await panel
    .getByRole("button", { name: "이름 변경 검토", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "검토한 이름 변경 적용", exact: true })
    .click();
  const renamed = await page.evaluate(() => {
    const t = (window as any).ideLanguageTest,
      item = t.items[0];
    return [item.helperId, item.mainId].map(
      (id) =>
        t.session.snapshot().objects.find((file: any) => file.id === id).text,
    );
  });
  expect(renamed.every((source) => source.includes("계산"))).toBe(true);
  expect(renamed[1]).toContain("changed after review");
  await page.evaluate(() => (window as any).ideLanguageTest.session.undo());
  expect(
    await page.evaluate(() => {
      const t = (window as any).ideLanguageTest;
      return t.items.map((item: any) =>
        [item.helperId, item.mainId].map(
          (id) =>
            t.session.snapshot().objects.find((file: any) => file.id === id)
              .text,
        ),
      );
    }),
  ).toEqual(before);
  const enabledMemory = await memory(page);
  await page.screenshot({
    path: artifactPath("ide-language-rename-undo.png"),
    fullPage: true,
  });
  await panel
    .getByRole("button", { name: "언어 도구 끄기", exact: true })
    .click();
  await expect.poll(() => actualWorkerCount(page)).toBe(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(0);
  expect(
    requests.filter(
      (url) =>
        !url.startsWith(origin) &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:"),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
  await writeFile(
    join(directory, "worker-result.json"),
    JSON.stringify(
      {
        result: "pass",
        ...(await sourceEvidence(page)),
        selected,
        stale,
        workerRequests: requests.filter((url) =>
          url.includes("ideLanguage.worker"),
        ),
        memory: {
          scope:
            "CDP Runtime.getHeapUsage per page/worker V8 isolate; native heaps, OS RSS and GPU are not measured",
          baseline,
          enabled: enabledMemory,
        },
        checks: [
          "semantic property completion",
          "cross-file definition/reference UTF16",
          "semantic diagnostics",
          "actual stale worker response rejected",
          "review stale disabled",
          "cross-file rename one undo preserves peer",
          "worker explicit stop",
        ],
        browserErrors: errors,
      },
      null,
      2,
    ),
  );
});

test("language worker budget, view close and current document permission terminate services", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await personalHarness(page, 3);
  for (let index = 0; index < 3; index++)
    await page
      .locator(`.language-project-${index}`)
      .getByRole("button", { name: "언어 도구 켜기", exact: true })
      .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(2);
  await expect.poll(() => actualWorkerCount(page)).toBe(2);
  await expect(
    page.locator(".language-project-2 .ide-language-tools"),
  ).toContainText("worker 두 개를 사용 중");
  await page
    .locator(".language-project-0")
    .getByRole("button", { name: "언어 도구 끄기", exact: true })
    .click();
  await page
    .locator(".language-project-2")
    .getByRole("button", { name: "언어 도구 켜기", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(2);
  await page.evaluate(() =>
    (window as any).ideLanguageTest.session.setLocalViewOnly(true),
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(0);
  await page.evaluate(() =>
    (window as any).ideLanguageTest.session.setLocalViewOnly(false),
  );
  await page
    .locator(".language-project-0")
    .getByRole("button", { name: "언어 도구 켜기", exact: true })
    .click();
  await page.evaluate(() => (window as any).ideLanguageTest.root.unmount());
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).ideLanguageTest.client.ideLanguageRuntimeStats()
            .workers,
      ),
    )
    .toBe(0);
  expect(errors).toEqual([]);
  await writeFile(
    join(directory, "worker-lifetime-result.json"),
    JSON.stringify(
      {
        result: "pass",
        ...(await sourceEvidence(page)),
        checks: [
          "two real Worker budget",
          "third denied until one stopped",
          "local view-only stops all services",
          "last source view unmount terminates worker",
        ],
        browserErrors: errors,
      },
      null,
      2,
    ),
  );
});

test("server viewer and access revocation stop a real managed-project language worker", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const port = await freePort(),
    apiOrigin = `http://127.0.0.1:${port}`,
    data = join(directory, "authority-data"),
    binary = join(
      root,
      "target/debug",
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    );
  await mkdir(data, { recursive: true });
  const log = createWriteStream(join(directory, "authority.log"), {
    flags: "wx",
    mode: 0o600,
  });
  const child: ChildProcess = spawn(
    binary,
    [
      "--bind",
      `127.0.0.1:${port}`,
      "--data-dir",
      data,
      "--web-dir",
      join(root, "apps/web/dist"),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout!.pipe(log, { end: false });
  child.stderr!.pipe(log, { end: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await expect
      .poll(() =>
        fetch(apiOrigin + "/api/health")
          .then((value) => value.status)
          .catch(() => 0),
      )
      .toBe(200);
    const register = async (name: string) =>
      (
        await request.post(apiOrigin + "/api/register", {
          data: {
            name,
            email: `${name}-${randomUUID()}@language.test`,
            password: "language-service-test-123",
          },
        })
      ).json();
    const owner = await register("owner"),
      peer = await register("peer"),
      headers = { Authorization: `Bearer ${owner.token}` };
    const { project } = await (
      await request.post(apiOrigin + "/api/projects", {
        headers,
        data: { title: "Language authority" },
      })
    ).json();
    const role = async (role: string) => {
      expect(
        (
          await request.post(
            `${apiOrigin}/api/projects/${project.id}/members`,
            { headers, data: { email: peer.user.email, role } },
          )
        ).ok(),
      ).toBe(true);
    };
    await role("editor");
    const { canvas } = await (
      await request.post(`${apiOrigin}/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "Language worker permission" },
      })
    ).json();
    await page.route("**/src/main.tsx*", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.goto(origin);
    // The selected authority remains explicit; the app token is never sent to the worker.
    await page.evaluate(
      async ({ auth, apiOrigin, canvasId, helperText, mainText }) => {
        const load = (path: string) => import(path),
          [documents, model, panel, libs, client] = await Promise.all([
            load("/src/document.ts"),
            load("/src/canvasIde.ts"),
            load("/src/CanvasIdePanel.tsx"),
            load("/tests/ide-language-test-libs.ts"),
            load("/src/ideLanguageClient.ts"),
          ]);
        await load("/src/style.css");
        const session = new documents.DocumentSession(canvasId, {
          ...auth,
          scope: "team",
          serverUrl: apiOrigin,
        });
        await new Promise<void>((resolve) => {
          const off = session.subscribe(() => {
            if (session.snapshot().connection === "online") {
              off();
              resolve();
            }
          });
        });
        const project = model.createIdeProject("권한 검사"),
          helper = model.createIdeFile(project.id, "src/도구.ts", helperText),
          main = model.createIdeFile(project.id, "src/main.ts", mainText);
        session.add(project);
        model.addIdeFiles(session, project.id, [helper, main]);
        const { React, ReactDom } = libs,
          reactRoot = ReactDom.createRoot(document.getElementById("root"));
        (window as any).ideLanguageAuthority = {
          session,
          client,
          projectId: project.id,
          helperId: helper.id,
          mainId: main.id,
          root: reactRoot,
        };
        function Harness() {
          const state = React.useSyncExternalStore(
            session.subscribe,
            session.snapshot,
          );
          return state.connection === "denied"
            ? React.createElement("p", null, "권한 회수 · 원문 복구본 보존")
            : React.createElement(
                "main",
                { style: { padding: 20, height: "95vh" } },
                React.createElement(panel.default, {
                  session,
                  object: state.objects.find(
                    (value: any) => value.id === project.id,
                  ),
                }),
              );
        }
        reactRoot.render(React.createElement(Harness));
      },
      { auth: peer, apiOrigin, canvasId: canvas.id, helperText, mainText },
    );
    await page
      .getByRole("button", { name: "언어 도구 켜기", exact: true })
      .click();
    await page
      .getByRole("button", { name: "진단 새로고침", exact: true })
      .click();
    await expect(page.locator(".ide-language-results")).toBeVisible();
    const renameIds = await page.evaluate(async () => {
      const t = (window as any).ideLanguageAuthority,
        load = (path: string) => import(path),
        source = t.session
          .snapshot()
          .objects.find((file: any) => file.id === t.helperId),
        client = t.client.ideLanguageClient(t.session, t.projectId),
        plan = await client.query({
          action: "rename",
          fileId: source.id,
          position: source.text.indexOf("합계"),
          newName: "계산",
        });
      if (plan.result.kind !== "rename") throw Error("rename plan missing");
      (await load("/src/ideLanguageModel.ts")).applyIdeLanguageRename(
        t.session,
        plan.result,
      );
      return { helperId: t.helperId, mainId: t.mainId };
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as any).ideLanguageAuthority.session.snapshot().pending,
        ),
      )
      .toBe(0);
    const renamed = await (
        await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, { headers })
      ).json(),
      currentMain = renamed.objects.find(
        (object: any) => object.id === renameIds.mainId,
      ),
      ownerSuffix = "\r\n// owner wrote after rename";
    expect(
      renamed.objects.find((object: any) => object.id === renameIds.helperId)
        .text,
    ).toContain("계산");
    const ownerWrite = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: renamed.revision,
          operations: [
            {
              type: "textInsert",
              id: renameIds.mainId,
              index: currentMain.text.length,
              text: ownerSuffix,
            },
          ],
        },
      },
    );
    expect(ownerWrite.ok(), await ownerWrite.text()).toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const t = (window as any).ideLanguageAuthority;
          return t.session
            .snapshot()
            .objects.find((object: any) => object.id === t.mainId).text;
        }),
      )
      .toContain(ownerSuffix);
    await page.evaluate(() =>
      (window as any).ideLanguageAuthority.session.undo(),
    );
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as any).ideLanguageAuthority.session.snapshot().pending,
        ),
      )
      .toBe(0);
    const afterUndo = await (
      await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, { headers })
    ).json();
    expect(
      afterUndo.objects.find((object: any) => object.id === renameIds.helperId)
        .text,
    ).toBe(helperText);
    expect(
      afterUndo.objects.find((object: any) => object.id === renameIds.mainId)
        .text,
    ).toBe(mainText + ownerSuffix);
    await role("viewer");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as any
            ).ideLanguageAuthority.client.ideLanguageRuntimeStats().workers,
        ),
      )
      .toBe(0);
    await expect(
      page.getByRole("button", { name: "언어 도구 켜기", exact: true }),
    ).toBeDisabled();
    await role("editor");
    await expect(
      page.getByRole("button", { name: "언어 도구 켜기", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "언어 도구 켜기", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as any
            ).ideLanguageAuthority.client.ideLanguageRuntimeStats().workers,
        ),
      )
      .toBe(1);
    await role("none");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as any
            ).ideLanguageAuthority.client.ideLanguageRuntimeStats().workers,
        ),
      )
      .toBe(0);
    await expect(page.getByText("권한 회수 · 원문 복구본 보존")).toBeVisible();
    const preserved = await page.evaluate(() => {
      const t = (window as any).ideLanguageAuthority;
      return t.session
        .snapshot()
        .objects.find((value: any) => value.id === t.mainId)?.text;
    });
    expect(preserved).toBe(mainText + ownerSuffix);
    await writeFile(
      join(directory, "authority-result.json"),
      JSON.stringify(
        {
          result: "pass",
          ...(await sourceEvidence(page)),
          authority: apiOrigin,
          storage: data,
          serverSha256: createHash("sha256")
            .update(await readFile(binary))
            .digest("hex"),
          checks: [
            "server editor→viewer terminates worker",
            "two actors: cross-file rename undo retains later owner command text",
            "editor restoration explicit restart",
            "access revoke terminates worker and preserves canonical file",
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => child.once("exit", () => resolve()));
    }
    await new Promise<void>((resolve) => log.end(() => resolve()));
  }
});
