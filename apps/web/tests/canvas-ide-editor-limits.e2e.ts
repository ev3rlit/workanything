import { expect, test, type Page } from "@playwright/test";
import { createServer as createTcpServer } from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createServer, type ViteDevServer } from "vite";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import type { CanvasObject } from "../src/document";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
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
async function prepared(page: Page, origin: string, canvasId?: string) {
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  return page.evaluate(async (canvasId) => {
    const load = (path: string) => import(path);
    const [documents, model, panel, store, transfer, libs, editorLibs] =
      await Promise.all([
        load("/src/document.ts"),
        load("/src/canvasIde.ts"),
        load("/src/CanvasIdePanel.tsx"),
        load("/src/personalStore.ts"),
        load("/src/importExport.ts"),
        load("/tests/ide-test-libs.ts"),
        load("/tests/ide-editor-test-libs.ts"),
      ]);
    await load("/src/style.css");
    const workspace = await store.ensurePersonalWorkspace(),
      auth = await store.personalAuth();
    const canvas = canvasId
      ? { id: canvasId, projectId: workspace.projects[0].id }
      : await store.createPersonalCanvas(
          workspace.projects[0].id,
          "파일 크기 입력 회귀",
        );
    const session = new documents.DocumentSession(canvas.id, auth);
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
    if (!canvasId) {
      const project = model.createIdeProject("한도와 복구"),
        html = model.createIdeFile(project.id, "index.html", "<p>entry</p>"),
        file = model.createIdeFile(project.id, "limit.txt", "기존 원문\r\n"),
        a = model.createIdeView(project.id, file.id, "code", "코드 보기 A"),
        b = model.createIdeView(project.id, file.id, "code", "코드 보기 B");
      model.readIdeProject(project).entries.main = {
        id: "main",
        fileId: html.id,
        profileId: "static",
      };
      session.add(project);
      model.addIdeFiles(session, project.id, [html, file]);
      session.add(a);
      session.add(b);
      await session.flushLocal();
    }
    const objects = session.snapshot().objects,
      project = objects.find(
        (object: CanvasObject) => object.kind === "ide-project",
      ),
      file = objects.find(
        (object: CanvasObject) =>
          model.readIdeFile(object)?.path === "limit.txt",
      ),
      views = objects.filter(
        (object: CanvasObject) =>
          model.readIdeView(object)?.targetId === file.id,
      );
    const { React, ReactDom } = libs;
    const root = ReactDom.createRoot(document.getElementById("root"));
    (window as any).ideLimits = {
      session,
      model,
      store,
      documents,
      transfer,
      editorLibs,
      root,
      projectId: project.id,
      fileId: file.id,
      viewIds: views.map((object: CanvasObject) => object.id),
      canvasId: canvas.id,
      ownerProjectId: canvas.projectId,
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
            padding: 16,
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
          },
        },
        ...views.map((view: CanvasObject, index: number) =>
          React.createElement(
            "section",
            {
              key: view.id,
              className: index ? "ide-limit-b" : "ide-limit-a",
              style: {
                height: 400,
                border: "1px solid #e1e5eb",
                overflow: "auto",
                minWidth: 0,
              },
            },
            React.createElement(panel.CanvasIdeContent, {
              session,
              object: state.objects.find(
                (object: CanvasObject) => object.id === view.id,
              ),
            }),
          ),
        ),
        React.createElement(
          "section",
          {
            className: "ide-limit-project",
            style: {
              height: 420,
              gridColumn: "1 / -1",
              border: "1px solid #e1e5eb",
            },
          },
          React.createElement(panel.default, {
            session,
            object: state.objects.find(
              (object: CanvasObject) => object.id === project.id,
            ),
          }),
        ),
      );
    }
    root.render(React.createElement(Harness));
    return {
      canvasId: canvas.id,
      fileId: file.id,
      projectId: project.id,
      fileText: file.text,
    };
  }, canvasId);
}
async function textState(page: Page) {
  return page.evaluate(() => {
    const t = (window as any).ideLimits,
      source = t.session
        .snapshot()
        .objects.find((object: CanvasObject) => object.id === t.fileId).text;
    const values = [".ide-limit-a", ".ide-limit-b"].map((selector) =>
      t.editorLibs.EditorView.findFromDOM(
        document.querySelector(`${selector} .cm-editor`),
      ).state.doc.toString(),
    );
    return {
      source,
      views: values,
      localStored: t.session.snapshot().localStored,
    };
  });
}

test("Canvas IDE: 1,000,001바이트 붙여넣기 거부·두 보기 일치·원격 변경·복구 원문 보존과 저장", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const run = join(TEST_RUN_DIR, "ide-editor-limits");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  const evidence: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      node: process.version,
      browser: page.context().browser()?.version(),
      client:
        "real CodeMirror/y-codemirror with private IndexedDB; Vite development modules",
      viewport: { width: 1440, height: 1000 },
    },
    checks: [],
    sourceSha256: Object.fromEntries(
      await Promise.all(
        [
          "apps/web/src/content.tsx",
          "apps/web/src/canvasIde.ts",
          "apps/web/src/CanvasIdePanel.tsx",
          "apps/web/src/importExport.ts",
          "apps/web/src/document.ts",
        ].map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(join(repository, path)))
            .digest("hex"),
        ]),
      ),
    ),
    limitations:
      "Personal browser storage regression; this test does not claim external installation or server/network permission revocation.",
  };
  let vite: ViteDevServer | undefined;
  const checks = evidence.checks as unknown[];
  try {
    vite = await createServer({
      root: join(repository, "apps/web"),
      cacheDir: join(run, "vite-cache"),
      server: {
        host: "127.0.0.1",
        port: await freePort(),
        strictPort: true,
        hmr: false,
        watch: null,
      },
    });
    await vite.listen();
    const origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
    evidence.origin = origin;
    const initial = await prepared(page, origin);
    const editor = page.locator(".ide-limit-a .cm-content");
    await expect(editor).toBeVisible();
    await editor.click();
    await editor.press("ControlOrMeta+End");
    await page.keyboard.insertText("이전에 입력한 로컬 변경");
    const before = await textState(page);
    const paste = await page.evaluate(() => {
      const element = document.querySelector(
        ".ide-limit-a .cm-content",
      ) as HTMLElement;
      const clipboard = new DataTransfer(),
        value = `${`${"a".repeat(99)}\n`.repeat(10_000)}a`;
      clipboard.setData("text/plain", value);
      const event = new ClipboardEvent("paste", {
        clipboardData: clipboard,
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(event);
      return {
        bytes: new TextEncoder().encode(value).length,
        clipboardUnchanged: clipboard.getData("text/plain") === value,
        handled: event.defaultPrevented,
      };
    });
    expect(paste.bytes).toBe(1_000_001);
    expect(paste.clipboardUnchanged).toBe(true);
    expect(paste.handled).toBe(true);
    await expect(
      page.locator(".ide-limit-a .ide-text-input-error"),
    ).toContainText("붙여넣기를 적용하지 않았습니다");
    const rejected = await textState(page);
    expect(rejected.source).toBe(before.source);
    expect(rejected.views).toEqual([before.source, before.source]);
    await page.evaluate(async () =>
      (window as any).ideLimits.session.flushLocal(),
    );
    await expect
      .poll(async () => (await textState(page)).localStored)
      .toBe(true);
    checks.push({
      id: "oversized-paste-blocked",
      result: "pass",
      pastedBytes: paste.bytes,
      clipboardUnchanged: true,
      canonicalUnchanged: true,
      bothViewsUnchanged: true,
      priorLocalInputPreserved: true,
    });
    await page.screenshot({ path: artifactPath("ide-text-paste-limit.png") });

    await page.evaluate(() =>
      (window as any).ideLimits.session.setLocalViewOnly(true),
    );
    await expect(editor).toHaveAttribute("contenteditable", "false");
    await page.evaluate(() => {
      const t = (window as any).ideLimits;
      t.editorLibs.EditorView.findFromDOM(
        document.querySelector(".ide-limit-a .cm-editor"),
      ).dispatch({ changes: { from: 0, insert: "DENIED" } });
    });
    await expect(
      page.locator(".ide-limit-a .ide-text-input-error"),
    ).toContainText("편집 권한");
    expect((await textState(page)).source).toBe(before.source);
    await page.evaluate(() => {
      const t = (window as any).ideLimits;
      t.session.doc.transact(
        () =>
          t.session.objects
            .get(t.fileId)
            .get("text")
            .insert(0, "원격 정본 변경\n"),
        t.documents.REMOTE_ORIGIN,
      );
    });
    const remote = await textState(page);
    expect(remote.source).toBe(`원격 정본 변경\n${before.source}`);
    expect(remote.views).toEqual([remote.source, remote.source]);
    checks.push({
      id: "readonly-local-guard-remote-yjs-bypass",
      result: "pass",
    });

    const recovered = await page.evaluate(async () => {
      const t = (window as any).ideLimits,
        value = `${`${"r".repeat(99)}\n`.repeat(10_000)}r`;
      t.session.doc.transact(() => {
        const text = t.session.objects.get(t.fileId).get("text");
        text.delete(0, text.length);
        text.insert(0, value);
      }, t.documents.REMOTE_ORIGIN);
      let snapshotError = "";
      try {
        await t.model.createIdeSnapshot(t.session, t.projectId, "main");
      } catch (failure) {
        snapshotError = (failure as Error).message;
      }
      const objects = t.session.snapshot().objects;
      const bytes = await t.transfer.portableBundle(
        [objects.find((object: CanvasObject) => object.id === t.viewIds[0])],
        {
          session: t.session,
          projectId: t.ownerProjectId,
          title: "oversized recovery",
        },
      );
      const archive = t.editorLibs.unzipSync(bytes),
        manifest = JSON.parse(t.editorLibs.strFromU8(archive["document.json"]));
      const exported = manifest.objects.find(
        (object: CanvasObject) => object.id === t.fileId,
      );
      let binary = "";
      for (let index = 0; index < bytes.length; index += 8192)
        binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
      const viewsMatch = [".ide-limit-a", ".ide-limit-b"].every(
        (selector) =>
          t.editorLibs.EditorView.findFromDOM(
            document.querySelector(`${selector} .cm-editor`),
          ).state.doc.toString() === value,
      );
      return {
        bytes: new TextEncoder().encode(value).length,
        listed: t.model
          .ideFiles(objects, t.projectId)
          .some((object: CanvasObject) => object.id === t.fileId),
        metadataReadable: Boolean(
          t.model.readIdeFile(
            objects.find((object: CanvasObject) => object.id === t.fileId),
          ),
        ),
        exportedExact: exported.text === value,
        viewsMatch,
        snapshotError,
        archive: btoa(binary),
      };
    });
    expect(recovered.bytes).toBe(1_000_001);
    expect(recovered.listed).toBe(true);
    expect(recovered.metadataReadable).toBe(true);
    expect(recovered.exportedExact).toBe(true);
    expect(recovered.viewsMatch).toBe(true);
    expect(recovered.snapshotError).toContain("1,000,000");
    await expect(
      page.locator(
        ".ide-limit-project nav[aria-label='프로젝트 파일'] button[title='limit.txt']",
      ),
    ).toBeVisible();
    await expect(
      page
        .locator(".ide-limit-a [role=alert]")
        .filter({ hasText: "한도를 넘은 복구 원문" }),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await page
      .locator(".ide-limit-a")
      .getByRole("button", { name: "복구 원문 내려받기", exact: true })
      .click();
    const recoveryPath = artifactPath("ide-oversized-original.txt");
    await (await download).saveAs(recoveryPath);
    const downloaded = await readFile(recoveryPath),
      expectedRecovery = `${`${"r".repeat(99)}\n`.repeat(10_000)}r`;
    expect(downloaded.length).toBe(1_000_001);
    expect(createHash("sha256").update(downloaded).digest("hex")).toBe(
      createHash("sha256").update(expectedRecovery).digest("hex"),
    );
    await writeFile(
      join(run, "oversized-recovery.wa.zip"),
      Buffer.from(recovered.archive, "base64"),
      { flag: "wx", mode: 0o600 },
    );
    checks.push({
      id: "oversized-authoritative-recovery-readable-exportable-not-runnable",
      result: "pass",
      bytes: recovered.bytes,
      viewsMatch: true,
      rawArchivePreserved: true,
      rawDownloadPreserved: true,
      snapshotRejected: true,
    });
    await page.evaluate(() =>
      (window as any).ideLimits.session.setLocalViewOnly(false),
    );
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await editor.click();
    await editor.press("ControlOrMeta+A");
    await page.evaluate(() => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", "복구한 원문\r\n");
      document.querySelector(".ide-limit-a .cm-content")!.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: clipboard,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect
      .poll(async () => (await textState(page)).source)
      .toBe("복구한 원문\r\n");
    await page.evaluate(async () => {
      const t = (window as any).ideLimits;
      t.model.assertIdeObjectSet(t.session.snapshot().objects);
      await t.session.flushLocal();
    });
    const valid = await textState(page);
    expect(valid.views).toEqual([valid.source, valid.source]);
    expect(valid.localStored).toBe(true);
    await prepared(page, origin, initial.canvasId);
    await expect(page.locator(".ide-limit-a .cm-content")).toBeVisible();
    const reopened = await textState(page);
    expect(reopened.source).toBe("복구한 원문\r\n");
    expect(reopened.views).toEqual([reopened.source, reopened.source]);
    checks.push({
      id: "repaired-valid-file-saved-and-reopened",
      result: "pass",
      utf8Bytes: Buffer.byteLength(reopened.source, "utf8"),
    });
    expect(errors).toEqual([]);
    evidence.result = "pass";
    evidence.finishedAt = new Date().toISOString();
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
    await vite?.close();
  }
});
