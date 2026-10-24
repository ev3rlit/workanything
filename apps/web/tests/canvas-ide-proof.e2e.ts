import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
  type Locator,
} from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { createServer as tcpServer } from "node:net";
import type { Server } from "node:http";
import { cp, mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { release, cpus } from "node:os";
import { readIdeRunArchive } from "../src/canvasIdeRunArchive";
import { TEST_RUN_DIR } from "./artifacts";

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, "../../..");
const sha = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const initialCsv = '\uFEFFitem,price\r\n"basic",1000\r\n';
const finalCsv = initialCsv.replace("1000", "2500");
const finalDoc =
  "# 계산 프로젝트\n\nCSV의 가격과 JavaScript 계산을 같은 실행 원본으로 검토한다.\n";
const source = [
  "let getterHits=0;",
  "let csvPrice=0;",
  "fetch('./data/items.csv').then(r=>r.text()).then(text=>{",
  "  csvPrice=Number(text.trim().split(/\\r?\\n/)[1].split(',')[1]);",
  "  document.querySelector('#data').textContent='CSV '+csvPrice;",
  "});",
  "function calculate(input) {",
  "  const base=input+1;",
  "  const model={speed:4,get hidden(){getterHits++;return 99;}};",
  "  let total=base*model.speed+csvPrice;",
  "  total+=2;",
  "  document.querySelector('#result').textContent='result '+total+' getter '+getterHits;",
  "  return total;",
  "}",
  "document.querySelector('#run').onclick=()=>calculate(7);",
].join("\n");
const invalidSource = source.replace("total+=2", "total+=");
const html =
  '<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:20px;background:#edf2ed;color:#173b2a;font:20px system-ui}button{font:20px system-ui;padding:10px 30px}p{margin:16px 0}</style><button id="run">계산하기</button><p id="result">result 0 getter 0</p><p id="data">CSV 준비 중</p><script src="./src/main.js"></script></html>';
type Obj = {
  id: string;
  kind: string;
  title: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  color: string;
  contentVersion: number;
  data: Record<string, any>;
};
type Doc = { revision: number; objects: Obj[] };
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
async function port() {
  const server = tcpServer();
  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  const result = (server.address() as { port: number }).port;
  await new Promise<void>((done) => server.close(() => done()));
  return result;
}
async function hashes(
  directory: string,
): Promise<Record<string, { bytes: number; sha256: string }>> {
  const result: Record<string, { bytes: number; sha256: string }> = {};
  const walk = async (folder: string) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const bytes = await readFile(path);
        result[relative(directory, path)] = {
          bytes: bytes.length,
          sha256: sha(bytes),
        };
      } else throw Error("동결 근거에는 일반 파일만 허용합니다.");
    }
  };
  await walk(directory);
  return Object.fromEntries(
    Object.entries(result).sort(([a], [b]) => a.localeCompare(b)),
  );
}
function object(kind: string, title: string): Obj {
  return {
    id: randomUUID(),
    kind,
    title,
    x: 20,
    y: 20,
    width: 780,
    height: 800,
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
  const project = object("ide-project", "편집에서 복구까지"),
    runtime = object("ide-view", "같은 프로젝트 실제 실행");
  runtime.x = 840;
  runtime.width = 880;
  const files = [
    ["index.html", html, "text/html"],
    ["src/main.js", source.replace("speed:4", "speed:3"), "text/javascript"],
    ["data/items.csv", initialCsv, "text/csv"],
    ["docs/design.md", "# 계산 프로젝트\n\n초기 문서\n", "text/markdown"],
    [
      "dependencies.lock.json",
      '{"profile":"web-static","dependencies":[]}\n',
      "application/json",
    ],
  ].map(([path, text, mediaType]) => ({
    ...object("ide-file", path),
    x: 1800,
    text,
    data: {
      ideFile: {
        namespace: "workanything.ide-file.v1",
        projectId: project.id,
        path,
        mediaType,
        encoding: "utf-8",
      },
    },
  }));
  project.data.ide = {
    namespace: "workanything.ide-project.v1",
    version: 1,
    source: "managed",
    entries: { main: { id: "main", fileId: files[0].id, profileId: "static" } },
    profiles: {
      static: {
        id: "static",
        kind: "web-static",
        version: 1,
        lockFileId: files[4].id,
      },
    },
  };
  runtime.data.ideView = {
    namespace: "workanything.ide-view.v1",
    projectId: project.id,
    targetId: "main",
    view: "runtime",
  };
  const docView = object("ide-view", "같은 문서의 보존된 참조");
  docView.y = 1250;
  docView.data.ideView = {
    namespace: "workanything.ide-view.v1",
    projectId: project.id,
    targetId: files[3].id,
    view: "document",
  };
  const doc = await personal<Doc>(page, "readDocument", { id: canvasId });
  await personal(page, "command", {
    id: canvasId,
    command: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      expectedRevision: doc.revision,
      operations: [project, ...files, runtime, docView].map((object) => ({
        type: "create",
        object,
      })),
    },
  });
  return {
    canvasId,
    projectId: project.id,
    viewId: runtime.id,
    jsId: files[1].id,
    csvId: files[2].id,
    docId: files[3].id,
    lockId: files[4].id,
  };
}
async function replaceEditor(page: Page, editor: Locator, text: string) {
  await editor.click({ position: { x: 12, y: 12 } });
  // CodeMirror virtualizes its DOM. Real select-all/insertText changes the editor
  // transaction; locator.fill can replace only the visible DOM representation.
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

test("실제 생산 Electron 한 프로젝트: 편집·저장·기기 실행·진단·중단점·Git 선택 SHA·재시작·소스 ZIP 복원", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron과 명시 기기 승인이 필요한 검사입니다.",
  );
  test.setTimeout(240_000);
  const checkpointRoot = process.env.WA_IDE_PROOF_CHECKPOINT
    ? resolve(process.env.WA_IDE_PROOF_CHECKPOINT)
    : root;
  const directory = join(TEST_RUN_DIR, "canvas-ide-proof"),
    frozen = join(directory, "frozen"),
    profile = join(directory, "profile"),
    approved = join(directory, "approved"),
    repo = join(approved, "repo");
  await mkdir(join(frozen, "target/debug"), { recursive: true });
  await mkdir(join(frozen, "apps/web"), { recursive: true });
  const markerBefore = await readFile(
    join(checkpointRoot, "apps/web/dist/.workanything-build.json"),
  );
  for (const path of [
    "apps/desktop",
    "apps/ide-host",
    "skills",
    "apps/web/src",
    "crates/wa-server/src",
    "crates/wa-core/src",
    "crates/wa-cli/src",
  ])
    await cp(join(checkpointRoot, path), join(frozen, path), {
      recursive: true,
      filter: (path) =>
        !/(?:^|\/)(?:node_modules|resources|dist)(?:\/|$)/.test(path),
    });
  for (const path of [
    "target/debug/wa-server",
    "target/debug/wa",
    "Cargo.lock",
    "package-lock.json",
    "package.json",
  ])
    await cp(join(checkpointRoot, path), join(frozen, path));
  await cp(
    join(checkpointRoot, "apps/web/dist"),
    join(frozen, "apps/web/dist"),
    {
      recursive: true,
    },
  );
  expect(
    sha(
      await readFile(
        join(checkpointRoot, "apps/web/dist/.workanything-build.json"),
      ),
    ),
  ).toBe(sha(markerBefore));
  const marker = JSON.parse(markerBefore.toString()),
    buildFiles = await hashes(join(frozen, "apps/web/dist"));
  delete buildFiles[".workanything-build.json"];
  expect(buildFiles).toEqual(marker.files);
  const frozenHashes = await hashes(frozen);
  const startedAt = new Date().toISOString(),
    started = performance.now();
  const records: any[] = [];
  const evidence: Record<string, any> = {
    startedAt,
    environment: {
      platform: process.platform,
      osRelease: release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      node: process.version,
      production: true,
      viewport: { width: 2000, height: 1400 },
      documents: 1,
      simulatedLatencyMs: 0,
      trafficThrottle: false,
    },
    build: {
      builtAt: marker.builtAt,
      markerSha256: sha(markerBefore),
      frozenTreeSha256: sha(JSON.stringify(frozenHashes)),
      files: Object.keys(frozenHashes).length,
      testSha256: sha(await readFile(import.meta.filename)),
    },
    records,
  };
  await writeFile(
    join(directory, "frozen-source.json"),
    JSON.stringify(frozenHashes, null, 2) + "\n",
    { flag: "wx" },
  );
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(join(repo, "data"), { recursive: true });
  await mkdir(profile, { recursive: true });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({
      mode: "local",
      runtimeRoot: approved,
      runtimeEnabled: false,
    }),
    { flag: "wx" },
  );
  await writeFile(
    join(repo, "src/main.js"),
    source.replace("speed:4", "speed:3"),
  );
  await writeFile(join(repo, "data/items.csv"), initialCsv);
  await writeFile(join(repo, "user-dirty.txt"), "tracked baseline\n");
  const git = async (...args: string[]) =>
    (
      await exec("git", args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
      })
    ).stdout.trim();
  await git("init", "-b", "main");
  await git("config", "user.name", "IDE Proof Fixture");
  await git("config", "user.email", "proof@example.test");
  await git("add", ".");
  await git(
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "isolated proof baseline",
  );
  await writeFile(join(repo, "user-dirty.txt"), "사용자의 기존 tracked 변경\n");
  await writeFile(
    join(repo, "untracked.txt"),
    "사용자의 기존 untracked 파일\n",
  );
  const dirtyBefore = {
    tracked: sha(await readFile(join(repo, "user-dirty.txt"))),
    untracked: sha(await readFile(join(repo, "untracked.txt"))),
    csv: sha(await readFile(join(repo, "data/items.csv"))),
    head: await git("rev-parse", "HEAD"),
    status: await git("status", "--short"),
  };
  evidence.gitBefore = dirtyBefore;
  const hostPort = await port(),
    hostOrigin = `http://localhost:${hostPort}`,
    token = randomUUID() + randomUUID();
  let web: PreviewServer | undefined,
    host: Server | undefined,
    app: ElectronApplication | undefined,
    page: Page | undefined;
  const logs: string[] = [],
    errors: string[] = [],
    requests: string[] = [];
  let appOrigin = "";
  const checkpoint = async (name: string, detail: unknown = {}) => {
    records.push({
      name,
      at: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - started),
      detail,
    });
    await writeFile(
      join(directory, "progress.json"),
      JSON.stringify(evidence, null, 2) + "\n",
    );
  };
  try {
    web = await preview({
      root: join(frozen, "apps/web"),
      configFile: false,
      preview: { host: "127.0.0.1", port: await port(), strictPort: true },
    });
    const address = web.httpServer.address();
    if (!address || typeof address === "string")
      throw Error("생산 웹 포트가 없습니다.");
    const origin = `http://127.0.0.1:${address.port}`;
    const hostModule = await import(
      pathToFileURL(join(frozen, "apps/ide-host/main.mjs")).href
    );
    const hostCount = async () => {
      const response = await fetch(hostOrigin + "/health", {
        headers: { origin: appOrigin, authorization: `Bearer ${token}` },
      });
      return (await response.json()).runs;
    };
    const launch = async () => {
      const env = Object.fromEntries(
        Object.entries({
          ...process.env,
          WA_DESKTOP_DEV_URL: origin,
          WA_DESKTOP_DEV_PROFILE: profile,
          WA_DESKTOP_TEST_MODE: "1",
          WA_IDE_HOST_ORIGIN: hostOrigin,
        }).filter(
          (item): item is [string, string] => typeof item[1] === "string",
        ),
      );
      delete env.ELECTRON_RUN_AS_NODE;
      app = await _electron.launch({
        args: [join(frozen, "apps/desktop")],
        cwd: frozen,
        env,
        timeout: 30_000,
      });
      app.process().stdout?.on("data", (bytes) => logs.push(bytes.toString()));
      app.process().stderr?.on("data", (bytes) => logs.push(bytes.toString()));
      const result = await app.firstWindow();
      result.on("pageerror", (error) => errors.push(error.message));
      result.on("request", (request) => {
        if (
          !request.url().startsWith(origin) &&
          !request.url().startsWith(new URL(result.url()).origin) &&
          !request.url().startsWith(hostOrigin) &&
          /^https?:/.test(request.url())
        )
          requests.push(request.url());
      });
      await expect(
        result.getByRole("heading", { name: "개인 작업", exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setBounds({ width: 2000, height: 1400 });
        win.showInactive();
      });
      evidence.environment.actualContentBounds = await app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].getContentBounds(),
      );
      return result;
    };
    page = await launch();
    evidence.environment.electronPid = app!.process().pid;
    appOrigin = new URL(page.url()).origin;
    host = hostModule.createIdeHost({ token, appOrigin, port: hostPort });
    await new Promise<void>((done, reject) => {
      host!.once("error", reject);
      host!.listen(hostPort, "127.0.0.1", done);
    });
    evidence.environment.versions = await app!.evaluate(() => process.versions);
    const ids = await seed(page);
    evidence.ids = ids;
    const readDoc = () =>
      personal<Doc>(page!, "readDocument", { id: ids.canvasId });
    const file = async (id: string) =>
      (await readDoc()).objects.find((item) => item.id === id)!;
    const open = async () => {
      await page!.locator(".personal-recent-grid button").first().click();
      await expect(
        page!.locator(`[data-object-id="${ids.projectId}"] .canvas-ide-panel`),
      ).toBeVisible();
      const maximize = page!.getByRole("button", {
        name: "영역 최대화",
        exact: true,
      });
      if ((await maximize.count()) === 3) await maximize.nth(1).click();
    };
    await open();
    let panel = page.locator(
        `[data-object-id="${ids.projectId}"] .canvas-ide-panel`,
      ),
      runtime = page.locator(`[data-object-id="${ids.viewId}"] .ide-runtime`);
    const select = async (path: string, mode = "code") => {
      await panel
        .getByRole("navigation", { name: "프로젝트 파일", exact: true })
        .getByRole("button", { name: path, exact: true })
        .click();
      await panel
        .getByLabel("파일 보기 종류", { exact: true })
        .selectOption(mode);
    };
    const save = async () => {
      await panel
        .getByRole("button", { name: "지금 저장", exact: true })
        .click();
      await expect(panel.locator(".ide-save-state")).toContainText(
        "이 기기에 저장됨",
      );
    };
    await select("data/items.csv", "table");
    const cell = panel.getByLabel("data/items.csv 행 1 price", { exact: true });
    await cell.fill("2500");
    await cell.press("Enter");
    await save();
    expect((await file(ids.csvId)).text).toBe(finalCsv);
    await select("docs/design.md", "document");
    await replaceEditor(
      page,
      panel.getByLabel("docs/design.md 파일 원문", { exact: true }),
      finalDoc,
    );
    await save();
    expect((await file(ids.docId)).text).toBe(finalDoc);
    // Rename/tombstone/restore use the same ID; an existing canvas view must survive.
    const docView = (await readDoc()).objects.find(
      (item) =>
        item.kind === "ide-view" && item.data.ideView?.targetId === ids.docId,
    )!;
    await panel
      .getByLabel("프로젝트 파일 경로", { exact: true })
      .fill("docs/guide.md");
    await panel.getByRole("button", { name: "경로 변경", exact: true }).click();
    await expect
      .poll(async () => (await file(ids.docId)).data.ideFile.path)
      .toBe("docs/guide.md");
    await panel.getByRole("button", { name: "삭제", exact: true }).click();
    await expect
      .poll(async () => (await file(ids.docId)).data.ideFile.deleted)
      .toBe(true);
    await panel
      .getByRole("button", { name: "복원", exact: true })
      .first()
      .click();
    await expect
      .poll(async () => (await file(ids.docId)).data.ideFile.deleted)
      .toBe(false);
    expect((await file(docView.id)).data.ideView.targetId).toBe(ids.docId);
    await select("src/main.js");
    await replaceEditor(
      page,
      panel.getByLabel("src/main.js 파일 원문", { exact: true }),
      source,
    );
    await save();
    expect((await file(ids.jsId)).text).toBe(source);
    await checkpoint("same-project-edited-saved", {
      jsId: ids.jsId,
      csvId: ids.csvId,
      docId: ids.docId,
      docViewId: docView.id,
      jsSha256: sha(source),
      csvSha256: sha(finalCsv),
      documentSha256: sha(finalDoc),
    });
    // Native execution must first fail without the user's real settings approval.
    await runtime.getByLabel("IDE 실행 위치").selectOption("device");
    await runtime.getByLabel("호스트 주소", { exact: true }).fill(hostOrigin);
    await runtime.getByLabel("연결 키", { exact: true }).fill(token);
    await runtime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(runtime.getByRole("alert")).toContainText("승인");
    await expect.poll(hostCount).toBe(0);
    const settingsReady = app!.waitForEvent("window", {
      predicate: (window) => window !== page,
    });
    await personal(page, "openRuntimeSettings");
    const settings = await settingsReady;
    await settings
      .getByRole("button", { name: "내 기기의 개인 실행 승인", exact: true })
      .click();
    await expect(settings.locator("#runtime-state")).toContainText("켜짐");
    await settings.close();
    const endpoint = `/canvases/${ids.canvasId}/runtime/browsers`,
      native = runtime.locator(".browser-stage > img");
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(native).toBeVisible({ timeout: 30_000 });
    const nativeId = (await native.getAttribute("data-browser-session-id"))!,
      snapshotId = (await native.getAttribute("data-source-snapshot"))!;
    const pick = async (x: number, y: number) =>
      (
        await device(
          page!,
          `${endpoint}/${await native.getAttribute("data-browser-session-id")}/actions`,
          "POST",
          { type: "pick", x, y },
        )
      ).pick;
    await expect
      .poll(async () => (await pick(40, 140)).text)
      .toContain("CSV 2500");
    await checkpoint("real-native-after-explicit-approval", {
      snapshotId,
      nativeId,
      state: (await device(page, `${endpoint}/${nativeId}/state`)).session,
    });
    await page.screenshot({
      path: join(directory, "01-source-and-native.png"),
    });
    // Invalid bytes are edited through CodeMirror and diagnostics must navigate
    // to that failed snapshot, never the preceding successful run.
    await replaceEditor(
      page,
      panel.getByLabel("src/main.js 파일 원문", { exact: true }),
      invalidSource,
    );
    await save();
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    const diagnostic = runtime
      .locator(".ide-diagnostics button")
      .filter({ hasText: "src/main.js:11:" });
    await expect(diagnostic).toBeVisible();
    await diagnostic.click();
    await expect
      .poll(async () =>
        (await readDoc()).objects.some(
          (item) =>
            item.kind === "ide-view" &&
            item.data.ideView?.targetId === ids.jsId,
        ),
      )
      .toBe(true);
    let doc = await readDoc();
    const errorView = doc.objects.find(
      (item) =>
        item.kind === "ide-view" && item.data.ideView?.targetId === ids.jsId,
    )!;
    expect(errorView).toBeTruthy();
    const errorEditor = page
      .locator(`[data-object-id="${errorView.id}"]`)
      .getByLabel("src/main.js 파일 원문", { exact: true });
    await expect(errorEditor).toBeFocused();
    const location = await errorEditor.evaluate((element) => {
      const selection = getSelection(),
        anchor = selection?.anchorNode,
        lines = [...element.querySelectorAll(".cm-line")],
        line = lines.findIndex((node) =>
          Boolean(anchor && node.contains(anchor)),
        );
      return {
        line: line + 1,
        text: lines[line]?.textContent,
        column: selection?.anchorOffset,
      };
    });
    expect(location.line).toBe(11);
    expect(location.text).toBe("  total+=;");
    await checkpoint("failed-snapshot-exact-source-location", {
      fileId: ids.jsId,
      viewId: errorView.id,
      diagnostic: await diagnostic.textContent(),
      location,
      sourceSha256: sha(invalidSource),
      previousSnapshotId: snapshotId,
    });
    await page.screenshot({
      path: join(directory, "02-diagnostic-source.png"),
    });
    // Fix the same canonical file through the diagnostic's code view.
    await replaceEditor(page, errorEditor, source);
    await save();
    expect((await file(ids.jsId)).text).toBe(source);
    await runtime.getByRole("button", { name: "실행", exact: true }).click();
    await expect(native).toBeVisible();
    await expect
      .poll(() => native.getAttribute("data-browser-session-id"))
      .not.toBe(nativeId);
    await expect
      .poll(() => native.getAttribute("data-source-snapshot"))
      .toBe(snapshotId);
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
      debug.getByRole("button", { name: "중단점 추가", exact: true }),
    ).toBeEnabled();
    const currentNative = (await native.getAttribute(
      "data-browser-session-id",
    ))!;
    await expect(async () =>
      device(page!, `${endpoint}/${currentNative}/actions`, "POST", {
        type: "debug",
        action: "breakpoint",
        snapshotId: "0".repeat(64),
        fileId: ids.jsId,
        path: "src/main.js",
        digest: sha(source),
        line: 11,
        column: 1,
      }),
    ).rejects.toThrow();
    await debug.getByLabel("중단점 행", { exact: true }).fill("11");
    await debug
      .getByRole("button", { name: "중단점 추가", exact: true })
      .click();
    await checkpoint("breakpoint-requested", {
      nativeId: currentNative,
      snapshotId,
      line: 11,
      fileId: ids.jsId,
    });
    await expect(
      debug.getByRole("list", { name: "중단점 목록" }),
    ).toContainText("src/main.js:11:1", { timeout: 45_000 });
    const clickRun = async () => {
      await runtime
        .getByRole("button", { name: "입력 시작", exact: true })
        .click();
      const state = (
          await device(
            page!,
            `${endpoint}/${await native.getAttribute("data-browser-session-id")}/state`,
          )
        ).session,
        box = (await native.boundingBox())!,
        scale = Math.min(
          box.width / state.device.width,
          box.height / state.device.height,
        );
      await page!.mouse.click(
        box.x + (box.width - state.device.width * scale) / 2 + 80 * scale,
        box.y + (box.height - state.device.height * scale) / 2 + 42 * scale,
      );
    };
    await clickRun();
    await expect(debug.getByRole("status")).toContainText("중단됨");
    const stack = debug.getByRole("list", { name: "호출 스택" });
    await expect(stack).toContainText("calculate · src/main.js:11");
    await stack.getByRole("button", { name: /^calculate/ }).click();
    const variables = debug.locator('[aria-label="변수와 범위"]');
    await expect(variables).toContainText("2532");
    await variables.locator("dd button").first().click();
    await expect(debug.locator('[aria-label="변수 속성"]')).toContainText(
      "접근자 · 자동 평가하지 않음",
    );
    await page.screenshot({ path: join(directory, "03-paused-locals.png") });
    await debug.getByRole("button", { name: "다음 줄", exact: true }).click();
    await expect(stack).toContainText("src/main.js:12");
    await stack.getByRole("button", { name: /^calculate/ }).click();
    await expect(variables).toContainText("2534");
    const pausedStack = await stack.textContent();
    await debug.getByRole("button", { name: "계속 실행", exact: true }).click();
    await expect(debug.getByRole("status")).toContainText("실행 중");
    await debug
      .getByRole("button", { name: "중단점 제거", exact: true })
      .click();
    await checkpoint("same-file-breakpoint-locals-step-resume", {
      snapshotId,
      fileId: ids.jsId,
      beforeTotal: 2532,
      afterTotal: 2534,
      getterAccessorNotEvaluated: true,
      wrongSnapshotRejected: true,
      stack: pausedStack,
    });
    // Changing canonical source invalidates the open debugger's byte identity.
    await replaceEditor(
      page,
      panel.getByLabel("src/main.js 파일 원문", { exact: true }),
      source + "\n// stale guard\n",
    );
    await save();
    await expect(
      debug.getByRole("button", { name: "중단점 추가", exact: true }),
    ).toBeDisabled();
    await expect(debug).toContainText("소스가 변경되었습니다");
    await expect(async () =>
      device(page!, `${endpoint}/${currentNative}/actions`, "POST", {
        type: "debug",
        action: "breakpoint",
        snapshotId,
        fileId: ids.jsId,
        path: "src/main.js",
        digest: sha(source),
        line: 11,
        column: 1,
      }),
    ).rejects.toThrow();
    await replaceEditor(
      page,
      panel.getByLabel("src/main.js 파일 원문", { exact: true }),
      source,
    );
    await save();
    await debug
      .getByRole("button", { name: "디버거 해제", exact: true })
      .click();
    await expect(
      debug.getByRole("button", { name: "디버거 연결", exact: true }),
    ).toBeVisible();
    expect((await pick(40, 95)).text).toContain("result 2534 getter 0");
    await checkpoint("debug-detach-getter-zero-stale-rejected", {
      snapshotId,
      getterHits: 0,
      staleSnapshotRejected: true,
    });
    // The fixed selection toolbar can cover a control at the viewport bottom.
    // Deselect with a real blank-canvas click, without force clicks.
    await page
      .locator('.dock-canvas-slot[data-active="true"] .canvas-surface')
      .click({ position: { x: 25, y: 70 } });
    await expect(page.locator(".selection-actions")).toHaveCount(0);
    await runtime
      .getByRole("button", { name: "JavaScript 디버거", exact: true })
      .click();
    // Review actual Git metadata and immutable old/new SHA before writing one file.
    await panel
      .getByRole("button", { name: "개인 Git checkout 연결·비교", exact: true })
      .click();
    const checkout = panel.locator(".ide-checkout-panel");
    await checkout
      .getByRole("button", { name: "기기 owner 확인·연결", exact: true })
      .click();
    await checkout
      .getByText("다른 승인된 checkout 또는 기존 worktree 폴더 연결", {
        exact: true,
      })
      .click();
    await checkout
      .getByLabel("새 checkout 작업 공간 ID", { exact: true })
      .fill("proof-checkout");
    await checkout
      .getByLabel("checkout 기기 폴더 경로", { exact: true })
      .fill(repo);
    await checkout
      .getByRole("button", { name: "이 폴더 연결하고 열기", exact: true })
      .click();
    await checkout
      .getByText("Git HEAD·브랜치·작업 상태·diff 조회", { exact: true })
      .click();
    await checkout
      .getByRole("button", { name: "HEAD ↔ 현재 worktree diff", exact: true })
      .click();
    await expect(checkout.locator(".checkout-patch").last()).toContainText(
      "user-dirty.txt",
    );
    await checkout
      .getByLabel("checkout 반영할 관리형 파일", { exact: true })
      .selectOption(ids.jsId);
    await checkout
      .getByRole("button", {
        name: "양쪽 원문·SHA·Git 문맥 고정해서 비교",
        exact: true,
      })
      .click();
    const review = checkout.locator(".checkout-review").last();
    await expect(review).toContainText(sha(source));
    await expect(review).toContainText(
      sha(source.replace("speed:4", "speed:3")),
    );
    await checkout.getByLabel("src/main.js 반영 선택", { exact: true }).check();
    await checkout
      .getByLabel("선택 checkout 파일 반영 확인", { exact: true })
      .check();
    await checkout
      .getByRole("button", {
        name: "확인한 선택 파일만 checkout에 반영",
        exact: true,
      })
      .click();
    await expect(checkout.locator(".checkout-receipts")).toContainText(
      "반영 성공",
    );
    expect((await readFile(join(repo, "src/main.js"))).toString()).toBe(source);
    expect(sha(await readFile(join(repo, "user-dirty.txt")))).toBe(
      dirtyBefore.tracked,
    );
    expect(sha(await readFile(join(repo, "untracked.txt")))).toBe(
      dirtyBefore.untracked,
    );
    expect(sha(await readFile(join(repo, "data/items.csv")))).toBe(
      dirtyBefore.csv,
    );
    expect(await git("rev-parse", "HEAD")).toBe(dirtyBefore.head);
    await checkpoint("same-file-git-selected-sha-apply", {
      fileId: ids.jsId,
      snapshotId,
      sourceSha256: sha(source),
      receipt: await checkout.locator(".checkout-receipts").textContent(),
      status: await git("status", "--short"),
      headUnchanged: true,
      existingDirtyAndUntrackedPreserved: true,
      unselectedCsvPreserved: true,
    });
    await page.screenshot({
      path: join(directory, "04-git-review-receipt.png"),
    });
    await panel
      .getByRole("button", { name: "개인 checkout 비교 닫기", exact: true })
      .click();
    await runtime
      .getByRole("button", { name: "화면 캡처", exact: true })
      .click();
    await expect(runtime.getByAltText(/고정 기기 화면 캡처/)).toBeVisible();
    const downloadReady = page.waitForEvent("download");
    await runtime
      .getByRole("button", { name: "당시 소스 ZIP 저장", exact: true })
      .click();
    const download = await downloadReady,
      archivePath = join(directory, "source-snapshot.zip");
    await download.saveAs(archivePath);
    const archiveBytes = await readFile(archivePath),
      archive = await readIdeRunArchive(archiveBytes);
    expect(archive.snapshot.id).toBe(snapshotId);
    expect(
      archive.snapshot.files.find((item) => item.id === ids.jsId)?.text,
    ).toBe(source);
    expect(
      archive.snapshot.files.find((item) => item.id === ids.csvId)?.text,
    ).toBe(finalCsv);
    expect(
      archive.snapshot.files.find((item) => item.id === ids.docId)?.path,
    ).toBe("docs/guide.md");
    expect(archive.snapshot.lockFileId).toBe(ids.lockId);
    const shared = await readDoc();
    await writeFile(
      join(directory, "canonical-before-restart.json"),
      JSON.stringify(shared, null, 2) + "\n",
    );
    const sharedText = JSON.stringify(shared);
    for (const forbidden of [
      token,
      hostOrigin,
      repo,
      currentNative,
      "callFrameId",
      "objectGroup",
      "deviceKey",
      "expectedSha256",
      "proof-checkout",
    ])
      expect(sharedText).not.toContain(forbidden);
    await runtime.getByRole("button", { name: "중지", exact: true }).click();
    await expect(native).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    await checkpoint("source-archive-and-device-stop", {
      snapshotId,
      archiveSha256: sha(archiveBytes),
      archiveBytes: archiveBytes.length,
      files: archive.snapshot.files.map((item) => ({
        id: item.id,
        path: item.path,
        digest: item.digest,
      })),
      hostRuns: 0,
    });
    const revokeReady = app!.waitForEvent("window", {
      predicate: (window) => window !== page,
    });
    await personal(page, "openRuntimeSettings");
    const revoke = await revokeReady;
    await revoke
      .getByRole("button", { name: "개인 실행 해제·종료", exact: true })
      .click();
    await expect(revoke.locator("#runtime-state")).toContainText("꺼짐");
    await revoke.close();
    await app!.close();
    app = undefined;
    page = await launch();
    await open();
    panel = page.locator(
      `[data-object-id="${ids.projectId}"] .canvas-ide-panel`,
    );
    runtime = page.locator(`[data-object-id="${ids.viewId}"] .ide-runtime`);
    await expect(runtime.locator(".browser-stage > img")).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    expect(
      (await readDoc()).objects.filter((item) => item.kind === "ide-file"),
    ).toEqual(shared.objects.filter((item) => item.kind === "ide-file"));
    const canvas = page.locator('.dock-canvas-slot[data-active="true"]');
    await canvas
      .getByRole("button", { name: "프로젝트 파일 추가", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await readDoc()).objects.filter(
            (item) => item.kind === "ide-project",
          ).length,
      )
      .toBe(2);
    doc = await readDoc();
    const restoredProject = doc.objects.find(
      (item) => item.kind === "ide-project" && item.id !== ids.projectId,
    )!;
    expect(restoredProject).toBeTruthy();
    const restoredPanel = page.locator(
      `[data-object-id="${restoredProject.id}"] .canvas-ide-panel`,
    );
    await restoredPanel
      .getByLabel("실행 원본 ZIP 가져오기", { exact: true })
      .setInputFiles(archivePath);
    await expect(restoredPanel).toContainText("새 snapshot으로 식별합니다");
    await expect
      .poll(async () => {
        const stored = await readDoc();
        return (
          stored.objects.filter(
            (item) => item.data.ideFile?.projectId === restoredProject.id,
          ).length === archive.snapshot.files.length &&
          stored.objects.some(
            (item) =>
              item.data.ideView?.projectId === restoredProject.id &&
              item.data.ideView?.view === "runtime",
          )
        );
      })
      .toBe(true);
    doc = await readDoc();
    const restoredFiles = doc.objects.filter(
        (item) => item.data.ideFile?.projectId === restoredProject.id,
      ),
      restoredView = doc.objects.find(
        (item) =>
          item.data.ideView?.projectId === restoredProject.id &&
          item.data.ideView?.view === "runtime",
      )!;
    expect(restoredFiles).toHaveLength(archive.snapshot.files.length);
    for (const original of archive.snapshot.files) {
      const restored = restoredFiles.find(
        (item) => item.data.ideFile.path === original.path,
      )!;
      expect(restored.id).not.toBe(original.id);
      expect(restored.text).toBe(original.text);
    }
    const restoredRuntime = page.locator(
      `[data-object-id="${restoredView.id}"] .ide-runtime`,
    );
    await canvas
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    await expect(
      restoredRuntime.locator(".browser-stage > img, iframe"),
    ).toHaveCount(0);
    await expect.poll(hostCount).toBe(0);
    // The user explicitly revoked native execution before closing. Data survives
    // that revocation and restart; restoring an archive cannot renew approval.
    await restoredRuntime.getByLabel("IDE 실행 위치").selectOption("device");
    await restoredRuntime
      .getByLabel("호스트 주소", { exact: true })
      .fill(hostOrigin);
    await restoredRuntime.getByLabel("연결 키", { exact: true }).fill(token);
    await restoredRuntime
      .getByRole("checkbox", {
        name: "프로젝트 코드의 외부 이동·네트워크 요청 허용",
      })
      .check();
    await restoredRuntime
      .getByRole("button", { name: "실행", exact: true })
      .click();
    await expect(restoredRuntime.getByRole("alert")).toContainText("승인");
    await expect.poll(hostCount).toBe(0);
    const settingsAgainReady = app!.waitForEvent("window", {
      predicate: (window) => window !== page,
    });
    await personal(page, "openRuntimeSettings");
    const settingsAgain = await settingsAgainReady;
    await settingsAgain
      .getByRole("button", { name: "내 기기의 개인 실행 승인", exact: true })
      .click();
    await expect(settingsAgain.locator("#runtime-state")).toContainText("켜짐");
    await settingsAgain.close();
    await restoredRuntime
      .getByRole("button", { name: "실행", exact: true })
      .click();
    const restoredNative = restoredRuntime.locator(".browser-stage > img");
    await expect(restoredNative).toBeVisible({ timeout: 30_000 });
    const restoredSnapshotId = (await restoredNative.getAttribute(
        "data-source-snapshot",
      ))!,
      restoredNativeId = (await restoredNative.getAttribute(
        "data-browser-session-id",
      ))!;
    expect(restoredSnapshotId).not.toBe(snapshotId);
    await expect
      .poll(
        async () =>
          (
            await device(
              page!,
              `${endpoint}/${restoredNativeId}/actions`,
              "POST",
              { type: "pick", x: 40, y: 140 },
            )
          ).pick.text,
      )
      .toContain("CSV 2500");
    await checkpoint("app-restart-new-id-archive-restore-explicit-run", {
      originalProjectId: ids.projectId,
      restoredProjectId: restoredProject.id,
      originalSnapshotId: snapshotId,
      restoredSnapshotId,
      restoredFileIds: restoredFiles.map((item) => ({
        id: item.id,
        path: item.data.ideFile.path,
      })),
      noAutorun: true,
      nativeApprovalRequiredAgain: true,
    });
    await page.screenshot({
      path: join(directory, "05-restored-explicit-run.png"),
    });
    await restoredRuntime
      .getByRole("button", { name: "중지", exact: true })
      .click();
    await expect.poll(hostCount).toBe(0);
    expect(sha(await readFile(join(repo, "user-dirty.txt")))).toBe(
      dirtyBefore.tracked,
    );
    expect(sha(await readFile(join(repo, "untracked.txt")))).toBe(
      dirtyBefore.untracked,
    );
    expect(sha(await readFile(join(repo, "data/items.csv")))).toBe(
      dirtyBefore.csv,
    );
    expect(await hashes(frozen)).toEqual(frozenHashes);
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
    evidence.passed = true;
    evidence.completedAt = new Date().toISOString();
    evidence.elapsedMs = Math.round(performance.now() - started);
    evidence.pageErrors = errors;
    evidence.externalRequests = requests;
    await writeFile(
      join(directory, "canonical-after-restore.json"),
      JSON.stringify(await readDoc(), null, 2) + "\n",
    );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(evidence, null, 2) + "\n",
      { flag: "wx" },
    );
  } catch (error) {
    evidence.passed = false;
    evidence.failure = String(error);
    evidence.completedAt = new Date().toISOString();
    await page
      ?.screenshot({ path: join(directory, "failure.png") })
      .catch(() => {});
    await writeFile(
      join(directory, "failure.json"),
      JSON.stringify(evidence, null, 2) + "\n",
      { flag: "wx" },
    );
    throw error;
  } finally {
    await app?.close().catch(() => {});
    if (host)
      await new Promise<void>((done) => {
        host!.close(() => done());
        host!.closeAllConnections();
      });
    if (web)
      await new Promise<void>((done) => web!.httpServer.close(() => done()));
    await writeFile(
      join(directory, "electron.log"),
      logs.join("").replaceAll(token, "[PRIVATE HOST KEY REDACTED]"),
    );
  }
});
