import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer as createTcpServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { TEST_RUN_DIR } from "./artifacts";
import { createUiScreen, readScreen, screenData } from "../src/progressiveUi";
import {
  createUiScopedChange,
  type UiApplyOperation,
} from "../src/uiScopedChanges";
import { validateUiDesignContext } from "../src/uiDesignContext";
import type { CanvasObject } from "../src/document";

const root = resolve(import.meta.dirname, "../../..");
const binary = join(
  root,
  `target/debug/wa-server${process.platform === "win32" ? ".exe" : ""}`,
);
const directory = join(TEST_RUN_DIR, `design-prototyping-apply-${process.pid}`);
const sha = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const sources = [
  "crates/wa-core/src/ui_scoped_change.rs",
  "crates/wa-core/src/ui-scoped-rules.json",
  "crates/wa-core/src/ui_design_context.rs",
  "crates/wa-core/src/lib.rs",
  "crates/wa-server/src/routes.rs",
  "crates/wa-server/src/store.rs",
  "apps/web/src/uiScopedChanges.ts",
  "apps/web/src/document.ts",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/progressiveUi.ts",
  "apps/web/tests/design-prototyping-apply.e2e.ts",
];
async function identifiers() {
  return Object.fromEntries(
    await Promise.all(
      [binary, ...sources.map((file) => join(root, file))].map(async (path) => [
        path,
        sha(await readFile(path)),
      ]),
    ),
  );
}
async function freePort() {
  const socket = createTcpServer();
  await new Promise<void>((done, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", done);
  });
  const address = socket.address();
  if (!address || typeof address === "string") throw Error("No private port");
  await new Promise<void>((done) => socket.close(() => done()));
  return address.port;
}
async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("Owned server did not stop gracefully"));
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    child.kill("SIGTERM");
  });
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
}
async function openEdit(page: Page) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog
    .getByLabel("명령 검색어", { exact: true })
    .fill("선택 화면 수정");
  await dialog.getByRole("option", { name: /^선택 화면 수정/ }).click();
}

test("D live accumulated: two clients, field CAS, own undo, permissions and stopped backup restore", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const before = await identifiers(),
    contexts: BrowserContext[] = [],
    pages: Page[] = [];
  const observations: Record<string, unknown> = {
    directory,
    sourceBefore: before,
    modelCalls: 0,
    separateHost: false,
  };
  const port = await freePort(),
    apiOrigin = `http://127.0.0.1:${port}`;
  let dataDir = join(directory, "team-data"),
    child: ChildProcess | undefined,
    vite: ViteDevServer | undefined,
    starts = 0;
  const start = async () => {
    const log = createWriteStream(join(directory, `server-${++starts}.log`), {
      flags: "wx",
      mode: 0o600,
    });
    child = spawn(
      binary,
      [
        "--bind",
        `127.0.0.1:${port}`,
        "--data-dir",
        dataDir,
        "--web-dir",
        join(root, "apps/web/dist"),
      ],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout!.pipe(log, { end: false });
    child.stderr!.pipe(log, { end: false });
    child.once("exit", () => log.end());
    await expect
      .poll(
        () =>
          fetch(`${apiOrigin}/api/health`)
            .then((r) => r.status)
            .catch(() => 0),
        { timeout: 15000 },
      )
      .toBe(200);
  };
  try {
    await start();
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
    const origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
    observations.origins = { apiOrigin, origin };
    const register = async (name: string) => {
      const response = await request.post(`${apiOrigin}/api/register`, {
        data: {
          name,
          email: `apply-${randomUUID()}@example.test`,
          password: "Scoped-test-passphrase-2026!",
        },
      });
      expect(response.ok()).toBe(true);
      return response.json();
    };
    const owner = await register("Apply owner"),
      peer = await register("Apply peer");
    const headers = { Authorization: `Bearer ${owner.token}` };
    const { project } = await (
      await request.post(`${apiOrigin}/api/projects`, {
        headers,
        data: { title: "Narrow accumulated live integration" },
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
        data: { title: "Scoped apply, no model" },
      })
    ).json();
    const source = createUiScreen("live-apply-screen"),
      original = readScreen(source)!;
    source.title = "누적 적용 대상";
    source.data = screenData(original);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    );
    const uploaded = await request.post(
      `${apiOrigin}/api/projects/${project.id}/assets`,
      {
        headers,
        multipart: {
          file: {
            name: "rule-reference.png",
            mimeType: "image/png",
            buffer: png,
          },
        },
      },
    );
    expect(uploaded.ok()).toBe(true);
    const asset = (await uploaded.json()).asset;
    const rule = {
      ...createUiScreen("live-rule"),
      kind: "markdown",
      title: "공통 디자인 규칙",
      text: `# Rule\r\n![stored reference](${asset.url})\r\n`,
      data: {},
    };
    const metadata = {
      format: "workanything.ui-design-context.v1" as const,
      rules: {
        [rule.id]: {
          sourceRevision: null,
          sha256: sha(rule.text),
          text: rule.text,
        },
      },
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
    const send = async (token: string, operations: unknown[]) =>
      request.post(`${apiOrigin}/api/canvases/${canvas.id}/commands`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: (await read()).revision,
          operations,
        },
      });
    const created = await send(owner.token, [
      { type: "create", object: source },
      { type: "create", object: rule },
    ]);
    expect(created.ok(), await created.text()).toBe(true);
    const open = async (auth: typeof owner) => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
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
      return page;
    };
    const ownerPage = await open(owner),
      peerPage = await open(peer);
    const title = (page: Page, text: string) =>
      page
        .locator(`[data-object-id="${source.id}"]`)
        .frameLocator("iframe")
        .getByRole("heading", { name: text, exact: true });
    const peerText = "동료가 먼저 편집한 본문은 보존됩니다.";
    await openEdit(peerPage);
    await peerPage
      .getByLabel("UI 요소 선택", { exact: true })
      .selectOption("description");
    await peerPage.getByLabel("본문 문구", { exact: true }).fill(peerText);
    await peerPage.getByLabel("본문 문구", { exact: true }).press("Tab");
    await expect
      .poll(
        async () =>
          readScreen((await read()).objects.find((o) => o.id === source.id)!)!
            .ui.elements.description.props.text,
      )
      .toBe(peerText);
    const final = structuredClone(original);
    final.ui.elements.title.props.text = "누적 적용한 제목";
    final.ui.elements.layout.props.gap = 28;
    final.interactions.self = {
      id: "self",
      elementId: "button",
      event: "press",
      action: { type: "navigate", screenId: source.id },
    };
    final.start = true;
    const proposal = createUiScopedChange(original, final, {
      requestId: "live-accumulated",
      objectId: source.id,
      scope: "accumulated",
      elementIds: [],
    });
    expect(proposal.violations).toEqual([]);
    const operation: UiApplyOperation = {
      type: "uiApply",
      id: source.id,
      change: proposal.change,
      designContext: { before: null, after: metadata },
    };
    const applied = await send(owner.token, [operation]);
    expect(applied.ok(), await applied.text()).toBe(true);
    for (const page of [ownerPage, peerPage]) {
      await expect(title(page, "누적 적용한 제목")).toBeVisible();
      await expect(
        page
          .locator(`[data-object-id="${source.id}"]`)
          .frameLocator("iframe")
          .getByText(peerText, { exact: true }),
      ).toBeVisible();
    }
    const adopted = await read(),
      adoptedObject = adopted.objects.find((o) => o.id === source.id)!;
    expect(adoptedObject.data.designContext).toEqual(metadata);
    expect(validateUiDesignContext(adoptedObject.data.designContext)).toEqual(
      [],
    );
    expect(readScreen(adoptedObject)!.interactions).toEqual(final.interactions);
    observations.adopted = {
      revision: adopted.revision,
      screen: readScreen(adoptedObject),
      designContext: adoptedObject.data.designContext,
    };
    const staleFinal = structuredClone(original);
    staleFinal.ui.elements.title.props.text = "거부되어야 하는 오래된 기준";
    const stale = createUiScopedChange(original, staleFinal, {
      requestId: "live-stale",
      objectId: source.id,
      scope: "accumulated",
      elementIds: [],
    });
    const rejected = await send(owner.token, [
      { type: "uiApply", id: source.id, change: stale.change },
    ]);
    expect(rejected.status()).toBe(400);
    expect(await rejected.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      message: expect.stringContaining("현재 값이 기준과 다릅니다"),
    });
    expect((await read()).revision).toBe(adopted.revision);
    const undo = ownerPage.getByRole("button", {
      name: "실행 취소",
      exact: true,
    });
    await expect(undo).toBeEnabled();
    await undo.click();
    const originalTitle = String(original.ui.elements.title.props.text);
    for (const page of [ownerPage, peerPage])
      await expect(title(page, originalTitle)).toBeVisible();
    await expect
      .poll(async () => {
        const object = (await read()).objects.find((o) => o.id === source.id)!;
        return {
          title: readScreen(object)!.ui.elements.title.props.text,
          peer: readScreen(object)!.ui.elements.description.props.text,
          context: object.data.designContext ?? null,
        };
      })
      .toEqual({ title: originalTitle, peer: peerText, context: null });
    const reapplied = await send(owner.token, [operation]);
    expect(reapplied.ok(), await reapplied.text()).toBe(true);
    for (const page of [ownerPage, peerPage])
      await expect(title(page, "누적 적용한 제목")).toBeVisible();
    await member("viewer");
    await expect(
      peerPage.getByLabel("본문 문구", { exact: true }),
    ).toBeDisabled();
    const deniedViewer = await send(peer.token, [operation]);
    expect(deniedViewer.status()).toBe(403);
    await member("none");
    const deniedRevoked = await send(peer.token, [operation]);
    expect(deniedRevoked.status()).toBe(403);
    const deniedRead = await request.get(
      `${apiOrigin}/api/canvases/${canvas.id}`,
      { headers: { Authorization: `Bearer ${peer.token}` } },
    );
    expect(deniedRead.status()).toBe(403);
    await member("viewer");
    const persisted = await read();
    observations.persistedRevision = persisted.revision;
    // Isolate the stopped restore from the client's subsequent CRDT reconnect.
    // A reconnect update may receive a new revision even with identical objects.
    await Promise.all(contexts.map((context) => context.setOffline(true)));
    await stop(child);
    child = undefined;
    const backup = join(directory, "stopped-backup.db");
    observations.backup = execFileSync(
      binary,
      ["--data-dir", dataDir, "backup", "--output", backup],
      { cwd: root, encoding: "utf8", timeout: 15000 },
    );
    dataDir = join(directory, "restored-data");
    observations.restore = execFileSync(
      binary,
      ["--data-dir", dataDir, "restore", "--input", backup],
      { cwd: root, encoding: "utf8", timeout: 15000 },
    );
    await start();
    const beforeReconnect = await read();
    expect(beforeReconnect.objects).toEqual(persisted.objects);
    expect(beforeReconnect.revision).toBe(persisted.revision);
    observations.restoredBeforeReconnectRevision = beforeReconnect.revision;
    await Promise.all(contexts.map((context) => context.setOffline(false)));
    await expect(ownerPage.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await ownerPage.reload();
    await selectScreen(ownerPage, source.id);
    await contexts[1].close();
    const freshPeer = await open(peer);
    for (const page of [ownerPage, freshPeer])
      await expect(title(page, "누적 적용한 제목")).toBeVisible();
    const restored = await read();
    expect(restored.objects).toEqual(persisted.objects);
    const restoredAsset = await request.get(`${apiOrigin}${asset.url}`, {
      headers,
    });
    expect(restoredAsset.ok()).toBe(true);
    expect(sha(await restoredAsset.body())).toBe(sha(png));
    await ownerPage.screenshot({ path: join(directory, "owner-restored.png") });
    await freshPeer.screenshot({ path: join(directory, "peer-restored.png") });
    observations.outcome = "passed";
    observations.restoredRevision = restored.revision;
    observations.assetSha256 = sha(png);
  } catch (error) {
    observations.outcome = "failed";
    observations.error = error instanceof Error ? error.stack : String(error);
    for (const [index, page] of pages.entries())
      if (!page.isClosed())
        await page
          .screenshot({ path: join(directory, `failure-${index}.png`) })
          .catch(() => {});
    throw error;
  } finally {
    observations.sourceAfter = await identifiers();
    await writeFile(
      join(directory, "evidence.json"),
      JSON.stringify(observations, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    await Promise.all(
      contexts.map((context) => context.close().catch(() => {})),
    );
    await vite?.close();
    await stop(child);
  }
});
