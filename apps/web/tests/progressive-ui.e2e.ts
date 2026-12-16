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
import { demoUiScreens, readScreen, type UiScreen } from "../src/progressiveUi";
import type { Auth } from "../src/api";
import type { CanvasObject } from "../src/document";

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
    throw Error("임시 포트를 할당하지 못했습니다");
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}
async function stop(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("소유 테스트 서버의 정상 종료가 지연되었습니다"));
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
async function command(args: string[], output: string) {
  const log = createWriteStream(output, { flags: "wx", mode: 0o600 });
  const child = spawn(binary, args, {
    cwd: repository,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.pipe(log, { end: false });
  child.stderr!.pipe(log, { end: false });
  const exit = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  await new Promise<void>((resolve) => log.end(resolve));
  expect(exit, `wa-server ${args.join(" ")}`).toBe(0);
}
async function prepared(
  page: Page,
  origin: string,
  auth: Auth,
  canvasId: string,
  objectId: string,
) {
  // Existing personalPersistence.e2e.ts pattern: real shipped modules in a real
  // browser without opening a second product session behind the test harness.
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  page.setDefaultTimeout(15_000);
  await page.goto(origin);
  await page.evaluate(
    async ({ auth, canvasId, objectId }) => {
      const load = (path: string) => import(path);
      const [documents, ui, panel, ReactModule, ReactDomModule, local] =
        await Promise.all([
          load("/src/document.ts"),
          load("/src/progressiveUi.ts"),
          load("/src/ProgressivePanel.tsx"),
          load("/node_modules/.vite/deps/react.js"),
          load("/node_modules/.vite/deps/react-dom_client.js"),
          load("/src/progressiveSession.ts"),
        ]);
      const React = ReactModule.default ?? ReactModule;
      const ReactDom = ReactDomModule.default ?? ReactDomModule;
      await load("/src/style.css");
      const session = new documents.DocumentSession(canvasId, {
        ...auth,
        scope: "team",
        serverUrl: location.origin,
      });
      const t = {
        session,
        ui,
        panel,
        local,
        root: ReactDom.createRoot(document.getElementById("root")),
        objectId,
      };
      (window as any).puiTest = t;
      function Harness() {
        const state = React.useSyncExternalStore(
          session.subscribe,
          session.snapshot,
        );
        const object = state.objects.find(
          (o: CanvasObject) => o.id === objectId,
        );
        return React.createElement(
          "main",
          { style: { maxWidth: 440, padding: 20, overflow: "auto" } },
          object
            ? React.createElement(panel.default, { object, session })
            : React.createElement("p", null, "문서 수신 중"),
        );
      }
      t.root.render(React.createElement(Harness));
      document.body.style.overflow = "auto";
    },
    { auth, canvasId, objectId },
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).puiTest.session.snapshot().connection,
      ),
    )
    .toBe("online");
  await expect(
    page.getByRole("region", { name: "UI 화면 편집" }),
  ).toBeVisible();
}
async function snapshot(page: Page): Promise<CanvasObject[]> {
  return page.evaluate(
    () => (window as any).puiTest.session.snapshot().objects,
  );
}
async function idle(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = (window as any).puiTest.session.snapshot();
        return {
          connection: state.connection,
          pending: state.pending,
          error: state.error,
        };
      }),
    )
    .toEqual({ connection: "online", pending: 0, error: "" });
}
async function props(
  page: Page,
  elementId: string,
  value: Record<string, unknown>,
) {
  await page.getByRole("button", { name: "편집", exact: true }).click();
  await page
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption(elementId);
  const advanced = page.getByText("고급 요소 JSON", { exact: true });
  if (
    !(await page.getByLabel("선택 UI 요소 속성", { exact: true }).isVisible())
  )
    await advanced.click();
  await page
    .getByLabel("선택 UI 요소 속성", { exact: true })
    .fill(JSON.stringify(value));
  await page
    .getByRole("button", { name: "요소 속성 적용", exact: true })
    .click();
}
async function addText(page: Page) {
  await page.getByLabel("UI 요소 선택", { exact: true }).selectOption("layout");
  await page
    .getByLabel("추가할 UI 컴포넌트", { exact: true })
    .selectOption("Text");
  await page.getByRole("button", { name: "추가", exact: true }).click();
}
async function screen(page: Page, objectId: string): Promise<UiScreen> {
  return page.evaluate((objectId) => {
    const t = (window as any).puiTest;
    return t.ui.readScreen(
      t.session.snapshot().objects.find((o: CanvasObject) => o.id === objectId),
    );
  }, objectId);
}

test("Progressive UI: 두 사용자 Spec·연결·자식 순서·undo·개인 Play·권한 회수·서버 재시작과 정지 백업 복원", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const run = join(TEST_RUN_DIR, "collaboration");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const data = join(run, "server-data"),
    restored = join(run, "restored-data"),
    apiPort = await freePort();
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  let child: ChildProcess | undefined,
    vite: ViteDevServer | undefined,
    launch = 0;
  const evidence: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    serverBinary: binary,
    isolatedData: data,
    apiOrigin,
    checks: [],
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      browser: browser.browserType().name(),
      browserVersion: browser.version(),
      client: "Vite development modules in independent fresh browser contexts",
    },
    sourceSha256: Object.fromEntries(
      await Promise.all(
        [
          "target/debug/wa-server",
          "package-lock.json",
          "apps/web/src/document.ts",
          "apps/web/src/ProgressivePanel.tsx",
          "apps/web/src/progressiveUi.ts",
          "apps/web/src/progressiveSession.ts",
          "apps/web/src/progressiveRenderer.tsx",
          "apps/web/src/progressive-frame.tsx",
          "crates/wa-core/src/progressive_ui.rs",
        ].map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(join(repository, path)))
            .digest("hex"),
        ]),
      ),
    ),
  };
  const checks = evidence.checks as unknown[];
  const contexts = [await browser.newContext(), await browser.newContext()];
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [];
  pages.forEach((page) =>
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message)),
  );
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
        async () => {
          if (child?.exitCode !== null) return `exit:${child?.exitCode}`;
          return fetch(`${apiOrigin}/api/health`)
            .then((r) => r.status)
            .catch(() => 0);
        },
        { timeout: 20_000 },
      )
      .toBe(200);
  };
  try {
    await start(data);
    vite = await createServer({
      root: join(repository, "apps/web"),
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
          email: `${name}-${randomUUID()}@pui.test`,
          password: "pui-integration-password-123",
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const [owner, peer] = await Promise.all([
      register("pui-owner"),
      register("pui-peer"),
    ]);
    const headers = { Authorization: `Bearer ${owner.token}` },
      peerHeaders = { Authorization: `Bearer ${peer.token}` };
    const { project } = await (
      await request.post(`${apiOrigin}/api/projects`, {
        headers,
        data: { title: "Progressive UI 공동 편집" },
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
        data: { title: "PUI V10·V11" },
      })
    ).json();
    const objects = demoUiScreens(),
      mainId = objects[0].id;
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
    const read = async () =>
      (
        await (
          await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
            headers,
          })
        ).json()
      ).objects as CanvasObject[];
    await Promise.all(
      pages.map((page, index) =>
        prepared(page, origin, index === 0 ? owner : peer, canvas.id, mainId),
      ),
    );
    const [p, q] = pages;
    await Promise.all(contexts.map((context) => context.setOffline(true)));
    await expect
      .poll(() =>
        p.evaluate(() => (window as any).puiTest.session.snapshot().connection),
      )
      .toBe("offline");
    await expect
      .poll(() =>
        q.evaluate(() => (window as any).puiTest.session.snapshot().connection),
      )
      .toBe("offline");
    await Promise.all([
      props(p, "title", { text: "소유자가 수정한 작업 목록", level: 1 }),
      props(q, "subtitle", { text: "참여자가 수정한 설명", muted: true }),
    ]);
    await Promise.all([addText(p), addText(q)]);
    await q.evaluate(() => {
      const t = (window as any).puiTest,
        object = t.session
          .snapshot()
          .objects.find((o: CanvasObject) => o.id === t.objectId),
        current = t.ui.readScreen(object),
        next = structuredClone(current);
      next.interactions.peerLink = {
        id: "peerLink",
        elementId: "status",
        event: "press",
        action: { type: "setMockState", key: "status", value: "reviewed" },
      };
      t.session.undoManager.stopCapturing();
      t.session.update(t.objectId, {
        data: t.panel.uiDataDiff(
          t.ui.screenData(current),
          t.ui.screenData(next),
        ),
      });
      t.session.undoManager.stopCapturing();
    });
    const independent = await Promise.all(
      pages.map((page) => screen(page, mainId)),
    );
    expect(independent[0].ui.elements.title.props.text).toBe(
      "소유자가 수정한 작업 목록",
    );
    expect(independent[1].ui.elements.subtitle.props.text).toBe(
      "참여자가 수정한 설명",
    );
    await Promise.all(contexts.map((context) => context.setOffline(false)));
    await Promise.all(pages.map(idle));
    await expect.poll(() => screen(p, mainId)).toEqual(await screen(q, mainId));
    let merged = readScreen((await read()).find((o) => o.id === mainId)!)!;
    expect(merged.ui.elements.title.props.text).toBe(
      "소유자가 수정한 작업 목록",
    );
    expect(merged.ui.elements.subtitle.props.text).toBe("참여자가 수정한 설명");
    expect(merged.ui.elements.layout.children).toHaveLength(
      readScreen(objects[0])!.ui.elements.layout.children.length + 2,
    );
    expect(merged.interactions.peerLink.action).toEqual({
      type: "setMockState",
      key: "status",
      value: "reviewed",
    });
    checks.push({
      id: "V10-convergence-offline",
      result: "pass",
      screen: merged,
    });
    await p.evaluate(() => (window as any).puiTest.session.undo());
    await idle(p);
    await idle(q);
    merged = readScreen((await read()).find((o) => o.id === mainId)!)!;
    expect(merged.ui.elements.layout.children).toHaveLength(
      readScreen(objects[0])!.ui.elements.layout.children.length + 1,
    );
    expect(merged.ui.elements.subtitle.props.text).toBe("참여자가 수정한 설명");
    expect(merged.interactions.peerLink).toBeDefined();
    checks.push({ id: "V10-personal-undo", result: "pass", screen: merged });
    const authored = JSON.stringify(await read());
    await Promise.all(
      pages.map((page) =>
        page.getByRole("button", { name: "Play", exact: true }).click(),
      ),
    );
    const player = (page: Page) =>
      page.getByRole("dialog", { name: "UI 프로토타입 Play" });
    const frame = (page: Page) =>
      player(page).locator(".pui-player-stage iframe").contentFrame();
    await frame(p)
      .getByRole("button", { name: "작업 상세 보기", exact: true })
      .click();
    await frame(p)
      .getByRole("textbox", { name: "검토 메모", exact: true })
      .fill("나에게만 남기는 메모");
    await expect(
      frame(q).getByRole("heading", { name: "소유자가 수정한 작업 목록" }),
    ).toBeVisible();
    await frame(p)
      .getByRole("button", { name: "완료 처리", exact: true })
      .click();
    await expect(
      p.getByRole("dialog", { name: "확인 모달", exact: true }),
    ).toBeVisible();
    await expect(
      q.getByRole("dialog", { name: "확인 모달", exact: true }),
    ).toHaveCount(0);
    await p.screenshot({
      path: artifactPath("pui-owner-modal-and-private-play.png"),
    });
    await q.screenshot({ path: artifactPath("pui-peer-independent-play.png") });
    await p.getByRole("button", { name: "모달 닫기", exact: true }).click();
    await expect(
      p.getByRole("dialog", { name: "확인 모달", exact: true }),
    ).toHaveCount(0);
    await expect(
      frame(p).getByRole("textbox", { name: "검토 메모", exact: true }),
    ).toHaveValue("나에게만 남기는 메모");
    await Promise.all(
      pages.map((page) =>
        page.getByRole("button", { name: "Play 종료", exact: true }).click(),
      ),
    );
    expect(JSON.stringify(await read())).toBe(authored);
    checks.push({
      id: "V11-private-play",
      result: "pass",
      checks: [
        "owner-navigation",
        "owner-input",
        "owner-overlay",
        "peer-stays-start",
        "authored-document-unchanged",
      ],
    });
    await q.getByText("점진 생성 · 개인 초안", { exact: true }).click();
    await q
      .getByRole("button", { name: "고정 스트림 예제", exact: true })
      .click();
    // The unrelated fixed fixture omits two existing interaction sources.
    // Reject that draft before reviewing an actual revision of the merged UI.
    const apply = q.getByRole("button", {
      name: "검토한 초안 적용",
      exact: true,
    });
    await expect(q.locator(".pui-draft")).toContainText("error ·", {
      timeout: 15_000,
    });
    await expect(q.locator(".pui-draft")).toContainText(
      "interactions/peerLink",
    );
    await expect(apply).toBeDisabled();
    expect(JSON.stringify(await read())).toBe(authored);
    await q
      .getByLabel("UI 생성 기준", { exact: true })
      .selectOption("canonical");
    await q
      .getByLabel("UI 생성 요청", { exact: true })
      .fill("연결을 보존하고 목록 제목만 수정");
    await q
      .getByRole("button", { name: "전송 내용 검토", exact: true })
      .click();
    const nextUi = structuredClone(merged.ui);
    nextUi.elements.title.props.text = "참여자의 개인 검토안";
    const external = q
      .locator("summary")
      .filter({ hasText: /^외부 도구의 요청·결과$/ });
    if (
      !(await external.evaluate((node) =>
        node.parentElement?.hasAttribute("open"),
      ))
    )
      await external.click();
    await q
      .getByLabel("외부 UI 완성본 가져오기", { exact: true })
      .setInputFiles({
        name: "peer-proposal.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(nextUi)),
      });
    await expect(q.locator(".pui-draft")).toContainText("ready ·");
    await expect(apply).toBeEnabled({ timeout: 15_000 });
    expect(
      (
        await request.post(`${apiOrigin}/api/projects/${project.id}/members`, {
          headers,
          data: { email: peer.user.email, role: "viewer" },
        })
      ).ok(),
    ).toBe(true);
    await expect
      .poll(() =>
        q.evaluate(() => (window as any).puiTest.session.snapshot().role),
      )
      .toBe("viewer");
    await expect(
      q.getByRole("button", { name: "검토한 초안 적용", exact: true }),
    ).toBeDisabled();
    const forbidden = await request.post(
      `${apiOrigin}/api/canvases/${canvas.id}/commands`,
      {
        headers: peerHeaders,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            {
              type: "patch",
              id: mainId,
              changes: { title: "권한 회수 뒤 적용 시도" },
            },
          ],
        },
      },
    );
    expect(forbidden.status()).toBe(403);
    expect(
      await q.evaluate(
        () =>
          (window as any).puiTest.local.uiLocalSnapshot(
            (window as any).puiTest.local.uiLocalKey(
              (window as any).puiTest.session,
              (window as any).puiTest.objectId,
            ),
          ).draft?.screen.ui.elements.title.props.text,
      ),
    ).toBe("참여자의 개인 검토안");
    expect(JSON.stringify(await read())).toBe(authored);
    checks.push({
      id: "V10-revoke-draft",
      result: "pass",
      serverStatus: forbidden.status(),
      draftPreserved: true,
    });
    await stop(child);
    child = undefined;
    await start(data);
    await Promise.all(pages.map(idle));
    expect(JSON.stringify(await read())).toBe(authored);
    checks.push({ id: "V10-server-restart", result: "pass" });
    const backup = join(run, "server-backup.zip");
    await stop(child);
    child = undefined;
    await command(
      ["--data-dir", data, "backup", "--output", backup],
      join(run, "backup.log"),
    );
    await command(
      ["--data-dir", restored, "restore", "--input", backup],
      join(run, "restore.log"),
    );
    await start(restored);
    await Promise.all(pages.map(idle));
    expect(JSON.stringify(await read())).toBe(authored);
    await p.getByRole("button", { name: "Play", exact: true }).click();
    await frame(p)
      .getByRole("button", { name: "작업 상세 보기", exact: true })
      .click();
    await expect(
      frame(p).getByRole("textbox", { name: "검토 메모" }),
    ).toBeVisible();
    await p.getByRole("button", { name: "Play 종료", exact: true }).click();
    checks.push({
      id: "V12-local-backup-restore",
      result: "pass",
      backup,
      restoredData: restored,
      limits:
        "같은 호스트의 별도 저장소. 별도 OS 설치·외부 통신 차단은 이 시나리오에 포함하지 않음",
    });
    expect(errors).toEqual([]);
    evidence.finishedAt = new Date().toISOString();
    evidence.result = "pass";
    evidence.browserErrors = errors;
    await writeFile(
      join(run, "document-final.json"),
      JSON.stringify(await read(), null, 2),
      { mode: 0o600 },
    );
  } catch (error) {
    evidence.result = "fail";
    evidence.error = error instanceof Error ? error.stack : String(error);
    evidence.browserErrors = errors;
    throw error;
  } finally {
    await writeFile(
      join(run, "evidence.json"),
      JSON.stringify(evidence, null, 2),
      { mode: 0o600 },
    );
    await Promise.all(contexts.map((context) => context.close()));
    await vite?.close();
    await stop(child);
  }
});
