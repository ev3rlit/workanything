import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { createServer, type ViteDevServer } from "vite";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import type { IdeProject, IdeViewKind } from "../src/canvasIde";
import type { Auth } from "../src/api";
import type { CanvasObject } from "../src/document";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const binary = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa-server.exe" : "wa-server",
);
const cli = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa.exe" : "wa",
);
// These are public wire-contract fixtures. The browser loads the actual shipped
// model; Node deliberately does not import the browser's persistence providers.
function fixtureObject(kind: string, title: string): CanvasObject {
  return {
    id: randomUUID(),
    kind,
    title,
    x: 80,
    y: 100,
    width: 600,
    height: 420,
    z: 0,
    color: "#ffffff",
    text: "",
    data: {},
    contentVersion: 1,
  };
}
function createIdeProject(title: string) {
  const object = fixtureObject("ide-project", title);
  object.data.ide = {
    namespace: "workanything.ide-project.v1",
    version: 1,
    source: "managed",
    entries: {},
    profiles: { static: { id: "static", kind: "web-static", version: 1 } },
  } satisfies IdeProject;
  return object;
}
function createIdeFile(projectId: string, path: string, text: string) {
  const object = fixtureObject("ide-file", path);
  object.text = text;
  object.data.ideFile = {
    namespace: "workanything.ide-file.v1",
    projectId,
    path,
    mediaType: path.endsWith(".html")
      ? "text/html"
      : path.endsWith(".csv")
        ? "text/csv"
        : path.endsWith(".md")
          ? "text/markdown"
          : "text/javascript",
    encoding: "utf-8",
  };
  return object;
}
function createIdeView(
  projectId: string,
  targetId: string,
  view: IdeViewKind,
  title: string,
) {
  const object = fixtureObject("ide-view", title);
  object.data.ideView = {
    namespace: "workanything.ide-view.v1",
    projectId,
    targetId,
    view,
  };
  return object;
}
async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("임시 포트 할당 실패");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
async function stop(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("테스트 소유 서버 종료 지연"));
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
async function idle(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = (window as any).ideCollab.session.snapshot();
        return {
          connection: state.connection,
          pending: state.pending,
          error: state.error,
        };
      }),
    )
    .toEqual({ connection: "online", pending: 0, error: "" });
}
async function contents(page: Page, fileId: string): Promise<string> {
  return page.evaluate(
    (fileId) =>
      (window as any).ideCollab.session
        .snapshot()
        .objects.find((object: CanvasObject) => object.id === fileId)?.text ??
      "",
    fileId,
  );
}
async function prepared(
  page: Page,
  origin: string,
  auth: Auth,
  canvasId: string,
  viewIds: string[],
) {
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  await page.evaluate(
    async ({ auth, canvasId, viewIds }) => {
      const load = (path: string) => import(path);
      const [documents, model, panel, libs] = await Promise.all([
        load("/src/document.ts"),
        load("/src/canvasIde.ts"),
        load("/src/CanvasIdePanel.tsx"),
        load("/tests/ide-test-libs.ts"),
      ]);
      await load("/src/style.css");
      const { React, ReactDom } = libs;
      const session = new documents.DocumentSession(canvasId, {
        ...auth,
        scope: "team",
        serverUrl: location.origin,
      });
      const root = ReactDom.createRoot(document.getElementById("root"));
      (window as any).ideCollab = { session, model, root };
      function Harness() {
        const state = React.useSyncExternalStore(
          session.subscribe,
          session.snapshot,
        );
        if (state.connection === "denied")
          return React.createElement(
            "p",
            { role: "status" },
            "이 캔버스 접근 권한이 회수되었습니다. 기기 복구본은 보존됩니다.",
          );
        return React.createElement(
          "main",
          {
            style: {
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 12,
              padding: 16,
              height: "100vh",
            },
          },
          ...viewIds.map((viewId: string, index: number) => {
            const object = state.objects.find(
              (object: CanvasObject) => object.id === viewId,
            );
            return React.createElement(
              "section",
              {
                key: viewId,
                className: `ide-collab-${index}`,
                style: {
                  height: 340,
                  border: "1px solid #e1e5eb",
                  minWidth: 0,
                },
              },
              object
                ? React.createElement(panel.CanvasIdeContent, {
                    session,
                    object,
                  })
                : React.createElement("p", null, "파일 수신 중…"),
            );
          }),
        );
      }
      root.render(React.createElement(Harness));
      document.body.style.overflow = "auto";
    },
    { auth, canvasId, viewIds },
  );
  await idle(page);
  await expect(page.locator(".ide-collab-0 .ide-table-view")).toBeVisible();
}

test("Canvas IDE: 실제 두 사용자 코드·CSV 수렴, 개인 undo, 충돌 보존, CLI, 권한, 재시작과 복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const run = join(TEST_RUN_DIR, "ide-collaboration");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const data = join(run, "server-data"),
    restoredData = join(run, "restored-data"),
    apiPort = await freePort(),
    apiOrigin = `http://127.0.0.1:${apiPort}`;
  const contexts = [await browser.newContext(), await browser.newContext()],
    pages = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [];
  pages.forEach((page) =>
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message)),
  );
  let child: ChildProcess | undefined,
    vite: ViteDevServer | undefined,
    launch = 0;
  const evidence: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    isolatedData: data,
    apiOrigin,
    sourceSha256: Object.fromEntries(
      await Promise.all(
        [
          "target/debug/wa-server",
          "target/debug/wa",
          "apps/web/src/canvasIde.ts",
          "apps/web/src/CanvasIdePanel.tsx",
          "apps/web/src/canvasIdeDrafts.ts",
          "apps/web/src/importExport.ts",
          "apps/web/src/content.tsx",
          "apps/web/src/document.ts",
          "crates/wa-core/src/canvas_ide.rs",
        ].map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(join(repository, path)))
            .digest("hex"),
        ]),
      ),
    ),
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      browser: browser.browserType().name(),
      browserVersion: browser.version(),
      viewport: { width: 1440, height: 1000 },
      client:
        "Vite development source modules in independent fresh Chromium contexts",
      network:
        "same-host loopback; no artificial latency/throttling; offline scenario uses Chromium context offline",
    },
    checks: [],
  };
  const checks = evidence.checks as unknown[];
  const start = async (directory: string) => {
    const log = createWriteStream(join(run, `server-${++launch}.log`), {
      flags: "wx",
      mode: 0o600,
    });
    child = spawn(
      binary,
      [
        "--bind",
        `127.0.0.1:${apiPort}`,
        "--data-dir",
        directory,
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
        async () =>
          child?.exitCode !== null
            ? `exit:${child?.exitCode}`
            : fetch(`${apiOrigin}/api/health`)
                .then((response) => response.status)
                .catch(() => 0),
        { timeout: 20_000 },
      )
      .toBe(200);
  };
  const backupCommand = async (args: string[], name: string) => {
    const log = createWriteStream(join(run, name), {
      flags: "wx",
      mode: 0o600,
    });
    const process = spawn(binary, args, {
      cwd: repository,
      stdio: ["ignore", "pipe", "pipe"],
    });
    process.stdout!.pipe(log, { end: false });
    process.stderr!.pipe(log, { end: false });
    const code = await new Promise<number | null>((resolve, reject) => {
      process.once("error", reject);
      process.once("exit", resolve);
    });
    await new Promise<void>((resolve) => log.end(resolve));
    expect(code).toBe(0);
  };
  try {
    await start(data);
    vite = await createServer({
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
    await vite.listen();
    const origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
    evidence.browserOrigin = origin;
    const register = async (name: string): Promise<Auth> => {
      const response = await request.post(`${apiOrigin}/api/register`, {
        data: {
          name,
          email: `${name}-${randomUUID()}@ide.test`,
          password: "ide-integration-password-123",
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const [owner, peer] = await Promise.all([
        register("ide-owner"),
        register("ide-peer"),
      ]),
      headers = { Authorization: `Bearer ${owner.token}` },
      peerHeaders = { Authorization: `Bearer ${peer.token}` };
    const { project: team } = await (
      await request.post(`${apiOrigin}/api/projects`, {
        headers,
        data: { title: "IDE 공동 파일" },
      })
    ).json();
    const setRole = async (role: string) => {
      const response = await request.post(
        `${apiOrigin}/api/projects/${team.id}/members`,
        { headers, data: { email: peer.user.email, role } },
      );
      expect(response.ok(), await response.text()).toBe(true);
    };
    await setRole("editor");
    const { canvas } = await (
      await request.post(`${apiOrigin}/api/projects/${team.id}/canvases`, {
        headers,
        data: { title: "IDE 파일 협업" },
      })
    ).json();
    const project = createIdeProject("일반 웹 파일 협업"),
      html = createIdeFile(
        project.id,
        "index.html",
        '<script type="module" src="./src/main.js"></script>',
      ),
      csv = createIdeFile(
        project.id,
        "data/items.csv",
        "name,speed\r\nfirst,1\r\nsecond,3\r\n",
      ),
      js = createIdeFile(project.id, "src/main.js", "const initial = true;\n"),
      doc = createIdeFile(
        project.id,
        "docs/design.md",
        "# 변경 근거\n같은 프로젝트 파일을 검토합니다.\n",
      );
    const tableView = createIdeView(project.id, csv.id, "table", "파일 표"),
      csvView = createIdeView(project.id, csv.id, "code", "CSV 원문"),
      jsView = createIdeView(project.id, js.id, "code", "JS 원문"),
      docView = createIdeView(project.id, doc.id, "document", "문서 원문");
    const runtimeView = createIdeView(
      project.id,
      "main",
      "runtime",
      "실행 정의",
    );
    (project.data.ide as IdeProject).entries.main = {
      id: "main",
      fileId: html.id,
      profileId: "static",
    };
    const objects = [
      project,
      html,
      csv,
      js,
      doc,
      tableView,
      csvView,
      jsView,
      docView,
      runtimeView,
    ];
    const created = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: objects.map((object) => ({ type: "create", object })),
        },
      },
    );
    expect(created.ok(), await created.text()).toBe(true);
    const read = async (): Promise<{
      revision: string;
      objects: CanvasObject[];
    }> =>
      (
        await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, { headers })
      ).json();
    await Promise.all(
      pages.map((page, index) =>
        prepared(page, origin, index ? peer : owner, canvas.id, [
          tableView.id,
          csvView.id,
          jsView.id,
          docView.id,
        ]),
      ),
    );
    const [p, q] = pages;
    const code = (page: Page) =>
      page.locator(".ide-collab-2 [contenteditable=true]");
    await Promise.all([
      (async () => {
        await code(p).click();
        await code(p).press("ControlOrMeta+Home");
        await p.keyboard.insertText("// owner change\n");
      })(),
      (async () => {
        await code(q).click();
        await code(q).press("ControlOrMeta+End");
        await q.keyboard.insertText("\n// peer change");
      })(),
    ]);
    await Promise.all(pages.map(idle));
    await expect
      .poll(() => contents(p, js.id))
      .toEqual(await contents(q, js.id));
    expect(await contents(p, js.id)).toContain("owner change");
    expect(await contents(p, js.id)).toContain("peer change");
    checks.push({
      id: "COLLAB-01-live-code-convergence",
      result: "pass",
      fileId: js.id,
    });

    await Promise.all(contexts.map((context) => context.setOffline(true)));
    await Promise.all(
      pages.map((page) =>
        expect
          .poll(() =>
            page.evaluate(
              () => (window as any).ideCollab.session.snapshot().connection,
            ),
          )
          .toBe("offline"),
      ),
    );
    const speed = p.getByLabel("data/items.csv 행 1 speed", { exact: true });
    await speed.fill("2.5");
    await speed.press("Tab");
    const csvCode = q.locator(".ide-collab-1 [contenteditable=true]");
    await csvCode.click();
    await csvCode.press("ControlOrMeta+End");
    await csvCode.press("ArrowUp");
    await csvCode.press("End");
    await csvCode.press("Backspace");
    await q.keyboard.insertText("4");
    expect(await contents(p, csv.id)).toBe(
      "name,speed\r\nfirst,2.5\r\nsecond,3\r\n",
    );
    expect(await contents(q, csv.id)).toBe(
      "name,speed\r\nfirst,1\r\nsecond,4\r\n",
    );
    await Promise.all(contexts.map((context) => context.setOffline(false)));
    await Promise.all(pages.map(idle));
    await expect
      .poll(() => contents(p, csv.id))
      .toEqual(await contents(q, csv.id));
    expect(await contents(p, csv.id)).toBe(
      "name,speed\r\nfirst,2.5\r\nsecond,4\r\n",
    );
    await expect(
      q.getByLabel("data/items.csv 행 1 speed", { exact: true }),
    ).toHaveValue("2.5");
    checks.push({
      id: "COLLAB-01-02-offline-code-table-convergence",
      result: "pass",
      fileId: csv.id,
      exactCRLF: true,
    });
    await p.evaluate(() => (window as any).ideCollab.session.undo());
    await Promise.all(pages.map(idle));
    expect(await contents(p, csv.id)).toBe(
      "name,speed\r\nfirst,1\r\nsecond,4\r\n",
    );
    expect(await contents(q, js.id)).toContain("peer change");
    checks.push({ id: "COLLAB-01-user-undo-preserves-peer", result: "pass" });

    await speed.fill("9.75");
    await q.evaluate(
      ({ fileId }) => {
        const t = (window as any).ideCollab,
          before = t.session
            .snapshot()
            .objects.find((object: CanvasObject) => object.id === fileId).text;
        t.model.replaceIdeText(
          t.session,
          fileId,
          before,
          before.replace("first,1", "inserted,8\r\nfirst,1"),
        );
      },
      { fileId: csv.id },
    );
    await idle(q);
    await expect.poll(() => contents(p, csv.id)).toContain("inserted,8");
    await speed.press("Tab");
    await expect(p.locator(".ide-collab-0 [role=alert]")).toContainText(
      "원문을 변경",
    );
    expect(await contents(p, csv.id)).not.toContain("9.75");
    await expect(
      p.getByLabel("data/items.csv 행 1 speed 보존된 초안"),
    ).toHaveValue("9.75");
    checks.push({
      id: "FILE-03-stale-table-cas-draft-preserved",
      result: "pass",
      wrongRowWrite: false,
    });
    await expect
      .poll(() =>
        p.evaluate(
          async ({ viewId, fileId }) => {
            const load = (path: string) => import(path);
            const drafts = await load("/src/canvasIdeDrafts.ts");
            return drafts.ideDraftSnapshot(
              drafts.ideDraftKey(
                (window as any).ideCollab.session,
                viewId,
                fileId,
              ),
            ).pending;
          },
          { viewId: tableView.id, fileId: csv.id },
        ),
      )
      .toBe(false);
    await prepared(p, origin, owner, canvas.id, [
      tableView.id,
      csvView.id,
      jsView.id,
      docView.id,
    ]);
    await expect(
      p.getByLabel("data/items.csv 행 1 speed", { exact: true }),
    ).toHaveValue("9.75");
    expect(await contents(p, csv.id)).not.toContain("9.75");
    checks.push({
      id: "FILE-01-private-stale-draft-reload",
      result: "pass",
      canonicalFileUnchanged: true,
    });

    const current = await read(),
      command = {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: current.revision,
        operations: [
          { type: "textInsert", id: doc.id, index: 0, text: "CLI 검토 기록\n" },
        ],
      };
    const childCli = spawn(
      cli,
      ["apply", "--canvas", canvas.id, "--input", "-"],
      {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: apiOrigin,
          WA_TOKEN: owner.token,
          WA_CONFIG_HOME: join(run, "cli-config"),
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let cliOutput = "",
      cliError = "";
    childCli.stdout!.on("data", (data) => (cliOutput += data));
    childCli.stderr!.on("data", (data) => (cliError += data));
    childCli.stdin!.end(JSON.stringify(command));
    const cliExit = await new Promise<number | null>((resolve, reject) => {
      childCli.once("error", reject);
      childCli.once("exit", resolve);
    });
    expect(cliExit, cliError || cliOutput).toBe(0);
    await Promise.all(pages.map(idle));
    await expect.poll(() => contents(q, doc.id)).toContain("CLI 검토 기록");
    await writeFile(join(run, "cli-result.json"), cliOutput, {
      flag: "wx",
      mode: 0o600,
    });
    checks.push({ id: "COLLAB-01-cli-common-writer", result: "pass" });

    const exported = await p.evaluate(
      async ({ projectId, viewId, teamId, jsId }) => {
        const load = (path: string) => import(path),
          t = (window as any).ideCollab;
        const transfer = await load("/src/importExport.ts");
        const context = {
          session: t.session,
          projectId: teamId,
          title: "IDE portable input",
        };
        const asset = await transfer.uploadAsset(
          new Blob([new Uint8Array([0, 1, 2, 255, 13, 10])], {
            type: "application/octet-stream",
          }),
          "sample.bin",
          context,
        );
        const binary = t.model.createIdeFile(
          projectId,
          "assets/sample.bin",
          "",
          { assetRef: asset },
        );
        const lock = t.model.createIdeFile(
          projectId,
          "dependencies.lock.json",
          '{"profile":"web-static","version":1}',
        );
        const archived = t.model.createIdeFile(
          projectId,
          "data/archived.txt",
          "삭제 후에도 보존한 원문",
        );
        t.model.addIdeFiles(t.session, projectId, [binary, lock, archived]);
        t.model.setIdeFileDeleted(t.session, archived.id, true);
        const manifest = t.model.readIdeProject(
          t.session
            .snapshot()
            .objects.find((object: CanvasObject) => object.id === projectId),
        );
        t.session.update(projectId, {
          data: {
            ide: {
              ...manifest,
              profiles: {
                ...manifest.profiles,
                static: { ...manifest.profiles.static, lockFileId: lock.id },
              },
            },
          },
        });
        const source = t.session
          .snapshot()
          .objects.find((object: CanvasObject) => object.id === jsId);
        t.model.replaceIdeText(
          t.session,
          jsId,
          source.text,
          source.text + `\n// literal asset identifier: ${asset}`,
        );
        const result = {
          ...t.session
            .snapshot()
            .objects.find((object: CanvasObject) => object.id === viewId),
          id: crypto.randomUUID(),
          kind: "image",
          title: "원본 실행 고정 결과",
          data: {
            url: asset,
            ideResult: {
              projectId,
              entryId: "main",
              snapshotId: "kept-historical-snapshot",
            },
          },
        };
        t.session.add(result);
        await t.session.flushLocal();
        const all = t.session.snapshot().objects;
        const selected = all.find(
          (object: CanvasObject) => object.id === viewId,
        );
        const selectedBytes = await transfer.portableBundle(
            [selected, result],
            context,
          ),
          wholeBytes = await transfer.portableBundle(all, context);
        const encode = (bytes: Uint8Array) => {
          let binary = "";
          for (let index = 0; index < bytes.length; index += 8192)
            binary += String.fromCharCode(
              ...bytes.subarray(index, index + 8192),
            );
          return btoa(binary);
        };
        return {
          selectedBase64: encode(selectedBytes),
          wholeBase64: encode(wholeBytes),
          sourceIds: all.map((object: CanvasObject) => object.id),
          sourceProjectId: projectId,
          sourceText: t.session
            .snapshot()
            .objects.find((object: CanvasObject) => object.id === jsId).text,
          sourceAsset: asset,
        };
      },
      {
        projectId: project.id,
        viewId: jsView.id,
        teamId: team.id,
        jsId: js.id,
      },
    );
    await Promise.all(pages.map(idle));
    await writeFile(
      join(run, "selected-project.wa.zip"),
      Buffer.from(exported.selectedBase64, "base64"),
      { flag: "wx", mode: 0o600 },
    );
    await writeFile(
      join(run, "whole-document.wa.zip"),
      Buffer.from(exported.wholeBase64, "base64"),
      { flag: "wx", mode: 0o600 },
    );
    const freshContext = await browser.newContext();
    contexts.push(freshContext);
    const fresh = await freshContext.newPage();
    let sourceApiRequests = 0;
    fresh.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    await fresh.route("**/api/**", (route) => {
      sourceApiRequests++;
      return route.abort();
    });
    await fresh.route("**/src/main.tsx*", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await fresh.goto(origin);
    const imported = await fresh.evaluate(async (input) => {
      const load = (path: string) => import(path);
      const [documents, model, transfer, store, assetSource, libs, panel] =
        await Promise.all([
          load("/src/document.ts"),
          load("/src/canvasIde.ts"),
          load("/src/importExport.ts"),
          load("/src/personalStore.ts"),
          load("/src/assetSource.ts"),
          load("/tests/ide-test-libs.ts"),
          load("/src/CanvasIdePanel.tsx"),
        ]);
      await load("/src/style.css");
      await store.ensurePersonalWorkspace();
      const auth = await store.personalAuth(),
        project = await store.createPersonalProject("새 개인 복원 저장소");
      const decode = (value: string) =>
        Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
      const reports = [];
      let rendered: any;
      for (const [name, bytes] of [
        ["선택 프로젝트", input.selectedBase64],
        ["전체 문서", input.wholeBase64],
      ]) {
        const canvas = await store.createPersonalCanvas(project.id, name),
          session = new documents.DocumentSession(canvas.id, auth);
        await new Promise<void>((resolve) => {
          const check = () => {
            if (session.snapshot().localReady) {
              unsubscribe();
              resolve();
            }
          };
          const unsubscribe = session.subscribe(check);
          check();
        });
        const report = await transfer.readBundle(decode(bytes), {
          session,
          projectId: project.id,
          title: name,
        });
        transfer.applyImported(session, report.objects);
        await session.flushLocal();
        const objects = session.snapshot().objects,
          logical = objects.find(
            (object: CanvasObject) => object.kind === "ide-project",
          ),
          manifest = model.readIdeProject(logical);
        const files = model.ideFiles(objects, logical.id, true),
          source = files.find(
            (file: CanvasObject) =>
              model.readIdeFile(file).path === "src/main.js",
          ),
          binary = files.find(
            (file: CanvasObject) =>
              model.readIdeFile(file).path === "assets/sample.bin",
          ),
          lock = files.find(
            (file: CanvasObject) =>
              model.readIdeFile(file).path === "dependencies.lock.json",
          );
        const blob = await assetSource.readAsset(
          model.readIdeFile(binary).assetRef,
          "",
        );
        const snapshot = await model.createIdeSnapshot(
          session,
          logical.id,
          "main",
        );
        reports.push({
          ids: objects.map((object: CanvasObject) => object.id),
          projectId: logical.id,
          sourceText: source.text,
          binaryRef: model.readIdeFile(binary).assetRef,
          binaryBytes: [...new Uint8Array(await blob.arrayBuffer())],
          lockFileId: manifest.profiles.static.lockFileId,
          actualLockId: lock.id,
          runtimeTarget: model.readIdeView(
            objects.find(
              (object: CanvasObject) =>
                model.readIdeView(object)?.view === "runtime",
            ),
          )?.targetId,
          archived: model.readIdeFile(
            files.find(
              (file: CanvasObject) =>
                model.readIdeFile(file).path === "data/archived.txt",
            ),
          ).deleted,
          historical: objects.find(
            (object: CanvasObject) => object.kind === "image",
          )?.data.ideResult,
          warnings: report.warnings,
          snapshotId: snapshot.id,
          canvasId: canvas.id,
        });
        if (!rendered)
          rendered = { session, objects, logical, model, panel, libs };
        else session.destroy();
      }
      const { React, ReactDom } = rendered.libs;
      const root = ReactDom.createRoot(document.getElementById("root"));
      function Preview() {
        const state = React.useSyncExternalStore(
          rendered.session.subscribe,
          rendered.session.snapshot,
        );
        return React.createElement(
          "main",
          {
            style: {
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 16,
              padding: 16,
            },
          },
          ...state.objects
            .filter(
              (object: CanvasObject) =>
                rendered.model.readIdeView(object)?.view === "code" ||
                rendered.model.readIdeView(object)?.view === "table",
            )
            .map((object: CanvasObject) =>
              React.createElement(
                "section",
                {
                  key: object.id,
                  style: {
                    minWidth: 0,
                    height: 360,
                    border: "1px solid #e1e5eb",
                  },
                },
                React.createElement(rendered.panel.CanvasIdeContent, {
                  object,
                  session: rendered.session,
                }),
              ),
            ),
        );
      }
      root.render(React.createElement(Preview));
      (window as any).idePortable = {
        ...rendered,
        root,
        store,
        documents,
        auth,
        reports,
      };
      return reports;
    }, exported);
    for (const restored of imported) {
      expect(
        restored.ids.some((id: string) => exported.sourceIds.includes(id)),
      ).toBe(false);
      expect(restored.projectId).not.toBe(exported.sourceProjectId);
      expect(restored.sourceText).toBe(exported.sourceText);
      expect(restored.binaryRef).toMatch(/^personal-asset:/);
      expect(restored.binaryRef).not.toBe(exported.sourceAsset);
      expect(restored.binaryBytes).toEqual([0, 1, 2, 255, 13, 10]);
      expect(restored.lockFileId).toBe(restored.actualLockId);
      expect(restored.archived).toBe(true);
      expect(restored.snapshotId).toHaveLength(64);
      expect(restored.historical).toEqual({
        projectId: project.id,
        entryId: "main",
        snapshotId: "kept-historical-snapshot",
      });
      expect(restored.warnings.join(" ")).toContain("원본 snapshot");
    }
    expect(imported[0].runtimeTarget).toBe("main");
    expect(imported[1].runtimeTarget).toBe("main");
    expect(sourceApiRequests).toBe(0);
    await expect(
      fresh.getByLabel("data/items.csv 행 1 speed", { exact: true }),
    ).toBeVisible();
    await fresh.screenshot({
      path: artifactPath("ide-portable-fresh-personal-store.png"),
    });
    checks.push({
      id: "KEEP-01-selected-and-whole-portable-browser-import",
      result: "pass",
      sourceApiRequests,
      independentBrowserContext: true,
      sourceIdsRemapped: true,
      binaryAssetRestored: true,
      lockAndTombstoneRestored: true,
      historicalSnapshotPreserved: true,
      restoredDocuments: imported.map((item) => item.canvasId),
      limitation:
        "separate Chromium profile on same host and same source web build; external installation and historical full-run inputs are not covered",
    });

    await setRole("viewer");
    await expect
      .poll(() =>
        q.evaluate(() => (window as any).ideCollab.session.snapshot().role),
      )
      .toBe("viewer");
    await expect(
      q.getByLabel("data/items.csv 행 1 speed", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await expect(
      q.locator(".ide-collab-2 .cm-content[contenteditable=false]"),
    ).toBeVisible();
    const forbidden = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers: peerHeaders,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            { type: "textInsert", id: js.id, index: 0, text: "forbidden" },
          ],
        },
      },
    );
    expect(forbidden.status()).toBe(403);
    await setRole("none");
    await expect
      .poll(() =>
        q.evaluate(
          () => (window as any).ideCollab.session.snapshot().connection,
        ),
      )
      .toBe("denied");
    await expect(q.getByRole("status")).toContainText("기기 복구본은 보존");
    expect(await contents(q, doc.id)).toContain("CLI 검토 기록");
    checks.push({
      id: "COLLAB-02-permission-viewer-revoke",
      result: "pass",
      serverDeniedWrite: forbidden.status(),
      localRecoveryRetained: true,
    });
    await p.screenshot({ path: artifactPath("ide-collaboration-owner.png") });
    await q.screenshot({
      path: artifactPath("ide-collaboration-revoked-peer.png"),
    });

    await setRole("editor");
    await q.evaluate(() => (window as any).ideCollab.session.retryConnection());
    await Promise.all(pages.map(idle));
    const authored = JSON.stringify((await read()).objects);
    await stop(child);
    child = undefined;
    await start(data);
    await Promise.all(pages.map(idle));
    expect(JSON.stringify((await read()).objects)).toBe(authored);
    checks.push({
      id: "COLLAB-02-server-restart-file-view-recovery",
      result: "pass",
    });
    const backup = join(run, "backup.zip");
    await stop(child);
    child = undefined;
    await backupCommand(
      ["--data-dir", data, "backup", "--output", backup],
      "backup.log",
    );
    await backupCommand(
      ["--data-dir", restoredData, "restore", "--input", backup],
      "restore.log",
    );
    await start(restoredData);
    await Promise.all(pages.map(idle));
    expect(JSON.stringify((await read()).objects)).toBe(authored);
    await prepared(q, origin, peer, canvas.id, [
      tableView.id,
      csvView.id,
      jsView.id,
      docView.id,
    ]);
    await expect.poll(() => contents(q, doc.id)).toContain("CLI 검토 기록");
    checks.push({
      id: "KEEP-01-same-host-backup-fresh-store-reopen",
      result: "pass",
      backup,
      restoredData,
      limitation:
        "same OS and localhost; separate installation, runtime dependencies and network-blocked selfhosting are not covered",
    });
    expect(errors).toEqual([]);
    evidence.result = "pass";
    evidence.finishedAt = new Date().toISOString();
    await writeFile(
      join(run, "document-final.json"),
      JSON.stringify((await read()).objects, null, 2),
      { flag: "wx", mode: 0o600 },
    );
  } catch (failure) {
    evidence.result = "fail";
    evidence.error = failure instanceof Error ? failure.stack : String(failure);
    throw failure;
  } finally {
    evidence.browserErrors = errors;
    await writeFile(
      join(run, "evidence.json"),
      JSON.stringify(evidence, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    await Promise.all(contexts.map((context) => context.close()));
    await vite?.close();
    await stop(child);
  }
});
