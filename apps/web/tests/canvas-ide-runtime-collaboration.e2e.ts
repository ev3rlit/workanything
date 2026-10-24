import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import type { Server } from "node:http";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { createServer, type ViteDevServer } from "vite";
import { createIdeHost } from "../../ide-host/main.mjs";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import type { Auth } from "../src/api";
import type { CanvasObject } from "../src/document";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const binary = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa-server.exe" : "wa-server",
);
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
type PreparedRun = {
  id: string;
  snapshotId: string;
  url: string;
  nonce: string;
};
function object(kind: string, title: string): CanvasObject {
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
function projectFixture() {
  const project = object("ide-project", "공동 소스 · 개인 실행"),
    html = object("ide-file", "index.html"),
    js = object("ide-file", "src/main.js"),
    csv = object("ide-file", "data/products.csv"),
    runtime = object("ide-view", "독립 실행"),
    table = object("ide-view", "공동 CSV 파일"),
    code = object("ide-view", "공동 JS 파일");
  project.data.ide = {
    namespace: "workanything.ide-project.v1",
    version: 1,
    source: "managed",
    entries: { main: { id: "main", fileId: html.id, profileId: "static" } },
    profiles: { static: { id: "static", kind: "web-static", version: 1 } },
  };
  html.text =
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>body{background:#193443;color:#f5f6ec;font:18px system-ui;padding:24px}button,input{font:inherit;padding:7px}strong{color:#f2d376}label{display:block;margin:18px 0}#counter{font-size:28px}</style></head><body><h1>같은 파일, 별도의 실행</h1><p id="revision">준비 중</p><p>상품 가격 <strong id="price">준비 중</strong></p><p>이 실행의 카운터 <output id="counter">0</output></p><button id="increment" type="button">이 실행에서 증가</button><label>이 실행의 메모 <input id="private-note" aria-label="이 실행의 메모"></label><script type="module" src="./src/main.js"></script></body></html>';
  js.text = [
    'const label = "버전 A";',
    "const source = await (await fetch(new URL('../data/products.csv', import.meta.url))).text();",
    "const row = source.trim().split(String.fromCharCode(10))[1].split(',');",
    "document.querySelector('#revision').textContent = label;",
    "document.querySelector('#price').textContent = row[1];",
    "let count = 0;",
    "document.querySelector('#increment').addEventListener('click', () => { count++; document.querySelector('#counter').textContent = String(count); });",
    "console.log('project source ready');",
  ].join(String.fromCharCode(10));
  csv.text = ["name,price", "연필,1000", ""].join(String.fromCharCode(10));
  for (const [file, path, mediaType] of [
    [html, "index.html", "text/html"],
    [js, "src/main.js", "text/javascript"],
    [csv, "data/products.csv", "text/csv"],
  ] as const)
    file.data.ideFile = {
      namespace: "workanything.ide-file.v1",
      projectId: project.id,
      path,
      mediaType,
      encoding: "utf-8",
    };
  for (const [view, targetId, kind] of [
    [runtime, "main", "runtime"],
    [table, csv.id, "table"],
    [code, js.id, "code"],
  ])
    (view as CanvasObject).data.ideView = {
      namespace: "workanything.ide-view.v1",
      projectId: project.id,
      targetId,
      view: kind,
    };
  return {
    project,
    html,
    js,
    csv,
    runtime,
    table,
    code,
    objects: [project, html, js, csv, runtime, table, code],
  };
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
      reject(Error("테스트 서버 종료 지연"));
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
        const state = (window as any).runtimeCollab.session.snapshot();
        return {
          connection: state.connection,
          pending: state.pending,
          error: state.error,
        };
      }),
    )
    .toEqual({ connection: "online", pending: 0, error: "" });
}
async function prepared(
  page: Page,
  origin: string,
  hostOrigin: string,
  token: string,
  auth: Auth,
  canvasId: string,
  ids: { runtime: string; table: string; code: string },
) {
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  await page.evaluate(
    async ({ hostOrigin, token, auth, canvasId, ids }) => {
      const load = (path: string) => import(path);
      const [documents, model, panels, runtimes, api, libs] = await Promise.all(
        [
          load("/src/document.ts"),
          load("/src/canvasIde.ts"),
          load("/src/CanvasIdePanel.tsx"),
          load("/src/CanvasIdeRuntime.tsx"),
          load("/src/api.ts"),
          load("/tests/ide-test-libs.ts"),
        ],
      );
      await load("/src/style.css");
      const { React, ReactDom } = libs;
      const selectedAuth = {
          ...auth,
          scope: "team",
          serverUrl: location.origin,
        },
        session = new documents.DocumentSession(canvasId, selectedAuth);
      sessionStorage.setItem(
        `workanything.ide-host.v1.${api.authScope(selectedAuth)}`,
        JSON.stringify({ origin: hostOrigin, token }),
      );
      const root = ReactDom.createRoot(document.getElementById("root")),
        messages: any[] = [];
      (window as any).runtimeCollab = { session, model, root, messages };
      window.addEventListener("message", (event) => {
        const value = event.data;
        if (value?.channel === "workanything.ide.v1" && value.type === "ready")
          messages.push({
            runId: value.runId,
            nonce: value.nonce,
            snapshotId: value.snapshotId,
            origin: event.origin,
            actualFrame:
              event.source ===
              document.querySelector<HTMLIFrameElement>(
                ".runtime-collab-view iframe",
              )?.contentWindow,
          });
      });
      function Harness() {
        const state = React.useSyncExternalStore(
            session.subscribe,
            session.snapshot,
          ),
          target = (id: string) =>
            state.objects.find((object: CanvasObject) => object.id === id);
        if (state.connection === "denied")
          return React.createElement(
            "p",
            { role: "status" },
            "접근 권한 회수 · 이 기기의 소스 복구본은 보존됨",
          );
        return React.createElement(
          "main",
          {
            style: {
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gridTemplateRows: "520px 300px",
              padding: 12,
              gap: 12,
              height: "100vh",
              boxSizing: "border-box",
            },
          },
          React.createElement(
            "section",
            {
              className: "runtime-collab-view",
              style: {
                gridColumn: "1 / -1",
                minWidth: 0,
                border: "1px solid #e1e5eb",
              },
            },
            target(ids.runtime)
              ? React.createElement(runtimes.default, {
                  session,
                  object: target(ids.runtime),
                })
              : React.createElement("p", null, "공동 소스 수신 중…"),
          ),
          React.createElement(
            "section",
            {
              className: "runtime-collab-table",
              style: { minWidth: 0, border: "1px solid #e1e5eb" },
            },
            target(ids.table)
              ? React.createElement(panels.CanvasIdeContent, {
                  session,
                  object: target(ids.table),
                })
              : null,
          ),
          React.createElement(
            "section",
            {
              className: "runtime-collab-code",
              style: { minWidth: 0, border: "1px solid #e1e5eb" },
            },
            target(ids.code)
              ? React.createElement(panels.CanvasIdeContent, {
                  session,
                  object: target(ids.code),
                })
              : null,
          ),
        );
      }
      root.render(React.createElement(Harness));
    },
    { hostOrigin, token, auth, canvasId, ids },
  );
  await idle(page);
  await expect(
    page.getByRole("button", { name: "실행", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", {
      name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      exact: true,
    })
    .check();
  await expect(
    page.getByRole("button", { name: "실행", exact: true }),
  ).toBeEnabled();
}

test("Canvas IDE COLLAB-03: 공동 파일과 분리된 두 사용자의 실제 웹 실행·입력·watch·중지·권한 회수", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const runDirectory = join(TEST_RUN_DIR, "ide-runtime-collaboration");
  await mkdir(runDirectory, { recursive: true, mode: 0o700 });
  const apiPort = await freePort(),
    apiOrigin = `http://127.0.0.1:${apiPort}`,
    dataDirectory = join(runDirectory, "server-data"),
    token = `runtime-collab-host-${randomUUID()}-${randomUUID()}`;
  const contexts = [
      await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
      await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
    ],
    pages = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [],
    requests: PreparedRun[][] = [[], []],
    resourceCookies: boolean[] = [];
  pages.forEach((page) =>
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message)),
  );
  let child: ChildProcess | undefined,
    vite: ViteDevServer | undefined,
    host: Server | undefined,
    hostOrigin = "",
    origin = "";
  const evidence: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    isolatedData: dataDirectory,
    apiOrigin,
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      browser: browser.browserType().name(),
      browserVersion: browser.version(),
      viewport: { width: 1440, height: 1000 },
      participants: 2,
      canvases: 1,
      storage:
        "fresh independent Chromium contexts and same real team server; separate localhost opaque snapshot frames",
      network:
        "same-host loopback without injected latency/throttling; trusted static project network permission explicitly checked per participant",
    },
    sourceSha256: Object.fromEntries(
      await Promise.all(
        [
          "target/debug/wa-server",
          "crates/wa-core/src/canvas_ide.rs",
          "crates/wa-server/src/store.rs",
          "crates/wa-server/src/routes.rs",
          "apps/web/src/CanvasIdeRuntime.tsx",
          "apps/web/src/canvasIde.ts",
          "apps/web/src/document.ts",
          "apps/web/src/canvasIdeDrafts.ts",
          "apps/ide-host/main.mjs",
        ].map(async (path) => [
          path,
          hash(await readFile(join(repository, path))),
        ]),
      ),
    ),
    checks: [],
    limitations:
      "Trusted web-static localhost profile with operator host key. This test does not validate the new native/build host, hostile-user host-key partitioning, or external installation.",
  };
  const checks = evidence.checks as unknown[];
  const frame = (page: Page) =>
    page.frameLocator('.runtime-collab-view iframe[title="main 실행 화면"]');
  const current = async (index: number) => {
    const url = await pages[index]
      .locator(".runtime-collab-view iframe")
      .getAttribute("src");
    await expect
      .poll(() => requests[index].some((record) => record.url === url))
      .toBe(true);
    return requests[index].find((record) => record.url === url)!;
  };
  const safeIdentity = (run: PreparedRun) => ({
    runId: run.id,
    snapshotId: run.snapshotId,
    urlSha256: hash(run.url),
    nonceSha256: hash(run.nonce),
  });
  const probe = async (url: string) => {
    const target = new URL(url);
    const hostname = target.host;
    target.hostname = "127.0.0.1";
    return (
      await request.get(target.href, { headers: { Host: hostname } })
    ).status();
  };
  try {
    const log = createWriteStream(join(runDirectory, "server.log"), {
      flags: "wx",
      mode: 0o600,
    });
    child = spawn(
      binary,
      [
        "--bind",
        `127.0.0.1:${apiPort}`,
        "--data-dir",
        dataDirectory,
        "--web-dir",
        join(repository, "apps/web/dist"),
      ],
      { cwd: repository, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout!.pipe(log, { end: false });
    child.stderr!.pipe(log, { end: false });
    child.once("exit", () => log.end());
    await expect
      .poll(() =>
        fetch(`${apiOrigin}/api/health`)
          .then((response) => response.status)
          .catch(() => 0),
      )
      .toBe(200);
    vite = await createServer({
      root: join(repository, "apps/web"),
      cacheDir: join(runDirectory, "vite-cache"),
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
    origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
    evidence.browserOrigin = origin;
    host = createIdeHost({ token, appOrigin: origin, port: 0 });
    host.on("request", (request) => {
      if (request.url?.startsWith("/r/"))
        resourceCookies.push(Boolean(request.headers.cookie));
    });
    await new Promise<void>((resolve, reject) => {
      host!.once("error", reject);
      host!.listen(0, "127.0.0.1", resolve);
    });
    const address = host.address();
    if (!address || typeof address === "string")
      throw Error("실행 호스트 포트 없음");
    hostOrigin = `http://localhost:${address.port}`;
    evidence.runtimeOrigin = hostOrigin;
    pages.forEach((page, index) =>
      page.on("response", async (response) => {
        if (
          response.url() === hostOrigin + "/runs" &&
          response.request().method() === "POST" &&
          response.status() === 201
        ) {
          const value = await response.json(),
            input = response.request().postDataJSON();
          requests[index].push({ ...value, nonce: input.nonce });
        }
      }),
    );
    const register = async (name: string): Promise<Auth> => {
      const response = await request.post(`${apiOrigin}/api/register`, {
        data: {
          name,
          email: `${name}-${randomUUID()}@runtime-collab.test`,
          password: "runtime-collaboration-password-123",
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const [owner, peer] = await Promise.all([
        register("runtime-owner"),
        register("runtime-peer"),
      ]),
      headers = { Authorization: `Bearer ${owner.token}` },
      peerHeaders = { Authorization: `Bearer ${peer.token}` };
    const { project: team } = await (
      await request.post(`${apiOrigin}/api/projects`, {
        headers,
        data: { title: "독립 실행 협업" },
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
          data: { title: "같은 소스·다른 실행" },
        })
      ).json(),
      fixture = projectFixture();
    const seeded = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: fixture.objects.map((object) => ({
            type: "create",
            object,
          })),
        },
      },
    );
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const read = async () =>
      (
        await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, { headers })
      ).json();
    evidence.canvasId = canvas.id;
    evidence.logicalProjectId = fixture.project.id;
    evidence.initialObjects = (await read()).objects.length;
    const ownerCookie = `owner-cookie-${randomUUID()}`,
      peerCookie = `peer-cookie-${randomUUID()}`,
      ownerNote = `PRIVATE_OWNER_INPUT_${randomUUID()}`,
      peerNote = `PRIVATE_PEER_INPUT_${randomUUID()}`;
    await Promise.all(
      contexts.map((context, index) =>
        context.addCookies([
          {
            name: "workanything-test-private",
            value: index ? peerCookie : ownerCookie,
            url: origin,
          },
        ]),
      ),
    );
    await Promise.all(
      pages.map((page, index) =>
        prepared(
          page,
          origin,
          hostOrigin,
          token,
          index ? peer : owner,
          canvas.id,
          {
            runtime: fixture.runtime.id,
            table: fixture.table.id,
            code: fixture.code.id,
          },
        ),
      ),
    );
    evidence.visibility = await Promise.all(
      pages.map((page) => page.evaluate(() => document.visibilityState)),
    );
    expect(
      await Promise.all(pages.map((page) => page.locator("iframe").count())),
    ).toEqual([0, 0]);
    await Promise.all(
      pages.map((page) =>
        page.getByRole("button", { name: "실행", exact: true }).click(),
      ),
    );
    await Promise.all(
      pages.map((page) =>
        expect(frame(page).locator("#price")).toHaveText("1000"),
      ),
    );
    const initial = await Promise.all([current(0), current(1)]);
    expect(initial[0].id).not.toBe(initial[1].id);
    expect(initial[0].url).not.toBe(initial[1].url);
    expect(initial[0].nonce).not.toBe(initial[1].nonce);
    expect(initial[0].snapshotId).toBe(initial[1].snapshotId);
    for (let index = 0; index < pages.length; index++) {
      const message = await pages[index].evaluate(
        (runId) =>
          (window as any).runtimeCollab.messages.find(
            (message: any) => message.runId === runId,
          ),
        initial[index].id,
      );
      expect(message.origin).toBe("null");
      expect(message.actualFrame).toBe(true);
      expect(message.nonce).toBe(initial[index].nonce);
    }
    checks.push({
      id: "COLLAB-03-same-sources-independent-real-runs",
      result: "pass",
      runs: initial.map(safeIdentity),
      sameInitialSnapshot: true,
    });

    const [p, q] = pages;
    await p.getByRole("button", { name: "입력 시작", exact: true }).click();
    await frame(p)
      .getByRole("button", { name: "이 실행에서 증가", exact: true })
      .click({ clickCount: 3 });
    await frame(p)
      .getByLabel("이 실행의 메모", { exact: true })
      .fill(ownerNote);
    await expect(frame(p).locator("#counter")).toHaveText("3");
    await expect(frame(q).locator("#counter")).toHaveText("0");
    await expect(
      frame(q).getByLabel("이 실행의 메모", { exact: true }),
    ).toHaveValue("");
    await q.getByRole("button", { name: "입력 시작", exact: true }).click();
    await frame(q)
      .getByRole("button", { name: "이 실행에서 증가", exact: true })
      .click({ clickCount: 2 });
    await frame(q).getByLabel("이 실행의 메모", { exact: true }).fill(peerNote);
    await p.keyboard.press("Escape");
    await expect(
      p.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeFocused();
    await expect(
      q.getByRole("button", {
        name: "입력 사용 중 · Esc로 돌아가기",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      frame(p).getByLabel("이 실행의 메모", { exact: true }),
    ).toHaveValue(ownerNote);
    await expect(frame(q).locator("#counter")).toHaveText("2");
    const isolation = await Promise.all(
      pages.map((page) =>
        frame(page)
          .locator("body")
          .evaluate(() => {
            let parentDenied = false,
              localDenied = false,
              sessionDenied = false,
              cookieDenied = false;
            try {
              void parent.document.body;
            } catch {
              parentDenied = true;
            }
            try {
              localStorage.setItem("project-isolation", "not-shared");
            } catch {
              localDenied = true;
            }
            try {
              sessionStorage.setItem("project-isolation", "not-shared");
            } catch {
              sessionDenied = true;
            }
            try {
              document.cookie = "project-isolation=not-shared";
              void document.cookie;
            } catch {
              cookieDenied = true;
            }
            return { parentDenied, localDenied, sessionDenied, cookieDenied };
          }),
      ),
    );
    expect(isolation).toEqual(
      [0, 1].map(() => ({
        parentDenied: true,
        localDenied: true,
        sessionDenied: true,
        cookieDenied: true,
      })),
    );
    expect(
      (await contexts[0].cookies(origin)).find(
        (cookie) => cookie.name === "workanything-test-private",
      )?.value,
    ).toBe(ownerCookie);
    expect(
      (await contexts[1].cookies(origin)).find(
        (cookie) => cookie.name === "workanything-test-private",
      )?.value,
    ).toBe(peerCookie);
    expect(resourceCookies.every((value) => !value)).toBe(true);
    checks.push({
      id: "COLLAB-03-private-input-focus-cookie-storage",
      result: "pass",
      ownerCounter: 3,
      peerCounter: 2,
      isolation,
      appCookiesUnchanged: true,
      appCookiesSentToRuntime: false,
    });

    await q.keyboard.press("Escape");
    await p
      .getByRole("checkbox", { name: "저장 후 다시 실행", exact: true })
      .check();
    await expect(
      q.getByRole("checkbox", { name: "저장 후 다시 실행", exact: true }),
    ).not.toBeChecked();
    const price = q.getByLabel("data/products.csv 행 1 price", { exact: true });
    await price.fill("2500");
    await price.press("Tab");
    await Promise.all(pages.map(idle));
    await expect(frame(p).locator("#price")).toHaveText("2500");
    await expect(frame(q).locator("#price")).toHaveText("1000");
    await expect(
      frame(q).getByLabel("이 실행의 메모", { exact: true }),
    ).toHaveValue(peerNote);
    await expect(frame(q).locator("#counter")).toHaveText("2");
    const csvWatched = await current(0);
    expect(csvWatched.id).not.toBe(initial[0].id);
    expect((await current(1)).id).toBe(initial[1].id);
    const updatedSource = fixture.js.text.replace(
      'const label = "버전 A";',
      'const label = "버전 B";',
    );
    await p.locator(".runtime-collab-code .cm-content").fill(updatedSource);
    await Promise.all(pages.map(idle));
    await expect(frame(p).locator("#revision")).toHaveText("버전 B");
    await expect(frame(q).locator("#revision")).toHaveText("버전 A");
    const watched = await current(0);
    expect(watched.id).not.toBe(csvWatched.id);
    expect((await current(1)).id).toBe(initial[1].id);
    await expect(q.locator(".runtime-collab-code .cm-content")).toContainText(
      'const label = "버전 B";',
    );
    await expect(q.locator(".runtime-collab-view [role=status]")).toContainText(
      "소스가 바뀐 이전 화면",
    );
    checks.push({
      id: "COLLAB-03-shared-source-only-approved-watch-restarts",
      result: "pass",
      ownerRun: safeIdentity(watched),
      peerRun: safeIdentity(initial[1]),
      sharedPrice: "2500",
      peerDisplayRetained: "1000",
      ownerDisplayRevision: "버전 B",
      peerDisplayRevision: "버전 A",
    });
    await p.screenshot({ path: artifactPath("ide-runtime-owner-watch.png") });
    await q.screenshot({ path: artifactPath("ide-runtime-peer-manual.png") });

    await p.getByRole("button", { name: "입력 시작", exact: true }).click();
    await frame(p)
      .getByRole("button", { name: "이 실행에서 증가", exact: true })
      .click();
    await frame(p)
      .getByLabel("이 실행의 메모", { exact: true })
      .fill(ownerNote);
    await p.keyboard.press("Escape");
    await q.getByRole("button", { name: "중지", exact: true }).click();
    await expect(q.locator("iframe")).toHaveCount(0);
    await expect.poll(() => probe(initial[1].url)).toBe(404);
    expect((await current(0)).id).toBe(watched.id);
    await expect(frame(p).locator("#counter")).toHaveText("1");
    await expect(
      frame(p).getByLabel("이 실행의 메모", { exact: true }),
    ).toHaveValue(ownerNote);
    await q.getByRole("button", { name: "실행", exact: true }).click();
    await expect(frame(q).locator("#price")).toHaveText("2500");
    await expect(frame(q).locator("#revision")).toHaveText("버전 B");
    await expect(frame(q).locator("#counter")).toHaveText("0");
    await expect(
      frame(q).getByLabel("이 실행의 메모", { exact: true }),
    ).toHaveValue("");
    const restarted = await current(1);
    expect(restarted.id).not.toBe(initial[1].id);
    expect(restarted.nonce).not.toBe(initial[1].nonce);
    expect((await current(0)).id).toBe(watched.id);
    checks.push({
      id: "COLLAB-03-peer-stop-restart-independent",
      result: "pass",
      ownerRunUnchanged: safeIdentity(watched),
      peerRestart: safeIdentity(restarted),
      stoppedPeerResourceStatus: 404,
    });

    await setRole("viewer");
    await expect
      .poll(() =>
        q.evaluate(() => (window as any).runtimeCollab.session.snapshot().role),
      )
      .toBe("viewer");
    await expect(q.locator("iframe")).toHaveCount(0);
    await expect.poll(() => probe(restarted.url)).toBe(404);
    await expect(
      q.getByRole("button", { name: "실행", exact: true }),
    ).toBeDisabled();
    const denied = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers: peerHeaders,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            {
              type: "textInsert",
              id: fixture.csv.id,
              index: 0,
              text: "denied",
            },
          ],
        },
      },
    );
    expect(denied.status()).toBe(403);
    expect((await current(0)).id).toBe(watched.id);
    await setRole("editor");
    await expect
      .poll(() =>
        q.evaluate(() => (window as any).runtimeCollab.session.snapshot().role),
      )
      .toBe("editor");
    await q.getByRole("button", { name: "실행", exact: true }).click();
    await expect(frame(q).locator("#price")).toHaveText("2500");
    const beforeRevoke = await current(1);
    await setRole("none");
    await expect
      .poll(() =>
        q.evaluate(
          () => (window as any).runtimeCollab.session.snapshot().connection,
        ),
      )
      .toBe("denied");
    await expect(q.locator("iframe")).toHaveCount(0);
    await expect.poll(() => probe(beforeRevoke.url)).toBe(404);
    await expect(q.getByRole("status")).toContainText("소스 복구본은 보존");
    const cached = await q.evaluate(
      (fileId) =>
        (window as any).runtimeCollab.session
          .snapshot()
          .objects.find((object: CanvasObject) => object.id === fileId).text,
      fixture.csv.id,
    );
    expect(cached).toBe(
      ["name,price", "연필,2500", ""].join(String.fromCharCode(10)),
    );
    expect((await current(0)).id).toBe(watched.id);
    await expect(frame(p).locator("#counter")).toHaveText("1");
    checks.push({
      id: "COLLAB-03-role-change-stops-only-affected-runtime",
      result: "pass",
      realBackendDeniedWrite: denied.status(),
      viewerResourceStopped: true,
      revokedResourceStopped: true,
      cachedSourcePreserved: true,
      ownerRunContinues: true,
    });

    const shared = await read();
    const exported = await p.evaluate(async (teamId) => {
      const load = (path: string) => import(path),
        transfer = await load("/src/importExport.ts"),
        t = (window as any).runtimeCollab;
      const bytes = await transfer.portableBundle(
        t.session.snapshot().objects,
        {
          session: t.session,
          projectId: teamId,
          title: "공동 파일 · 실행 상태 제외",
        },
      );
      let raw = "";
      for (let index = 0; index < bytes.length; index += 8192)
        raw += String.fromCharCode(...bytes.subarray(index, index + 8192));
      return btoa(raw);
    }, team.id);
    const archive = unzipSync(Buffer.from(exported, "base64")),
      exportedDocument = strFromU8(archive["document.json"]),
      sharedText = JSON.stringify(shared.objects),
      allRuns = requests.flat();
    for (const privateValue of [
      token,
      owner.token,
      peer.token,
      ownerNote,
      peerNote,
      ownerCookie,
      peerCookie,
      ...allRuns.flatMap((run) => [run.id, run.url, run.nonce]),
    ]) {
      expect(sharedText).not.toContain(privateValue);
      expect(exportedDocument).not.toContain(privateValue);
    }
    expect(
      shared.objects.find(
        (object: CanvasObject) => object.id === fixture.html.id,
      ).text,
    ).toBe(fixture.html.text);
    expect(sharedText).not.toContain("workanything.ide.v1");
    await writeFile(
      join(runDirectory, "shared-document.json"),
      JSON.stringify(shared.objects, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    await writeFile(
      join(runDirectory, "source-only.wa.zip"),
      Buffer.from(exported, "base64"),
      { flag: "wx", mode: 0o600 },
    );
    checks.push({
      id: "COLLAB-03-runtime-private-state-absent-from-crdt-export",
      result: "pass",
      hostKeyAbsent: true,
      appTokensAbsent: true,
      runUrlsIdsNoncesAbsent: true,
      privateInputAbsent: true,
      hostBridgeNotWrittenIntoSource: true,
      objectCount: shared.objects.length,
    });
    await p.getByRole("button", { name: "중지", exact: true }).click();
    await expect.poll(() => probe(watched.url)).toBe(404);
    await expect(p.locator("iframe")).toHaveCount(0);
    expect(errors).toEqual([]);
    evidence.result = "pass";
    evidence.finishedAt = new Date().toISOString();
    evidence.observedRuns = requests.map((runs) => runs.map(safeIdentity));
    evidence.resourceRequestsWithCookie =
      resourceCookies.filter(Boolean).length;
  } catch (failure) {
    evidence.result = "fail";
    evidence.error = failure instanceof Error ? failure.stack : String(failure);
    throw failure;
  } finally {
    evidence.browserErrors = errors;
    await writeFile(
      join(runDirectory, "evidence.json"),
      JSON.stringify(evidence, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    await Promise.all(contexts.map((context) => context.close()));
    if (host) {
      host.closeAllConnections();
      await new Promise<void>((resolve) => host!.close(() => resolve()));
    }
    await vite?.close();
    await stop(child);
  }
});
