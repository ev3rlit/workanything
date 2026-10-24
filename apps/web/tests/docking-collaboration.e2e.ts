import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { createServer, type ViteDevServer } from "vite";
import * as Y from "yjs";
import { TEST_RUN_DIR } from "./artifacts";
import type { Auth, Canvas, Project } from "../src/api";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const binary = join(
  repository,
  "target/debug",
  process.platform === "win32" ? "wa-server.exe" : "wa-server",
);
async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("테스트 포트를 할당하지 못했습니다");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("테스트 서버 종료 지연"));
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
const pane = (page: Page, id: string) =>
  page.locator(`[data-canvas-id="${id}"]`);
const body = (page: Page) =>
  page.locator(
    ".dock-tool-root .inspector:visible .inspector-editor .cm-content",
  );
async function selectNote(page: Page, canvasId: string, noteId: string) {
  await pane(page, canvasId)
    .locator(`[data-object-id="${noteId}"]`)
    .click({ position: { x: 14, y: 14 } });
  await expect(body(page)).toBeVisible();
}
async function append(page: Page, value: string) {
  await body(page).click();
  await body(page).press("ControlOrMeta+End");
  await page.keyboard.insertText(value);
}
async function layout(page: Page) {
  return page.evaluate(
    () =>
      Object.entries(localStorage).find(
        ([key]) =>
          key.startsWith("workanything.docking.v1.team.") &&
          key.endsWith(".wide"),
      )?.[1] ?? null,
  );
}
async function openTeam(
  page: Page,
  origin: string,
  auth: Auth,
  canvas: Canvas,
) {
  await page.addInitScript(
    ({ auth, origin }) =>
      localStorage.setItem(
        "workanything.auth.v1",
        JSON.stringify({ ...auth, scope: "team", serverUrl: origin }),
      ),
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

test("팀 도킹: 두 사용자 독립 배치·프로젝트 전환·동시 수렴·undo·오프라인·권한·서버 재시작", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  const run = join(TEST_RUN_DIR, "docking-collaboration");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const data = join(run, "server-data"),
    port = await freePort(),
    apiOrigin = `http://127.0.0.1:${port}`;
  let child: ChildProcess | undefined,
    web: ViteDevServer | undefined,
    launches = 0;
  const contexts = [await browser.newContext(), await browser.newContext()];
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [],
    presence: {
      canvasId: string;
      selection?: string[];
      cursor?: unknown;
      editing?: unknown;
    }[] = [],
    sockets: Record<string, number> = {};
  pages.forEach((page) =>
    page.on("pageerror", (error) => errors.push(error.message)),
  );
  pages[0].on("websocket", (socket) => {
    const id = /\/api\/canvases\/([^/]+)\/ws/.exec(socket.url())?.[1];
    if (!id) return;
    sockets[id] = (sockets[id] ?? 0) + 1;
    socket.on("framesent", ({ payload }) => {
      try {
        const message = JSON.parse(String(payload));
        if (message.type === "presence")
          presence.push({
            canvasId: id,
            selection: message.selection,
            cursor: message.cursor,
            editing: message.editing,
          });
      } catch {
        /* Non-text control frames have no presence payload. */
      }
    });
  });
  const checks: string[] = [];
  const start = async () => {
    const log = createWriteStream(join(run, `server-${++launches}.log`), {
      flags: "wx",
      mode: 0o600,
    });
    child = spawn(
      binary,
      [
        "--bind",
        `127.0.0.1:${port}`,
        "--data-dir",
        data,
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
  };
  try {
    await start();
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
      throw Error("웹 테스트 포트가 없습니다");
    const origin = `http://127.0.0.1:${address.port}`;
    const register = async (name: string): Promise<Auth> => {
      const response = await request.post(`${apiOrigin}/api/register`, {
        data: {
          name,
          email: `${name}-${randomUUID()}@docking.test`,
          password: "docking-collaboration-2026!",
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const [owner, peer] = await Promise.all([
      register("dock-owner"),
      register("dock-peer"),
    ]);
    const headers = { Authorization: `Bearer ${owner.token}` };
    const createProject = async (title: string): Promise<Project> =>
      (
        await (
          await request.post(`${apiOrigin}/api/projects`, {
            headers,
            data: { title },
          })
        ).json()
      ).project;
    const first = await createProject("팀 도킹 첫 프로젝트"),
      second = await createProject("팀 도킹 두 번째 프로젝트");
    const role = async (project: Project, value: string) => {
      const response = await request.post(
        `${apiOrigin}/api/projects/${project.id}/members`,
        { headers, data: { email: peer.user.email, role: value } },
      );
      expect(response.ok(), await response.text()).toBe(true);
    };
    await Promise.all([role(first, "editor"), role(second, "editor")]);
    const createCanvas = async (
      project: Project,
      title: string,
    ): Promise<Canvas> =>
      (
        await (
          await request.post(
            `${apiOrigin}/api/projects/${project.id}/canvases`,
            { headers, data: { title } },
          )
        ).json()
      ).canvas;
    const a = await createCanvas(first, "팀 도킹 A"),
      b = await createCanvas(first, "팀 도킹 B"),
      c = await createCanvas(second, "팀 도킹 C");
    const notes = [a, b, c].map((canvas, index) => ({
      canvas,
      id: randomUUID(),
      text: `공동 원본 ${index + 1}`,
    }));
    for (const note of notes) {
      const response = await request.post(
        `${apiOrigin}/api/canvases/${note.canvas.id}/commands`,
        {
          headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            operations: [
              {
                type: "create",
                object: {
                  id: note.id,
                  kind: "sticky",
                  title: `공동 메모 ${note.canvas.title}`,
                  x: 45,
                  y: 130,
                  width: 220,
                  height: 180,
                  z: 1,
                  color: "#fff1a8",
                  text: note.text,
                  data: {},
                  contentVersion: 1,
                },
              },
            ],
          },
        },
      );
      expect(response.ok(), await response.text()).toBe(true);
    }
    const read = async (
      canvas = a,
    ): Promise<{ objects: { id: string; text: string }[] }> =>
      (
        await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, { headers })
      ).json();
    const source = async () =>
      (await read()).objects.find((object) => object.id === notes[0].id)!.text;
    const [p, q] = pages;
    await Promise.all([
      openTeam(p, origin, owner, a),
      openTeam(q, origin, peer, a),
    ]);
    await q.getByText("탭·패널 배치", { exact: true }).click();
    await q.getByRole("button", { name: "레이어 숨기기", exact: true }).click();
    await q.getByText("탭·패널 배치", { exact: true }).click();
    const peerLayout = await layout(q);
    expect(peerLayout).not.toBeNull();
    await p.getByLabel("캔버스 열기", { exact: true }).selectOption(b.id);
    await p.getByRole("button", { name: "2분할", exact: true }).click();
    await expect(p.locator(".dock-canvas-slot:visible")).toHaveCount(2);
    await expect(q.locator(".dock-canvas-slot:visible")).toHaveCount(1);
    expect(await layout(q)).toBe(peerLayout);
    checks.push("independent-layout-and-two-canvases");
    // Link navigation must activate controls without a pointer gesture or reload.
    for (const target of [a, b, a, b]) {
      await p.evaluate(
        ({ id, origin }) => {
          location.hash = new URLSearchParams({
            canvas: id,
            server: origin,
          }).toString();
        },
        { id: target.id, origin },
      );
      await expect(p.locator(".dock-header-slot:visible")).toContainText(
        target.title,
      );
      await expect(
        p
          .locator(".dock-header-slot:visible")
          .getByRole("button", { name: "내 에이전트 작업", exact: true }),
      ).toBeVisible();
    }
    checks.push(
      "warm-hash-navigation-activates-header-without-layout-visibility-cache",
    );

    await Promise.all([
      selectNote(p, a.id, notes[0].id),
      selectNote(q, a.id, notes[0].id),
    ]);
    await Promise.all([
      append(p, " · 소유자 동시 변경"),
      append(q, " · 참여자 동시 변경"),
    ]);
    await expect.poll(source).toContain("소유자 동시 변경");
    await expect.poll(source).toContain("참여자 동시 변경");
    await expect(pane(p, a.id).getByTestId("object-sticky")).toContainText(
      "참여자 동시 변경",
    );
    await expect(pane(q, a.id).getByTestId("object-sticky")).toContainText(
      "소유자 동시 변경",
    );
    await pane(p, a.id)
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect.poll(source).not.toContain("소유자 동시 변경");
    await expect.poll(source).toContain("참여자 동시 변경");
    checks.push("concurrent-ytext-convergence-and-user-undo");

    await selectNote(p, b.id, notes[1].id);
    await expect
      .poll(
        () =>
          presence.filter((entry) => entry.canvasId === a.id).at(-1)?.selection,
      )
      .toEqual([]);
    await expect
      .poll(
        () =>
          presence.filter((entry) => entry.canvasId === a.id).at(-1)?.cursor,
      )
      .toBeNull();
    await p
      .getByLabel("현재 프로젝트", { exact: true })
      .selectOption(second.id);
    await expect(
      p.locator(`.flexlayout__tab_button[aria-label="${c.title}"]`),
    ).toBeVisible();
    await expect(pane(p, a.id)).toBeAttached();
    await p.getByLabel("캔버스 열기", { exact: true }).selectOption(a.id);
    await selectNote(p, a.id, notes[0].id);
    expect(sockets[a.id]).toBe(1);
    expect(await layout(q)).toBe(peerLayout);
    checks.push(
      "project-list-transition-retains-session-and-inactive-presence-clears",
    );

    await contexts[1].setOffline(true);
    await expect(q.locator(".save-status:visible")).toContainText("오프라인");
    await append(q, " · 참여자 오프라인 변경");
    await append(p, " · 소유자 온라인 변경");
    await expect.poll(source).toContain("소유자 온라인 변경");
    expect(await source()).not.toContain("참여자 오프라인 변경");
    await contexts[1].setOffline(false);
    await expect(q.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect.poll(source).toContain("참여자 오프라인 변경");
    await expect(pane(q, a.id).getByTestId("object-sticky")).toContainText(
      "소유자 온라인 변경",
    );
    checks.push("offline-edit-and-reconnect-convergence");

    await role(first, "viewer");
    await expect(q.locator(".role-pill:visible")).toContainText("보기 전용");
    await expect(body(q)).toHaveAttribute("contenteditable", "false");
    await expect(
      pane(q, a.id).getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeDisabled();
    const cachedSource = await source();
    await role(first, "none");
    await expect(
      pane(q, a.id).locator(".workspace-access-restricted"),
    ).toBeVisible();
    await expect(pane(q, a.id).getByTestId("object-sticky")).toHaveCount(0);
    expect(await layout(q)).toBe(peerLayout);
    const cacheName = `workanything.v2.team.${encodeURIComponent(origin)}.${encodeURIComponent(peer.user.id)}.${a.id}`;
    const updates: number[][] = await q.evaluate(async (name) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
      try {
        return await new Promise<number[][]>((resolve, reject) => {
          const tx = db.transaction("updates", "readonly"),
            request = tx.objectStore("updates").getAll();
          tx.oncomplete = () =>
            resolve(
              request.result.map((value: Uint8Array) => Array.from(value)),
            );
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }, cacheName);
    const cached = new Y.Doc();
    for (const update of updates)
      Y.applyUpdate(cached, Uint8Array.from(update));
    expect(
      String(
        cached.getMap<Y.Map<unknown>>("objects").get(notes[0].id)!.get("text"),
      ),
    ).toBe(cachedSource);
    cached.destroy();
    checks.push(
      "viewer-blocks-write-and-revoke-hides-body-preserves-scoped-idb-and-layout",
    );
    await q.screenshot({ path: join(run, "peer-revoked.png") });

    await stop(child);
    child = undefined;
    await expect(p.locator(".save-status:visible")).toContainText("오프라인");
    await append(p, " · 서버 재시작 중 보존");
    await start();
    await expect(p.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect.poll(source).toContain("서버 재시작 중 보존");
    await expect(pane(q, a.id).getByTestId("object-sticky")).toHaveCount(0);
    await role(first, "editor");
    await pane(q, a.id)
      .getByRole("button", { name: "다시 연결", exact: true })
      .click();
    await expect(q.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect(pane(q, a.id).getByTestId("object-sticky")).toContainText(
      "서버 재시작 중 보존",
    );
    expect(await layout(q)).toBe(peerLayout);
    checks.push(
      "server-restart-offline-draft-recovery-and-explicit-regrant-reconnect",
    );
    const beforeReloadLayout = JSON.parse((await layout(p))!);
    await p.reload();
    await expect(p.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect(pane(p, c.id).getByTestId("object-sticky")).toContainText(
      notes[2].text,
    );
    await expect(pane(p, a.id).getByTestId("object-sticky")).toContainText(
      "서버 재시작 중 보존",
    );
    expect(JSON.parse((await layout(p))!)).toEqual(beforeReloadLayout);
    checks.push(
      "reopen-restored-tab-from-another-project-after-acl-checked-discovery",
    );
    await p.screenshot({ path: join(run, "owner-multiple-projects.png") });
    await q.screenshot({ path: join(run, "peer-reconnected.png") });
    expect(errors).toEqual([]);
    const files = [
      "apps/web/src/DockWorkspace.tsx",
      "apps/web/src/docking.ts",
      "apps/web/src/App.tsx",
      "apps/web/src/CanvasView.tsx",
      "apps/web/src/document.ts",
      "apps/web/tests/docking-collaboration.e2e.ts",
      "target/debug/wa-server",
    ];
    const sourceHashes = Object.fromEntries(
      await Promise.all(
        files.map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(join(repository, path)))
            .digest("hex"),
        ]),
      ),
    );
    await writeFile(
      join(run, "result.json"),
      JSON.stringify(
        {
          completedAt: new Date().toISOString(),
          checks,
          browserOrigin: origin,
          apiOrigin,
          sourceHashes,
          environment: {
            node: process.version,
            platform: process.platform,
            architecture: process.arch,
            browser: browser.version(),
            viewport: { width: 1440, height: 1000 },
            storage:
              "independent new Chromium contexts / scoped team IndexedDB / isolated server data",
            network:
              "loopback without latency emulation; offline via Chromium context",
            projectCount: 2,
            canvasCount: 3,
            objectCount: 3,
          },
          layout: {
            owner: JSON.parse((await layout(p))!),
            peer: JSON.parse(peerLayout!),
          },
          inactivePresence: presence.filter(
            (entry) => entry.canvasId === a.id && entry.cursor === null,
          ),
          source: await source(),
          remaining: [
            "actual OS IME",
            "Electron team docking",
            "comparative performance",
            "external self-host deployment",
          ],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await web?.close();
    await stop(child);
    await writeFile(
      join(run, "page-errors.json"),
      JSON.stringify(errors, null, 2),
      { flag: "wx" },
    );
  }
});
