import { test, expect, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { type Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { join, resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createIdeHost } from "../../ide-host/main.mjs";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

const token = "ide-browser-test-".repeat(4);
async function sourceEvidence(page: Page) {
  const paths = [
    "apps/ide-host/main.mjs",
    "apps/web/src/CanvasIdeRuntime.tsx",
    "apps/web/src/canvasIde.ts",
    "apps/web/src/CanvasIdePanel.tsx",
    "apps/web/src/CanvasIdeReferences.tsx",
    "apps/web/src/importExport.ts",
    "apps/web/src/content.tsx",
    "apps/web/src/document.ts",
    "apps/web/public/ide-examples/index.json",
    "crates/wa-core/src/canvas_ide.rs",
  ];
  const sourceSha256 = Object.fromEntries(
    await Promise.all(
      paths.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      ]),
    ),
  );
  return {
    sourceSha256,
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      browser: page.context().browser()?.version(),
      client:
        "Vite development modules; fresh personal IndexedDB; separate localhost snapshot origin",
      viewport: page.viewportSize(),
      network:
        "same-host loopback; no simulated latency; external network permission explicitly selected",
    },
  };
}
let vite: ViteDevServer, host: Server, origin: string, hostOrigin: string;
test.beforeAll(async () => {
  const listener = createTcpServer();
  await new Promise<void>((resolve) =>
    listener.listen(0, "127.0.0.1", resolve),
  );
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  vite = await createServer({
    root: resolve("apps/web"),
    cacheDir: join(TEST_RUN_DIR, "ide-vite"),
    server: { host: "127.0.0.1", port, hmr: false },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
  host = createIdeHost({ token, appOrigin: origin, port: 0 });
  await new Promise<void>((resolve, reject) => {
    host.once("error", reject);
    host.listen(0, "127.0.0.1", resolve);
  });
  const address = host.address();
  if (!address || typeof address === "string") throw Error("실행 포트 없음");
  hostOrigin = `http://localhost:${address.port}`;
});
test.afterAll(async () => {
  if (host) {
    host.closeAllConnections();
    await new Promise<void>((resolve) => host.close(() => resolve()));
  }
  await vite?.close();
});

async function harness(page: Page, example?: "threejs" | "web" | "empty") {
  page.on("pageerror", (error) => console.error("IDE browser:", error.message));
  page.setDefaultTimeout(20_000);
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  await page.evaluate(
    async ({ hostOrigin, token, example }) => {
      const load = (path: string) => import(path);
      const [libs, documents, store, model, panels, runtimes] =
        await Promise.all([
          load("/tests/ide-test-libs.ts"),
          load("/src/document.ts"),
          load("/src/personalStore.ts"),
          load("/src/canvasIde.ts"),
          load("/src/CanvasIdePanel.tsx"),
          load("/src/CanvasIdeRuntime.tsx"),
        ]);
      await load("/src/style.css");
      const { React, ReactDom } = libs;
      const auth = await store.personalAuth(),
        workspace = await store.ensurePersonalWorkspace();
      const session = new documents.DocumentSession(
        workspace.canvases[0].id,
        auth,
      );
      await new Promise<void>((resolve) => {
        if (session.snapshot().localReady) return resolve();
        const unsubscribe = session.subscribe(() => {
          if (session.snapshot().localReady) {
            unsubscribe();
            resolve();
          }
        });
      });
      const project = model.createIdeProject(
        example ? `${example} 대표 시연` : "CSV 상품 프로젝트",
      );
      session.add(project);
      const initial =
        example === "empty"
          ? []
          : example
            ? await (
                await load("/src/canvasIdeExamples.ts")
              ).ideExampleFiles(example)
            : [
                {
                  path: "index.html",
                  mediaType: "text/html",
                  text: '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><h1>사용자 상품 목록</h1><p id="total">준비 중</p><img alt="프로젝트 자산" src="./assets/icon.svg"><script type="module" src="./src/main.js"></script></body></html>',
                },
                {
                  path: "style.css",
                  mediaType: "text/css",
                  text: "body{background:#153027;color:#fff;font:20px serif;padding:24px}h1{color:#f2cc72}",
                },
                {
                  path: "src/main.js",
                  mediaType: "text/javascript",
                  text: "import {title} from './label.js';const source=await (await fetch(new URL('../data/products.csv',import.meta.url))).text();document.querySelector('#total').textContent=title+': '+source.trim().split('\\n')[1].split(',')[1];console.log('snapshot ready');",
                },
                {
                  path: "src/label.js",
                  mediaType: "text/javascript",
                  text: "export const title='상품 가격'",
                },
                {
                  path: "src/한글.js",
                  mediaType: "text/javascript",
                  text: "export const marker='한글';",
                },
                {
                  path: "data/products.csv",
                  mediaType: "text/csv",
                  text: "name,price\n연필,1000\n",
                },
                {
                  path: "assets/icon.svg",
                  mediaType: "image/svg+xml",
                  text: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="16" fill="#f2cc72"/></svg>',
                },
              ];
      const files = initial.map((file: any) =>
        model.createIdeFile(project.id, file.path, file.text),
      );
      if (example === "threejs") {
        const asset = await store.putPersonalAsset(
          new Blob([new Uint8Array([0, 1, 2, 127, 128, 255])]),
          session.canvasId,
          "binary.bin",
        );
        files.push(
          model.createIdeFile(project.id, "assets/binary.bin", "", {
            assetRef: asset.url,
            mediaType: "application/octet-stream",
          }),
        );
      }
      model.addIdeFiles(session, project.id, files);
      const entryFile = files.find(
        (file: any) => model.readIdeFile(file).path === "index.html",
      );
      const ide = model.readIdeProject(project);
      if (entryFile)
        session.update(project.id, {
          data: {
            ide: {
              ...ide,
              profiles: {
                ...ide.profiles,
                static: {
                  ...ide.profiles.static,
                  ...(files.find(
                    (file: any) =>
                      model.readIdeFile(file)?.path ===
                      "dependencies.lock.json",
                  )
                    ? {
                        lockFileId: files.find(
                          (file: any) =>
                            model.readIdeFile(file)?.path ===
                            "dependencies.lock.json",
                        ).id,
                      }
                    : {}),
                },
              },
              entries: {
                main: { id: "main", fileId: entryFile.id, profileId: "static" },
              },
            },
          },
        });
      const runtime = model.createIdeView(
        project.id,
        "main",
        "runtime",
        "실행 화면",
      );
      session.add(runtime);
      const csv = files.find((file: any) =>
        model.readIdeFile(file).path.endsWith(".csv"),
      );
      const table =
        csv &&
        model.createIdeView(project.id, csv.id, "table", "같은 CSV의 표");
      if (table) session.add(table);
      const code =
        csv &&
        model.createIdeView(project.id, csv.id, "code", "같은 CSV의 코드");
      if (code) session.add(code);
      await session.flushLocal();
      sessionStorage.setItem(
        `workanything.ide-host.v1.${(await load("/src/api.ts")).authScope(auth)}`,
        JSON.stringify({ origin: hostOrigin, token }),
      );
      const root = ReactDom.createRoot(document.getElementById("root"));
      (window as any).ideTest = {
        session,
        model,
        projectId: project.id,
        runtimeId: runtime.id,
        files,
        root,
      };
      function Harness() {
        const state = React.useSyncExternalStore(
          session.subscribe,
          session.snapshot,
        );
        const object = (id: string) =>
          state.objects.find((value: any) => value.id === id);
        return React.createElement(
          "main",
          {
            style: {
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gridTemplateRows: "500px 350px",
              gap: 12,
              padding: 12,
              height: "100vh",
              boxSizing: "border-box",
            },
          },
          React.createElement(panels.default, {
            session,
            object: object(project.id),
          }),
          React.createElement(runtimes.default, {
            session,
            object: object(runtime.id),
          }),
          table
            ? React.createElement(panels.CanvasIdeContent, {
                session,
                object: object(table.id),
              })
            : null,
          code
            ? React.createElement(panels.CanvasIdeContent, {
                session,
                object: object(code.id),
              })
            : null,
        );
      }
      root.render(React.createElement(Harness));
    },
    { hostOrigin, token, example },
  );
  await page
    .getByRole("checkbox", {
      name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
    })
    .check();
}

test("문서의 파일·실행·고정 결과 ID 연결은 이름 변경·삭제·복원과 portable 재배치에도 유지된다", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await harness(page, "threejs");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(
    page.frameLocator('iframe[title="main 실행 화면"]').locator("canvas"),
  ).toBeVisible();
  await page.getByRole("button", { name: "canvas 캡처", exact: true }).click();
  await expect(page.getByAltText(/고정 canvas 캡처/)).toBeVisible();
  await page
    .getByRole("button", { name: "캔버스에 결과 남기기", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).ideTest.session
          .snapshot()
          .objects.some((object: any) => object.data.ideResult),
      ),
    )
    .toBe(true);
  const ids = await page.evaluate(async () => {
    const load = (path: string) => import(path),
      t = (window as any).ideTest;
    const { React, ReactDom } = await load("/tests/ide-test-libs.ts"),
      panels = await load("/src/CanvasIdePanel.tsx");
    const note = t.session
        .snapshot()
        .objects.find(
          (object: any) =>
            t.model.readIdeFile(object)?.path === "docs/design.md",
        ),
      source = t.session
        .snapshot()
        .objects.find(
          (object: any) => t.model.readIdeFile(object)?.path === "src/main.js",
        ),
      result = t.session
        .snapshot()
        .objects.find((object: any) => object.data.ideResult);
    const view = t.model.createIdeView(t.projectId, note.id, "document");
    t.session.add(view);
    const node = document.createElement("section");
    node.style.cssText =
      "position:fixed;inset:12px;background:white;z-index:9999;overflow:auto";
    document.body.append(node);
    const root = ReactDom.createRoot(node);
    function Document() {
      const state = React.useSyncExternalStore(
        t.session.subscribe,
        t.session.snapshot,
      );
      return React.createElement(panels.CanvasIdeContent, {
        session: t.session,
        object: state.objects.find((object: any) => object.id === view.id),
      });
    }
    root.render(React.createElement(Document));
    t.reference = {
      noteId: note.id,
      sourceId: source.id,
      resultId: result.id,
      runtimeId: t.runtimeId,
      snapshotId: result.data.ideResult.snapshotId,
    };
    return t.reference;
  });
  await page.getByText("관련 파일·실행·고정 결과 0", { exact: true }).click();
  for (const id of [ids.sourceId, ids.runtimeId, ids.resultId]) {
    await page
      .getByRole("combobox", { name: "문서에 연결할 개발 대상" })
      .selectOption(id);
    await page
      .getByRole("button", { name: "문서에 연결", exact: true })
      .click();
  }
  await expect(
    page.getByText("관련 파일·실행·고정 결과 3", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".ide-document-references")
      .getByRole("button", { name: "src/main.js", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    const t = (window as any).ideTest;
    t.model.renameIdeFile(
      t.session,
      t.reference.sourceId,
      "src/renamed.js",
      "src/main.js",
    );
    t.model.setIdeFileDeleted(t.session, t.reference.sourceId, true);
  });
  await expect(
    page.getByRole("button", {
      name: "src/renamed.js · 삭제됨 · 복원 가능",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: new RegExp(`고정 결과 · snapshot ${ids.snapshotId.slice(0, 12)}`),
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "src/renamed.js · 삭제됨 · 복원 가능",
      exact: true,
    })
    .click();
  await page.evaluate(() => {
    const t = (window as any).ideTest;
    t.model.setIdeFileDeleted(t.session, t.reference.sourceId, false);
  });
  await expect(
    page
      .locator(".ide-document-references")
      .getByRole("button", { name: "src/renamed.js", exact: true }),
  ).toBeVisible();
  const evidence = await page.evaluate(async () => {
    const t = (window as any).ideTest,
      transfer = await ((path: string) => import(path))("/src/importExport.ts");
    const objects = t.session.snapshot().objects,
      note = objects.find((object: any) => object.id === t.reference.noteId),
      closure = transfer.dependencyClosure(objects, [note]),
      mapping = new Map<string, string>();
    const remapped = transfer.remapObjects(closure.objects, 40, mapping),
      newNote = remapped.find(
        (object: any) => object.id === mapping.get(note.id),
      ),
      oldRelated = note.data.review.relatedIds,
      expected = Object.fromEntries(
        Object.entries(oldRelated).map(([id, linked]) => [
          mapping.get(id) ?? id,
          linked,
        ]),
      );
    if (
      JSON.stringify(newNote.data.review.relatedIds) !==
      JSON.stringify(expected)
    )
      throw Error("문서 연결 재배치 불일치");
    if (newNote.text !== note.text) throw Error("문서 원문이 바뀜");
    await t.session.flushLocal();
    return {
      ...t.reference,
      related: oldRelated,
      restoredRelated: newNote.data.review.relatedIds,
      sourceTextPreserved: true,
      closureIds: closure.objects.map((object: any) => object.id),
    };
  });
  await page.screenshot({ path: artifactPath("ide-document-references.png") });
  await writeFile(
    artifactPath("ide-document-references.json"),
    JSON.stringify({ ...evidence, ...(await sourceEvidence(page)) }, null, 2),
  );
});

test("관리형 CSV의 코드·표·실행 snapshot, 오류 후 마지막 화면, 저장·재열기", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await harness(page);
  await page.getByRole("button", { name: "실행", exact: true }).click();
  const frame = page.frameLocator('iframe[title="main 실행 화면"]');
  await expect(frame.locator("#total")).toHaveText("상품 가격: 1000");
  await expect(frame.locator("body")).toHaveCSS(
    "background-color",
    "rgb(21, 48, 39)",
  );
  await expect(frame.getByAltText("프로젝트 자산")).toHaveJSProperty(
    "complete",
    true,
  );
  await page.getByRole("checkbox", { name: "저장 후 다시 실행" }).check();
  await page
    .getByRole("textbox", { name: "data/products.csv 행 1 price", exact: true })
    .fill("2500");
  await page
    .getByRole("textbox", { name: "data/products.csv 행 1 price", exact: true })
    .press("Tab");
  await expect(frame.locator("#total")).toHaveText("상품 가격: 2500");
  await expect(page.getByLabel("data/products.csv 파일 원문")).toContainText(
    "연필,2500",
  );
  const runtimeIdentity = await page.evaluate(() => {
    const t = (window as any).ideTest;
    return t.model
      .createIdeSnapshot(t.session, t.projectId, "main")
      .then((value: any) => value.id);
  });
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (item: any) => t.model.readIdeFile(item)?.path === "src/main.js",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      "export const = broken",
    );
  });
  await expect(
    page.getByText("이전 snapshot 실행 중", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/src\/main.js:1:/)).toBeVisible();
  await expect(frame.locator("#total")).toHaveText("상품 가격: 2500");
  await page.screenshot({
    path: artifactPath("ide-csv-runtime-diagnostic.png"),
    fullPage: true,
  });
  const isolation = await frame.locator("body").evaluate(async () => {
    let parentDenied = false,
      storageDenied = false;
    try {
      void parent.document.body;
    } catch {
      parentDenied = true;
    }
    try {
      localStorage.setItem("leak", "x");
    } catch {
      storageDenied = true;
    }
    let cookie = "";
    try {
      cookie = document.cookie;
    } catch {
      cookie = "denied";
    }
    return { parentDenied, storageDenied, cookie };
  });
  expect(isolation.parentDenied).toBe(true);
  expect(isolation.storageDenied).toBe(true);
  await page.getByRole("button", { name: "입력 시작", exact: true }).click();
  await frame.locator("body").click();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "입력 시작", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "중지", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (item: any) => t.model.readIdeFile(item)?.path === "src/main.js",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      "import './한글.js';",
    );
    const korean = t.session
      .snapshot()
      .objects.find(
        (item: any) => t.model.readIdeFile(item)?.path === "src/한글.js",
      );
    t.model.replaceIdeText(
      t.session,
      korean.id,
      korean.text,
      "throw Error('startup failure must stay failed');",
    );
  });
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(page.locator(".ide-diagnostics")).toContainText(
    "startup failure must stay failed",
  );
  await expect(page.locator(".ide-diagnostics")).toContainText(
    "src/한글.js:1:",
  );
  await expect(page.locator(".ide-runtime > [role=status]")).toContainText(
    "실행 오류",
  );
  await page.evaluate(() =>
    (window as any).ideTest.session.setLocalViewOnly(true),
  );
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.evaluate(() =>
    (window as any).ideTest.session.setLocalViewOnly(false),
  );
  const saved = await page.evaluate(async () => {
    const t = (window as any).ideTest;
    await t.session.flushLocal();
    const objects = t.session.snapshot().objects;
    return {
      canvasId: t.session.canvasId,
      fileIds: objects
        .filter((file: any) => file.kind === "ide-file")
        .map((file: any) => file.id),
      text: objects.find(
        (item: any) => t.model.readIdeFile(item)?.path === "data/products.csv",
      ).text,
    };
  });
  await writeFile(
    artifactPath("ide-runtime-result.json"),
    JSON.stringify(
      {
        ...(await sourceEvidence(page)),
        runtimeIdentity,
        isolation,
        saved,
        appOrigin: origin,
        runtimeOrigin: hostOrigin,
        profile: "web-static-v1",
        condition:
          "1440x1000; one run; separate localhost host; no simulated latency; personal IndexedDB",
      },
      null,
      2,
    ),
  );
  expect(saved.text).toContain("2500");
  await page.reload();
  await page.evaluate(async ({ canvasId, fileIds }) => {
    const load = (path: string) => import(path),
      documents = await load("/src/document.ts"),
      store = await load("/src/personalStore.ts");
    const session = new documents.DocumentSession(
      canvasId,
      await store.personalAuth(),
    );
    await new Promise<void>((resolve) => {
      const done = () => {
        if (session.snapshot().localReady) {
          off();
          resolve();
        }
      };
      const off = session.subscribe(done);
      done();
    });
    if (
      !fileIds.every((id: string) =>
        session.snapshot().objects.some((file: any) => file.id === id),
      )
    )
      throw Error("재열기 파일 ID 손실");
    session.destroy();
  }, saved);
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("Three.js 동일 파일·입력·CSS·canvas 캡처·context 손실과 일반 웹 대조", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await harness(page, "threejs");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  const frame = page.frameLocator('iframe[title="main 실행 화면"]');
  await expect(frame.locator("#run-state")).toHaveAttribute(
    "data-state",
    "running",
  );
  const state = () =>
    frame.locator("body").evaluate(() => (window as any).routeDemo?.getState());
  await page.getByRole("button", { name: "입력 시작", exact: true }).click();
  await frame.locator("canvas").click();
  const before = await state();
  await page.keyboard.down("KeyD");
  await expect
    .poll(async () => (await state()).player.x)
    .toBeGreaterThan(before.player.x + 0.1);
  await page.keyboard.up("KeyD");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "입력 시작", exact: true }),
  ).toBeFocused();
  await page.getByRole("checkbox", { name: "저장 후 다시 실행" }).check();
  const speed = page.getByRole("textbox", {
    name: "data/enemies.csv 행 1 speed",
    exact: true,
  });
  await speed.fill("2.4");
  await speed.press("Tab");
  await expect.poll(async () => (await state())?.enemies?.[0]?.speed).toBe(2.4);
  await expect(page.getByLabel("data/enemies.csv 파일 원문")).toContainText(
    "2.4",
  );
  const hp = page.getByRole("textbox", {
    name: "data/enemies.csv 행 1 maxHp",
    exact: true,
  });
  await hp.fill("80");
  await hp.press("Tab");
  await expect.poll(async () => (await state())?.enemies?.[0]?.maxHp).toBe(80);
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (item: any) => t.model.readIdeFile(item)?.path === "styles/hud.css",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text.replace("--accent: #e3ad63", "--accent: #66ddbb"),
    );
  });
  await expect
    .poll(() =>
      frame
        .locator("html")
        .evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--accent").trim(),
        ),
    )
    .toBe("#66ddbb");
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (item: any) => t.model.readIdeFile(item)?.path === "src/hud.js",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text.replace("관찰자 / 체력", "코드에서 바꾼 체력"),
    );
  });
  await expect(frame.locator("#hud")).toContainText("코드에서 바꾼 체력");
  await page.getByRole("button", { name: "canvas 캡처", exact: true }).click();
  await expect(page.getByAltText(/고정 canvas 캡처/)).toBeVisible();
  await page
    .getByRole("button", { name: "캔버스에 결과 남기기", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).ideTest.session
          .snapshot()
          .objects.some((value: any) =>
            Boolean(value.data.ideResult?.archiveRef),
          ),
      ),
    )
    .toBe(true);
  const savedArchive = await page.evaluate(async () => {
    const load = (path: string) => import(path),
      t = (window as any).ideTest,
      assetModule = await load("/src/assetSource.ts"),
      archiveModule = await load("/src/canvasIdeRunArchive.ts");
    const image = t.session
        .snapshot()
        .objects.find((value: any) => value.data.ideResult?.archiveRef),
      blob = await assetModule.readAsset(
        image.data.ideResult.archiveRef,
        t.session.auth.token,
      ),
      bytes = new Uint8Array(await blob.arrayBuffer());
    const original = await archiveModule.readIdeRunArchive(bytes);
    if (original.snapshot.id !== image.data.ideResult.snapshotId)
      throw Error("고정 결과와 원본 ZIP의 snapshot 불일치");
    return {
      bytes: Array.from(bytes),
      snapshotId: original.snapshot.id,
      projectId: original.snapshot.projectId,
      fileIds: original.snapshot.files.map((file: any) => file.id),
      binaryCount: original.binaries.size,
    };
  });
  expect(savedArchive.binaryCount).toBe(1);
  const normalCapture = await page
    .getByAltText(/고정 canvas 캡처/)
    .getAttribute("src");
  await speed.fill("not-a-number");
  await speed.press("Tab");
  await expect(frame.locator("#fatal")).toContainText("speed는 0~8");
  await expect(page.locator(".ide-diagnostics")).toContainText(
    "data/enemies.csv:2:1",
  );
  await expect(
    page
      .locator(".ide-diagnostics")
      .getByRole("button", { name: /data\/enemies.csv:2:1/ }),
  ).toBeEnabled();
  await expect(page.getByLabel("data/enemies.csv 파일 원문")).toContainText(
    "not-a-number",
  );
  expect(await page.getByAltText(/고정 canvas 캡처/).getAttribute("src")).toBe(
    normalCapture,
  );
  await speed.fill("2.4");
  await speed.press("Tab");
  await expect.poll(async () => (await state())?.enemies?.[0]?.speed).toBe(2.4);
  await page.screenshot({
    path: artifactPath("ide-threejs-csv-hud.png"),
    fullPage: true,
  });
  const execution = await state();
  await frame
    .locator("body")
    .evaluate(() => (window as any).routeDemo.loseContext());
  await expect(page.locator(".ide-diagnostics")).toContainText(
    "WebGL context 손실",
  );
  await page.getByRole("button", { name: "중지", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(frame.locator("#run-state")).toHaveAttribute(
    "data-state",
    "running",
  );
  await page.getByRole("button", { name: "중지", exact: true }).click();
  // Open the independent HUD entry from the same project, not a copied mockup.
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      project = t.session
        .snapshot()
        .objects.find((value: any) => value.id === t.projectId);
    const ide = t.model.readIdeProject(project),
      file = t.session
        .snapshot()
        .objects.find(
          (value: any) =>
            t.model.readIdeFile(value)?.path === "ui-preview.html",
        );
    t.session.update(project.id, {
      data: {
        ide: {
          ...ide,
          entries: {
            ...ide.entries,
            main: { ...ide.entries.main, fileId: file.id },
          },
        },
      },
    });
  });
  await page
    .getByRole("checkbox", {
      name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
    })
    .check();
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(frame.locator("#run-state")).toContainText("UI 검토 중");
  await expect(frame.locator("#hud")).toContainText("코드에서 바꾼 체력");
  await expect
    .poll(() =>
      frame
        .locator("html")
        .evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--accent").trim(),
        ),
    )
    .toBe("#66ddbb");
  await page.locator("iframe").evaluate((element) => {
    (element as HTMLIFrameElement).style.width = "390px";
  });
  const width = await frame.locator("html").evaluate((element) => ({
    content: element.scrollWidth,
    viewport: element.clientWidth,
  }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  await page.getByRole("button", { name: "입력 시작", exact: true }).click();
  await frame.getByRole("button", { name: "체력 −25" }).click();
  await expect(frame.locator("#health-value")).toHaveText("75 / 100");
  await page.screenshot({
    path: artifactPath("ide-threejs-independent-hud-390.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "중지", exact: true }).click();
  const restoreContext = await page
    .context()
    .browser()!
    .newContext({ viewport: { width: 1440, height: 1000 } });
  const restoredPage = await restoreContext.newPage();
  let sourceApiRequests = 0;
  await restoredPage.route("**/api/**", (route) => {
    sourceApiRequests++;
    return route.abort();
  });
  try {
    await harness(restoredPage, "empty");
    await restoredPage.getByLabel("실행 원본 ZIP 가져오기").setInputFiles({
      name: "historical-run.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(savedArchive.bytes),
    });
    await expect(
      restoredPage.getByText(/과거 snapshot .*파일을 새 ID로 복원/),
    ).toBeVisible();
    const restored = await restoredPage.evaluate(async () => {
      const load = (path: string) => import(path),
        t = (window as any).ideTest,
        files = t.model.ideFiles(t.session.snapshot().objects, t.projectId),
        project = t.model.readIdeProject(
          t.session
            .snapshot()
            .objects.find((value: any) => value.id === t.projectId),
        ),
        entry = project.entries.main,
        profile = project.profiles[entry.profileId],
        binary = files.find(
          (value: any) => t.model.readIdeFile(value)?.encoding === "binary",
        ),
        metadata = t.model.readIdeFile(binary),
        blob = await (
          await load("/src/assetSource.ts")
        ).readAsset(metadata.assetRef, t.session.auth.token),
        snapshot = await t.model.createIdeSnapshot(
          t.session,
          t.projectId,
          "main",
        );
      return {
        projectId: t.projectId,
        fileIds: files.map((file: any) => file.id),
        snapshotId: snapshot.id,
        lockLinked: files.some(
          (file: any) =>
            file.id === profile.lockFileId &&
            t.model.readIdeFile(file)?.path === "dependencies.lock.json",
        ),
        binaryBytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
      };
    });
    expect(restored.projectId).not.toBe(savedArchive.projectId);
    expect(
      restored.fileIds.some((id: string) => savedArchive.fileIds.includes(id)),
    ).toBe(false);
    expect(restored.lockLinked).toBe(true);
    expect(restored.binaryBytes).toEqual([0, 1, 2, 127, 128, 255]);
    expect(restored.snapshotId).not.toBe(savedArchive.snapshotId);
    await restoredPage
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await restoredPage
      .getByRole("button", { name: "실행", exact: true })
      .click();
    const restoredFrame = restoredPage.frameLocator(
      'iframe[title="main 실행 화면"]',
    );
    await expect(restoredFrame.locator("#run-state")).toHaveAttribute(
      "data-state",
      "running",
    );
    await expect(restoredFrame.locator("#hud")).toContainText(
      "코드에서 바꾼 체력",
    );
    await expect
      .poll(() =>
        restoredFrame
          .locator("body")
          .evaluate(
            () => (window as any).routeDemo.getState().enemies[0].speed,
          ),
      )
      .toBe(2.4);
    await restoredPage.screenshot({
      path: artifactPath("ide-restored-run-source.png"),
      fullPage: true,
    });
    expect(sourceApiRequests).toBe(0);
    await writeFile(
      artifactPath("ide-run-archive-result.json"),
      JSON.stringify(
        {
          sourceSnapshotId: savedArchive.snapshotId,
          restored,
          sourceApiRequests,
          ...(await sourceEvidence(restoredPage)),
        },
        null,
        2,
      ),
    );
    await restoredPage
      .getByRole("button", { name: "중지", exact: true })
      .click();
  } finally {
    await restoreContext.close();
  }
  // Switch to a second project using the identical file/profile/view contract.
  await page.evaluate(() => {
    const t = (window as any).ideTest;
    t.root.unmount();
    t.session.destroy();
  });
  await harness(page, "web");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  const web = page.frameLocator('iframe[title="main 실행 화면"]');
  await expect(web.locator("#products tr")).toHaveCount(3);
  await expect(web.locator("#total")).toContainText("209,000");
  await page.getByRole("checkbox", { name: "저장 후 다시 실행" }).check();
  const price = page.getByRole("textbox", {
    name: "data/products.csv 행 1 price",
    exact: true,
  });
  await price.fill("20000");
  await price.press("Tab");
  await expect(web.locator("#total")).toContainText("217,000");
  await page.screenshot({
    path: artifactPath("ide-general-web-csv.png"),
    fullPage: true,
  });
  await writeFile(
    artifactPath("ide-examples-result.json"),
    JSON.stringify(
      {
        ...(await sourceEvidence(page)),
        execution,
        profile: "web-static-v1",
        appOrigin: origin,
        runtimeOrigin: hostOrigin,
        source: "public/ide-examples/index.json digest-checked managed files",
        viewport: "1440x1000",
        threejs: [
          "WASD",
          "Escape",
          "CSV speed/maxHp",
          "CSS",
          "canvas capture",
          "context-loss",
          "stop/restart",
        ],
        web: ["same core/profile", "CSV price", "sum 209000→217000"],
      },
      null,
      2,
    ),
  );
});

test("JSON 파일 표·오류 원문·검색 위치·오래된 결과·stable 참조 복구", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await harness(page);
  const panel = page.locator(".canvas-ide-panel"),
    sourcePath = panel.getByLabel("프로젝트 파일 경로"),
    mode = panel.getByLabel("파일 보기 종류");
  await sourcePath.fill("data/config.json");
  await panel.getByRole("button", { name: "새 파일", exact: true }).click();
  const source = panel.getByLabel("data/config.json 파일 원문");
  await source.fill('[\n  {\n    "label": "배송",\n    "amount": 12\n  }\n]');
  await mode.selectOption("table");
  const amount = panel.getByLabel("data/config.json 행 1 amount", {
    exact: true,
  });
  await amount.fill("15");
  await amount.press("Tab");
  const id = await page.evaluate(() => {
    const t = (window as any).ideTest;
    return t.session
      .snapshot()
      .objects.find(
        (file: any) => t.model.readIdeFile(file)?.path === "data/config.json",
      ).id;
  });
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          JSON.parse(
            (window as any).ideTest.session
              .snapshot()
              .objects.find((file: any) => file.id === id).text,
          )[0].amount,
        id,
      ),
    )
    .toBe(15);
  await panel.getByLabel("프로젝트 파일과 본문 검색").fill("배송");
  await panel.getByRole("button", { name: "검색", exact: true }).click();
  await panel.getByRole("button", { name: /data\/config.json:3:/ }).click();
  await expect(source).toBeFocused();
  // Read the live CodeMirror selection through the same Vite-resolved class.
  const line = await page.evaluate(async () => {
    const load = (path: string) => import(path),
      libs = await load("/tests/ide-test-libs.ts"),
      node = document.querySelector(".canvas-ide-panel .cm-editor"),
      editor = libs.EditorView.findFromDOM(node);
    return editor.state.doc.lineAt(editor.state.selection.main.head).number;
  });
  expect(line).toBe(3);
  await page.evaluate((id) => {
    const t = (window as any).ideTest,
      file = t.session.snapshot().objects.find((file: any) => file.id === id);
    t.model.replaceIdeText(
      t.session,
      id,
      file.text,
      file.text.replace("배송", "빠른배송"),
    );
  }, id);
  await expect(
    panel.getByRole("button", { name: /오래된 결과/ }),
  ).toBeDisabled();
  await sourcePath.fill("config/settings.json");
  await panel.getByRole("button", { name: "경로 변경", exact: true }).click();
  await expect(
    panel.getByLabel("config/settings.json 파일 원문"),
  ).toContainText("빠른배송");
  await panel
    .getByRole("button", { name: "캔버스에 같은 파일 보기", exact: true })
    .click();
  await panel.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(
    panel.getByText("삭제한 파일 · config/settings.json"),
  ).toBeVisible();
  await panel.getByRole("button", { name: "파일 복원", exact: true }).click();
  await expect(
    panel.getByLabel("config/settings.json 파일 원문"),
  ).toContainText("빠른배송");
  await panel.getByLabel("config/settings.json 파일 원문").fill("[{broken");
  await mode.selectOption("table");
  await expect(panel.getByRole("alert")).toContainText(
    "표를 해석할 수 없습니다",
  );
  const result = await page.evaluate((id) => {
    const t = (window as any).ideTest,
      objects = t.session.snapshot().objects;
    return {
      id: objects.find((file: any) => file.id === id).id,
      text: objects.find((file: any) => file.id === id).text,
      views: objects.filter(
        (view: any) => t.model.readIdeView(view)?.targetId === id,
      ).length,
    };
  }, id);
  expect(result.id).toBe(id);
  expect(result.text).toBe("[{broken");
  expect(result.views).toBe(1);
  await page.screenshot({
    path: artifactPath("ide-json-file-recovery.png"),
    fullPage: true,
  });
});

test("사용자 CSS 요소 선택·원문 선언 검토·같은파일 반영·stale와초안 보존", async ({
  page,
}) => {
  test.setTimeout(120000);
  await harness(page);
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (file: any) => t.model.readIdeFile(file)?.path === "src/main.js",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text +
        "\ndocument.querySelector('h1').addEventListener('click',()=>document.querySelector('#total').textContent='unexpected business click');\n",
    );
  });
  await page.getByRole("button", { name: "실행", exact: true }).click();
  const frame = page.frameLocator('iframe[title="main 실행 화면"]');
  await expect(frame.locator("#total")).toHaveText("상품 가격: 1000");
  await page.getByRole("checkbox", { name: "저장 후 다시 실행" }).check();
  await page
    .getByRole("button", { name: "CSS 소스 속성", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "CSS 소스 속성 편집" });
  await panel.getByRole("button", { name: "요소 선택", exact: true }).click();
  await frame.locator("h1").click();
  await expect(panel.getByLabel("CSS 속성 원문 값")).toHaveValue("#f2cc72");
  await expect(frame.locator("#total")).toHaveText("상품 가격: 1000");
  await panel.getByLabel("CSS 속성 원문 값").fill("#22bb88");
  await panel
    .getByRole("button", { name: "검토한 CSS 코드 변경", exact: true })
    .click();
  await expect(frame.locator("h1")).toHaveCSS("color", "rgb(34, 187, 136)");
  await page
    .locator(".canvas-ide-panel")
    .getByRole("button", { name: "style.css", exact: true })
    .click();
  await expect(page.getByLabel("style.css 파일 원문")).toContainText("#22bb88");
  await page.getByRole("checkbox", { name: "저장 후 다시 실행" }).uncheck();
  await panel.getByRole("button", { name: "요소 선택", exact: true }).click();
  await frame.locator("h1").click();
  await panel.getByLabel("CSS 속성 원문 값").fill("#cc3377");
  await page.evaluate(() => {
    const t = (window as any).ideTest,
      file = t.session
        .snapshot()
        .objects.find(
          (file: any) => t.model.readIdeFile(file)?.path === "style.css",
        );
    t.model.replaceIdeText(
      t.session,
      file.id,
      file.text,
      file.text + "\n/* peer change kept */\n",
    );
  });
  await expect(
    panel.getByRole("button", { name: "검토한 CSS 코드 변경", exact: true }),
  ).toBeDisabled();
  await expect(panel.getByLabel("CSS 속성 원문 값")).toHaveValue("#cc3377");
  await expect(page.getByLabel("style.css 파일 원문")).toContainText(
    "peer change kept",
  );
  await page.screenshot({
    path: artifactPath("ide-css-source-cas.png"),
    fullPage: true,
  });
});

test("구문 진단은 첫 실패와 이전 정상 실행 뒤에도 검사한 원문·정확한 행을 연다", async ({
  page,
}) => {
  await harness(page);
  await page.evaluate(async () => {
    const load = (path: string) => import(path),
      [libs, panels] = await Promise.all([
        load("/tests/ide-test-libs.ts"),
        load("/src/CanvasIdePanel.tsx"),
      ]);
    const t = (window as any).ideTest;
    const aside = document.createElement("aside");
    aside.id = "diagnostic-code-view";
    Object.assign(aside.style, {
      position: "fixed",
      left: "12px",
      bottom: "8px",
      width: "600px",
      height: "310px",
      background: "white",
      zIndex: "10",
    });
    document.body.append(aside);
    function DiagnosticView() {
      const order = libs.React.useRef([] as string[]);
      const state = libs.React.useSyncExternalStore(
          t.session.subscribe,
          t.session.snapshot,
        ),
        file = state.objects.find(
          (item: any) => t.model.readIdeFile(item)?.path === "src/main.js",
        ),
        views = state.objects.filter(
          (item: any) =>
            t.model.readIdeView(item)?.view === "code" &&
            t.model.readIdeView(item)?.targetId === file?.id,
        );
      for (const view of views)
        if (!order.current.includes(view.id)) order.current.push(view.id);
      const view = views.find((view: any) => view.id === order.current.at(-1));
      return view
        ? libs.React.createElement(panels.CanvasIdeContent, {
            key: view.id,
            session: t.session,
            object: view,
          })
        : null;
    }
    libs.ReactDom.createRoot(aside).render(
      libs.React.createElement(DiagnosticView),
    );
    (window as any).diagnosticLocations = [];
    window.addEventListener("workanything:ide-location", (event: Event) =>
      (window as any).diagnosticLocations.push((event as CustomEvent).detail),
    );
  });
  const change = async (text: string) =>
    page.evaluate((text) => {
      const t = (window as any).ideTest,
        file = t.session
          .snapshot()
          .objects.find(
            (item: any) => t.model.readIdeFile(item)?.path === "src/main.js",
          );
      t.model.replaceIdeText(t.session, file.id, file.text, text);
    }, text);
  const selectedLine = () =>
    page.evaluate(async () => {
      const load = (path: string) => import(path);
      const libs = await load("/tests/ide-test-libs.ts"),
        node = document.querySelector("#diagnostic-code-view .cm-editor")!,
        editor = libs.EditorView.findFromDOM(node)!;
      return editor.state.doc.lineAt(editor.state.selection.main.head).number;
    });
  const source = page
      .locator("#diagnostic-code-view")
      .getByLabel("src/main.js 파일 원문"),
    first = "// first failed source\n\nconst broken = ;",
    second = "// second failed source\n\n\nconst next = ;";
  await change(first);
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page
    .locator(".ide-diagnostics")
    .getByRole("button", { name: /src\/main.js:3:/ })
    .click();
  await expect(source).toContainText("const broken = ;");
  await expect.poll(selectedLine).toBe(3);
  const firstLocation = await page.evaluate(() =>
    (window as any).diagnosticLocations.at(-1),
  );
  expect(firstLocation.sourceText).toBe(first);
  expect(firstLocation.sourceSnapshotId).toMatch(/^[0-9a-f]{64}$/);
  await change("document.querySelector('#total').textContent='fixed source';");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  const frame = page.frameLocator('iframe[title="main 실행 화면"]');
  await expect(frame.locator("#total")).toHaveText("fixed source");
  await change(second);
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(frame.locator("#total")).toHaveText("fixed source");
  await page
    .locator(".ide-diagnostics")
    .getByRole("button", { name: /src\/main.js:4:/ })
    .click();
  await expect(source).toContainText("const next = ;");
  await expect.poll(selectedLine).toBe(4);
  const secondLocation = await page.evaluate(() =>
    (window as any).diagnosticLocations.at(-1),
  );
  expect(secondLocation.sourceText).toBe(second);
  expect(secondLocation.sourceSnapshotId).not.toBe(
    firstLocation.sourceSnapshotId,
  );
  await change(second + "\n// changed after diagnosis");
  await page
    .locator(".ide-diagnostics")
    .getByRole("button", { name: /src\/main.js:4:/ })
    .click();
  await expect(page.locator("#diagnostic-code-view")).toContainText(
    "이 진단은 이전 snapshot의 위치입니다",
  );
  await expect(source).toContainText("changed after diagnosis");
  await change("console.error('unknown-file.js:3:4 unrecognized location');");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(
    page
      .locator(".ide-diagnostics")
      .getByRole("button", { name: /unknown-file.js:3:4/ }),
  ).toBeDisabled();
  const stored = await page.evaluate(
    () => (window as any).ideTest.session.snapshot().objects,
  );
  expect(JSON.stringify(stored)).not.toContain("sourceSnapshot");
  await writeFile(
    artifactPath("ide-diagnostic-source-snapshot.json"),
    JSON.stringify(
      {
        ...(await sourceEvidence(page)),
        firstLocation,
        secondLocation,
        checks: [
          "initial syntax failure opens exact candidate body and line3",
          "last good frame preserved while candidate source opens line4",
          "later source change retains stale location guard",
          "unknown source location link disabled",
          "private diagnostic snapshot not stored in shared objects",
        ],
      },
      null,
      2,
    ),
  );
});
