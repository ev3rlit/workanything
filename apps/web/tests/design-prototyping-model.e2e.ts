import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "vite";
import { createReadStream, createWriteStream } from "node:fs";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  execFileSync,
  spawnSync,
  spawn,
  type ChildProcess,
} from "node:child_process";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";
import {
  validateScreen,
  readScreen,
  type UiScreen,
} from "../src/progressiveUi";
import { createUiScopedChange } from "../src/uiScopedChanges";
import { buildUiGenerationRequest } from "../src/uiGenerationContext";
import type { UiDraft } from "../src/progressiveSession";
import type { CanvasObject } from "../src/document";

const repository = resolve(import.meta.dirname, "../../..");
let backend = "http://127.0.0.1:8097";
let ownedModel: ChildProcess | undefined;
const profileCanary = "PRIVATE_PROFILE_METADATA_CANARY_DO_NOT_SEND_20261025";
const unrelatedCanary = "UNSELECTED_DOCUMENT_CANARY_DO_NOT_SEND_20261025";
const ruleText =
  "# 문화센터 시안 규칙\r\n수업 정보, 예약자 입력, 주요 신청 동작의 위계를 구분합니다. 문구는 존댓말로 쓰고 입력에는 레이블을 붙입니다. 차분한 녹색 #236346과 읽기 쉬운 간격을 사용합니다. 실제 결제나 외부 요청은 시연하지 않습니다.\r\n";
const referenceText =
  "# 이번에 안내할 클래스\n손으로 빚는 주말 도예. 11월 7일 토요일 오전 10시~12시. 마을문화센터 공예실. 수강료 20,000원. 정원 12명, 남은 자리 4명. 예약자는 이름을 입력하고 예약 내용을 확인합니다. 이 값은 테스트를 위해 작성한 가상 자료입니다.\n";
const prompts = {
  1: "동네 주민이 문화센터의 한 클래스를 확인하고 신청하는 한국어 화면을 만드세요. 선택한 자료의 클래스명, 날짜와 시간, 장소, 비용, 남은 자리를 읽기 쉽게 보여 주세요. 예약자 이름 입력과 예약 내용을 확인하는 주요 버튼을 구분하세요. 실제 결제와 네트워크 동작은 만들지 마세요.",
  2: "Create a small Korean culture-centre class reservation screen from the selected documents. Use only supported Stack, Heading, Text, Input and Button components. Show a title, the provided class details, a labeled name input and a clear reservation-review button. Choose your own element IDs, wording and layout. Emit JSONL patch objects only, one per line. Follow the supplied catalog property names. Do not use Markdown, code fences, explanations, HTML or a complete Spec object. This is a prototype with no real payment or network action.",
} as const;
const sourcePaths = [
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/UiGenerationComposer.tsx",
  "apps/web/src/UiDraftRecoveryPanel.tsx",
  "apps/web/src/uiGenerationContext.ts",
  "apps/web/src/uiGenerationPrompts.ts",
  "apps/web/src/uiScopedChanges.ts",
  "apps/web/src/uiDesignContext.ts",
  "apps/web/src/uiDraftApplication.ts",
  "apps/web/src/progressiveSession.ts",
  "apps/web/src/progressiveStream.ts",
  "apps/web/src/progressiveRenderer.tsx",
  "apps/web/src/progressive-frame.tsx",
  "apps/web/src/progressive-renderer.css",
  "apps/desktop/progressive-stream.cjs",
  "apps/desktop/main.cjs",
  "crates/wa-cli/src/progressive_stream.rs",
  "crates/wa-core/src/ui_scoped_change.rs",
  "scripts/agents/local-models.lock.json",
  "apps/web/tests/design-prototyping-model.e2e.ts",
];
const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
async function fileHash(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      sourcePaths.map(async (path) => [
        path,
        await fileHash(join(repository, path)),
      ]),
    ),
  );
}
async function modelIdentity() {
  const lock = JSON.parse(
      await readFile(
        join(repository, "scripts/agents/local-models.lock.json"),
        "utf8",
      ),
    ),
    cache = join(repository, ".cache/agent-models"),
    archive = join(cache, lock.inference.file),
    directory = join(cache, "llama.cpp-b11669/llama-b11669"),
    model = join(cache, lock.models[0].file);
  const archiveHash = await fileHash(archive),
    modelHash = await fileHash(model);
  expect(archiveHash).toBe(lock.inference.sha256);
  expect(modelHash).toBe(lock.models[0].sha256);
  expect((await stat(model)).size).toBe(lock.models[0].bytes);
  const runtime: Record<
    string,
    { sha256: string; matchesLockedArchive: boolean }
  > = {};
  for (const name of (await readdir(directory)).filter(
    (name) => name === "llama-server" || name.endsWith(".dylib"),
  )) {
    if (!(await lstat(join(directory, name))).isFile()) continue;
    const installed = await fileHash(join(directory, name)),
      packaged = digest(
        execFileSync("tar", ["-xOf", archive, `llama-b11669/${name}`], {
          maxBuffer: 80 * 1024 * 1024,
        }),
      );
    expect(installed, name).toBe(packaged);
    runtime[name] = { sha256: installed, matchesLockedArchive: true };
  }
  const response = await fetch(`${backend}/health`, {
    signal: AbortSignal.timeout(5000),
  });
  expect(
    response.ok,
    "Start the explicitly authorized cached coder model on8097 first",
  ).toBe(true);
  const version = spawnSync(join(directory, "llama-server"), ["--version"], {
    encoding: "utf8",
  });
  expect(version.status).toBe(0);
  const listener = execFileSync(
      "lsof",
      ["-nP", `-iTCP:${new URL(backend).port}`, "-sTCP:LISTEN", "-Fp"],
      { encoding: "utf8" },
    ),
    pids = [
      ...new Set(
        [...listener.matchAll(/^p(\d+)$/gm)].map((match) => Number(match[1])),
      ),
    ];
  expect(pids).toHaveLength(1);
  if (ownedModel) expect(pids[0]).toBe(ownedModel.pid);
  if (process.env.WA_UI_MODEL_SERVER_PID)
    expect(pids[0]).toBe(Number(process.env.WA_UI_MODEL_SERVER_PID));
  const serverCommand = execFileSync(
    "ps",
    ["-p", String(pids[0]), "-o", "command="],
    { encoding: "utf8" },
  ).trim();
  expect(serverCommand).not.toMatch(/--grammar|--json-schema/);
  return {
    lock,
    archiveHash,
    modelHash,
    modelBytes: (await stat(model)).size,
    runtime,
    runtimeVersion: (version.stdout + version.stderr).trim(),
    serverPid: pids[0],
    serverCommand,
    cliHash: await fileHash(join(repository, "target/debug/wa")),
    ownerHash: await fileHash(join(repository, "target/debug/wa-server")),
    health: await response.json(),
    actualModelInfo: await (await fetch(`${backend}/v1/models`)).json(),
  };
}
test.afterAll(async () => {
  if (
    !ownedModel ||
    ownedModel.exitCode !== null ||
    ownedModel.signalCode !== null
  )
    return;
  const child = ownedModel;
  await new Promise<void>((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    child.kill("SIGTERM");
  });
  ownedModel = undefined;
});
async function startOwnedCachedModel(directory: string) {
  const reservation = createHttpServer();
  await new Promise<void>((done) => reservation.listen(0, "127.0.0.1", done));
  const address = reservation.address();
  if (!address || typeof address === "string")
    throw Error("Owned model port unavailable");
  await new Promise<void>((done) => reservation.close(() => done()));
  backend = `http://127.0.0.1:${address.port}`;
  const runtime = join(
    repository,
    ".cache/agent-models/llama.cpp-b11669/llama-b11669/llama-server",
  );
  const log = createWriteStream(join(directory, "owned-model.log"), {
    flags: "wx",
    mode: 0o600,
  });
  ownedModel = spawn(
    runtime,
    [
      "-m",
      join(
        repository,
        ".cache/agent-models/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
      ),
      "--host",
      "127.0.0.1",
      "--port",
      String(address.port),
      "--ctx-size",
      "8192",
      "--parallel",
      "1",
      "--threads",
      "4",
      "--no-webui",
      "--log-disable",
    ],
    { cwd: repository, stdio: ["ignore", "pipe", "pipe"] },
  );
  ownedModel.stdout!.pipe(log, { end: false });
  ownedModel.stderr!.pipe(log, { end: false });
  ownedModel.once("exit", () => log.end());
  await expect
    .poll(
      () =>
        fetch(`${backend}/health`)
          .then((r) => r.status)
          .catch(() => 0),
      { timeout: 25000 },
    )
    .toBe(200);
}
type RecordedCall = {
  startedAt: number;
  body: string;
  status?: number;
  contentType?: string;
  wire: Buffer[];
  chunks: { at: number; bytes: number }[];
  closedAt?: number;
  abortedAt?: number;
  error?: string;
};
async function recordingProxy(calls: RecordedCall[]) {
  const pending = new Set<Promise<void>>();
  const server = createHttpServer((request, response) => {
    const operation = (async () => {
      const buffers: Buffer[] = [];
      for await (const bytes of request) buffers.push(Buffer.from(bytes));
      const call: RecordedCall = {
        startedAt: Date.now(),
        body: Buffer.concat(buffers).toString("utf8"),
        wire: [],
        chunks: [],
      };
      calls.push(call);
      const abort = new AbortController();
      response.once("close", () => {
        call.closedAt = Date.now();
        if (!response.writableEnded) {
          call.abortedAt = Date.now();
          abort.abort();
        }
      });
      try {
        const upstream = await fetch(`${backend}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: call.body,
          signal: abort.signal,
          redirect: "error",
        });
        call.status = upstream.status;
        call.contentType = upstream.headers.get("content-type") ?? "";
        response.writeHead(upstream.status, {
          "Content-Type": call.contentType,
          "Cache-Control": "no-cache",
        });
        for await (const bytes of upstream.body!) {
          const data = Buffer.from(bytes);
          call.wire.push(data);
          call.chunks.push({ at: Date.now(), bytes: data.length });
          response.write(data);
        }
        response.end();
      } catch (error) {
        call.error = error instanceof Error ? error.message : String(error);
        response.destroy();
      }
    })();
    pending.add(operation);
    void operation.finally(() => pending.delete(operation));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Recording proxy port unavailable");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.allSettled([...pending]);
    },
  };
}

test("실제 로컬 모델 C13: 검토 요청 단일 전송·원문·정본 경계 (품질 승인은 별도)", async () => {
  test.skip(
    process.env.WA_REAL_UI_MODEL_E2E !== "1" ||
      process.env.WA_ELECTRON_E2E !== "1",
    "실제 모델은 두 환경변수로 명시한 경우에만 호출합니다",
  );
  test.setTimeout(240000);
  const attempt = Number(process.env.WA_UI_MODEL_ATTEMPT ?? "1") as 1 | 2 | 3;
  if (![1, 2, 3].includes(attempt))
    throw Error("Explicit attempt must be1,2 or3; no automatic retry loop");
  const scopedTextDraft = process.env.WA_UI_MODEL_CASE === "scoped-text-draft";
  const prompt = scopedTextDraft
    ? "Rewrite only the existing title Heading text as a concise Korean title for the culture-centre class reservation. Choose the wording yourself. Keep every other text, ID, property, layout and connection unchanged. Return only the requested JSON Patch line, without prose."
    : prompts[attempt === 3 ? 2 : attempt];
  const cancelRequested = process.env.WA_UI_MODEL_CANCEL === "1",
    directory = join(
      TEST_RUN_DIR,
      scopedTextDraft
        ? "design-prototyping-model-scoped-text-draft"
        : `design-prototyping-model-${attempt}${cancelRequested ? "-cancel" : ""}`,
    ),
    profile = join(directory, "profile");
  await mkdir(directory, { recursive: true });
  if (scopedTextDraft) {
    if (cancelRequested || process.env.WA_UI_MODEL_ATTEMPT)
      throw Error(
        "Scoped model case is exactly one call; no cancel or attempt matrix",
      );
    await startOwnedCachedModel(directory);
  }
  const sourceBefore = await hashes(),
    identity = await modelIdentity();
  await writeFile(
    join(directory, "model-identity.json"),
    JSON.stringify(identity, null, 2),
  );
  const calls: RecordedCall[] = [],
    proxy = await recordingProxy(calls),
    vite = await createServer({
      root: join(repository, "apps/web"),
      configFile: join(repository, "apps/web/vite.config.ts"),
      server: {
        host: "127.0.0.1",
        port: 0,
        strictPort: false,
        watch: null,
        hmr: false,
      },
    });
  let electron: ElectronApplication | undefined,
    page: Page | undefined,
    canvasTitle = "",
    canvasId = "";
  let authoredDraftSource: UiScreen | undefined,
    canonicalSource: UiScreen | undefined;
  const logs: string[] = [],
    errors: string[] = [];
  const call = <T>(action: string, payload: unknown = {}): Promise<T> =>
    page!.evaluate(
      async ({ action, payload }) =>
        (
          window as unknown as {
            workanythingPersonal: {
              call(action: string, payload: unknown): Promise<unknown>;
            };
          }
        ).workanythingPersonal.call(action, payload),
      { action, payload },
    ) as Promise<T>;
  const owner = () =>
    call<{ revision: string; objects: CanvasObject[] }>("readDocument", {
      id: canvasId,
    });
  const panel = () => page!.locator(".pui-panel:visible");
  const command = async (label: string) => {
    await page!.getByRole("button", { name: "명령 검색", exact: true }).click();
    const dialog = page!.getByRole("dialog", {
      name: "명령 검색",
      exact: true,
    });
    await dialog.getByLabel("명령 검색어", { exact: true }).fill(label);
    await dialog.getByRole("option", { name: new RegExp(`^${label}`) }).click();
    await expect(dialog).not.toBeVisible();
  };
  const closeApp = async () => {
    await electron
      ?.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({
          response: 1,
          checkboxChecked: false,
        });
      })
      .catch(() => {});
    await electron?.close().catch(() => {});
    electron = undefined;
  };
  const hook = join(directory, "hide-own-window.cjs");
  await writeFile(
    hook,
    'const {BrowserWindow,app}=require("electron");BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)};app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n',
  );
  try {
    await vite.listen();
    const address = vite.httpServer!.address();
    if (!address || typeof address === "string")
      throw Error("Vite port unavailable");
    const origin = `http://127.0.0.1:${address.port}`;
    const start = async () => {
      const env = Object.fromEntries(
        Object.entries({
          ...process.env,
          WA_DESKTOP_DEV_URL: origin,
          WA_DESKTOP_DEV_PROFILE: profile,
          WA_DESKTOP_TEST_MODE: "1",
        }).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
      delete env.ELECTRON_RUN_AS_NODE;
      electron = await _electron.launch({
        args: ["-r", hook, join(repository, "apps/desktop")],
        cwd: repository,
        env,
      });
      electron
        .process()
        .stdout?.on("data", (bytes) => logs.push(bytes.toString()));
      electron
        .process()
        .stderr?.on("data", (bytes) => logs.push(bytes.toString()));
      page = await electron.firstWindow();
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 1000 });
      await expect(
        page.getByRole("heading", { name: "개인 작업", exact: true }),
      ).toBeVisible({ timeout: 30000 });
      if (canvasTitle)
        await page
          .locator(".personal-recent-grid")
          .getByRole("button", { name: canvasTitle, exact: true })
          .click();
      else
        await page
          .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
          .click();
      await expect(page.locator(".save-status:visible")).toContainText(
        "이 기기에 저장됨",
      );
      canvasTitle = (
        await page.locator(".canvas-title:visible").innerText()
      ).trim();
      canvasId = await call<string>("getPersonalLastCanvas");
    };
    await start();
    await page!
      .getByRole("button", { name: "시안 만들기", exact: true })
      .click();
    await command("시안 대안");
    const objectId = (await page!
        .getByTestId("object-ui-screen")
        .getAttribute("data-object-id"))!,
      ownerConfig = JSON.parse(
        await readFile(join(profile, "desktop.json"), "utf8"),
      ),
      authority = `http://127.0.0.1:${ownerConfig.localPort}`,
      modelProfile = {
        id: "local-culture-coder",
        label: "실제 로컬 Qwen Coder 0.5B",
        model: identity.lock.models[0].id,
        transport: "local-http",
        endpoint: `${proxy.origin}/v1/chat/completions`,
        timeoutSeconds: 120,
        maxTokens: scopedTextDraft ? 512 : 1536,
        source: {
          privateNote: profileCanary,
          privatePath: "/not-in-model-prompt/private-profile",
        },
      };
    await writeFile(
      join(profile, "agents.json"),
      JSON.stringify({
        adapters: {
          [JSON.stringify([authority, "agent", modelProfile.id])]: modelProfile,
        },
      }),
      { mode: 0o600 },
    );
    await panel()
      .getByRole("button", { name: "모델 목록 새로고침", exact: true })
      .click();
    await page!
      .getByLabel("UI 생성 모델", { exact: true })
      .selectOption(modelProfile.id);
    await panel()
      .locator("summary")
      .filter({ hasText: "디자인 규칙·참조 자료" })
      .click();
    await panel()
      .locator("summary")
      .filter({ hasText: "로컬 문서 가져오기" })
      .click();
    for (const [name, text] of [
      ["문화센터-규칙.md", ruleText],
      ["클래스-참조.md", referenceText],
      ["선택하지-않은-문서.md", unrelatedCanary],
    ]) {
      await page!
        .getByLabel("디자인 문서 파일 가져오기", { exact: true })
        .setInputFiles({
          name,
          mimeType: "text/markdown",
          buffer: Buffer.from(text, "utf8"),
        });
      // Textarea display follows the browser's LF newline convention. The
      // stored Markdown/request snapshot is checked against exact CRLF below.
      await expect(
        page!.getByLabel("가져올 문서 원문", { exact: true }),
      ).toHaveValue(text.replace(/\r\n/g, "\n"));
      await panel()
        .getByRole("button", { name: "문서 추가", exact: true })
        .click();
      await expect(
        page!.getByRole("checkbox", {
          name: `디자인 규칙 포함: ${name}`,
          exact: true,
        }),
      ).toBeVisible();
    }
    await page!
      .getByRole("checkbox", {
        name: "디자인 규칙 포함: 문화센터-규칙.md",
        exact: true,
      })
      .check();
    await page!
      .getByRole("checkbox", {
        name: "참조 문서 포함: 클래스-참조.md",
        exact: true,
      })
      .check();
    if (scopedTextDraft) {
      const captured = await owner(),
        original = captured.objects.find((object) => object.id === objectId)!;
      canonicalSource = readScreen(original)!;
      authoredDraftSource = structuredClone(canonicalSource);
      authoredDraftSource.ui.elements.description.props.text =
        "테스트 작성자가 미리 수동 작성한 개인 초안입니다. 모델 출력이 아닙니다.";
      authoredDraftSource.interactions.manual = {
        id: "manual",
        elementId: "button",
        event: "press",
        action: { type: "navigate", screenId: canonicalSource.screenId },
      };
      const auth = await call<{ user: { id: string } }>("personalAuth"),
        seedKey = `pui.personal.${encodeURIComponent(auth.user.id)}.${objectId}.${canvasId}`;
      const authoredRequest = buildUiGenerationRequest({
        requestId: "authored-manual-setup-request-not-model-output",
        createdAt: new Date().toISOString(),
        objects: captured.objects,
        target: { canvasId, objectId, scope: "screen" },
        revision: captured.revision,
        brief: {
          prompt:
            "Test author manually prepares a private draft; no model was called.",
        },
        connection: { source: "fixture", capability: "patch-stream" },
      });
      await page!.evaluate(
        async ({ key, base, manual, revision, request }) => {
          const modulePath = "/src/progressiveSession.ts",
            session = await import(modulePath);
          const runId = "authored-manual-setup-not-model-output";
          await session.saveUiDraft(key, {
            runId,
            baseRevision: revision,
            baseScreen: JSON.stringify(base),
            screen: base,
            status: "ready",
            source: "fixture",
            capability: "patch-stream",
            errors: [],
            events: [],
            request,
          });
          await session.saveEditedUiDraft(key, manual, runId);
        },
        {
          key: seedKey,
          base: canonicalSource,
          manual: authoredDraftSource,
          revision: captured.revision,
          request: authoredRequest,
        },
      );
      expect((await owner()).objects).toEqual(captured.objects);
      await page!
        .getByLabel("UI 생성 기준", { exact: true })
        .selectOption("draft");
      await page!
        .getByLabel("UI 생성 범위", { exact: true })
        .selectOption("text");
      const individual = panel()
        .locator("summary")
        .filter({ hasText: /^개별 요소 지정/ });
      await individual.click();
      await page!
        .getByRole("checkbox", {
          name: /^생성 대상 요소: Heading · .* · title$/,
        })
        .check();
      await page!.getByLabel("생성 시안 수", { exact: true }).selectOption("1");
    } else {
      await page!
        .getByLabel("UI 생성 범위", { exact: true })
        .selectOption("new-screen");
    }
    await page!.getByLabel("UI 생성 요청", { exact: true }).fill(prompt);
    await panel()
      .getByRole("button", { name: "전송 내용 검토", exact: true })
      .click();
    await expect(
      page!.getByRole("region", { name: "검토한 생성 요청", exact: true }),
    ).toBeVisible();
    await panel()
      .locator("summary")
      .filter({ hasText: "실제 전송 요청 원문" })
      .click();
    const reviewed = await page!
      .getByLabel("실제 전송 요청 원문", { exact: true })
      .inputValue();
    expect(reviewed).toContain(prompt);
    expect(reviewed).toContain("손으로 빚는 주말 도예");
    expect(reviewed).toContain("#236346");
    for (const canary of [
      profileCanary,
      unrelatedCanary,
      "/not-in-model-prompt",
      proxy.origin,
    ])
      expect(reviewed).not.toContain(canary);
    expect(calls).toHaveLength(0);
    await writeFile(join(directory, "reviewed-user-prompt.txt"), reviewed);
    await page!.screenshot({
      path: join(directory, "01-reviewed-request.png"),
    });
    const before = await owner(),
      auth = await call<{ user: { id: string } }>("personalAuth"),
      key = `pui.personal.${encodeURIComponent(auth.user.id)}.${objectId}.${canvasId}`;
    await writeFile(
      join(directory, "canonical-before.json"),
      JSON.stringify(before, null, 2),
    );
    await page!.evaluate(() => {
      const observations = window as unknown as {
        __actualModelChunks: unknown[];
        __actualModelFrames: unknown[];
      };
      observations.__actualModelChunks = [];
      observations.__actualModelFrames = [];
      (
        window as unknown as {
          workanythingPersonal: {
            onProgressiveChunk(callback: (chunk: unknown) => void): () => void;
          };
        }
      ).workanythingPersonal.onProgressiveChunk((chunk) =>
        observations.__actualModelChunks.push({
          ...(chunk as object),
          observedAt: Date.now(),
        }),
      );
      window.addEventListener("workanything:ui-rendered", (event) =>
        observations.__actualModelFrames.push({
          ...(event as CustomEvent).detail,
          observedAt: Date.now(),
        }),
      );
    });
    const clickedAt = Date.now();
    await panel()
      .getByRole("button", { name: "선택한 모델로 생성", exact: true })
      .click();
    await expect.poll(() => calls.length, { timeout: 20000 }).toBe(1);
    const outbound = JSON.parse(calls[0].body);
    expect(
      outbound.messages.find(
        (message: { role: string }) => message.role === "user",
      ).content,
    ).toBe(reviewed);
    expect(outbound.stream).toBe(true);
    expect(outbound).not.toHaveProperty("grammar");
    expect(outbound).not.toHaveProperty("response_format");
    for (const canary of [
      profileCanary,
      unrelatedCanary,
      "/not-in-model-prompt",
    ])
      expect(calls[0].body).not.toContain(canary);
    let cancelClickedAt: number | undefined,
      cancelUnavailableReason: string | undefined;
    if (cancelRequested) {
      await expect
        .poll(
          async () => {
            const draft = await call<UiDraft>("getPersonalTransfer", { key });
            return (
              draft && (draft.events.length > 0 || draft.status !== "streaming")
            );
          },
          { timeout: 120000 },
        )
        .toBe(true);
      const current = await call<UiDraft>("getPersonalTransfer", { key });
      if (current.status === "streaming") {
        cancelClickedAt = Date.now();
        await panel()
          .getByRole("button", { name: "중단·수동 인수", exact: true })
          .click();
      } else
        cancelUnavailableReason = `Model naturally reached${current.status} before an accepted patch could be canceled`;
    }
    await expect
      .poll(
        async () =>
          (await call<UiDraft>("getPersonalTransfer", { key }))?.status,
        { timeout: 140000 },
      )
      .not.toBe("streaming");
    const terminalObservedAt = Date.now(),
      draft = await call<UiDraft>("getPersonalTransfer", { key });
    expect(draft).toBeTruthy();
    expect(draft.source).toBe("model");
    expect(draft.rawOutput?.text.length).toBeGreaterThan(0);
    expect(draft.request?.brief.prompt).toBe(prompt);
    if (scopedTextDraft) {
      expect(draft.request?.base.screen).toEqual(canonicalSource);
      expect(draft.request?.source?.kind).toBe("draft");
      expect(draft.request?.source?.screen).toEqual(authoredDraftSource);
      expect(draft.request?.target).toMatchObject({
        scope: "text",
        elementIds: ["title"],
      });
      expect(draft.request?.resultCount).toBe(1);
      expect(outbound.max_tokens).toBe(512);
    }
    expect(
      Object.values(draft.request?.proposedDesignContext?.rules ?? {}).map(
        (rule) => rule.text,
      ),
    ).toEqual([ruleText]);
    expect(
      Object.values(draft.request?.references ?? {})
        .filter((reference) => reference.included)
        .map((reference) => reference.text),
    ).toEqual([referenceText]);
    expect((await owner()).objects).toEqual(before.objects);
    const received = await page!.evaluate(() => ({
      chunks: (window as unknown as { __actualModelChunks: unknown[] })
        .__actualModelChunks,
      frames: (window as unknown as { __actualModelFrames: unknown[] })
        .__actualModelFrames,
    }));
    const chunks = received.chunks as {
      runId: string;
      seq: number;
      text: string;
      receivedAt: number;
      observedAt: number;
    }[];
    expect(chunks.some((chunk) => chunk.text.length > 0)).toBe(true);
    expect([...new Set(chunks.map((chunk) => chunk.runId))]).toEqual([
      draft.runId,
    ]);
    expect(chunks.map((chunk) => chunk.seq)).toEqual(
      chunks.map((_, index) => index + 1),
    );
    const wireText = chunks.map((chunk) => chunk.text).join("");
    expect(wireText.startsWith(draft.rawOutput?.text ?? "")).toBe(true);
    if (draft.status === "ready") expect(draft.rawOutput?.text).toBe(wireText);
    await writeFile(
      join(directory, "actual-bridge-chunks.json"),
      JSON.stringify(chunks, null, 2),
    );
    await writeFile(
      join(directory, "actual-frame-events.json"),
      JSON.stringify(received.frames, null, 2),
    );
    await writeFile(join(directory, "actual-model-output.txt"), wireText);
    await writeFile(
      join(directory, "last-safe-ui-draft.json"),
      JSON.stringify(draft, null, 2),
    );
    await page!.screenshot({
      path: join(directory, "02-actual-model-terminal.png"),
    });
    const schemaErrors = validateScreen(draft.screen);
    const scopedProposal = scopedTextDraft
      ? createUiScopedChange(authoredDraftSource!, draft.screen, {
          requestId: draft.request!.requestId,
          objectId,
          scope: "text",
          elementIds: ["title"],
        })
      : undefined;
    const valid =
      draft.status === "ready" &&
      !schemaErrors.length &&
      (!scopedProposal ||
        (!scopedProposal.violations.length &&
          scopedProposal.change.changes.length > 0));
    let appliedCopyId: string | undefined,
      reopened = false;
    if (valid && !cancelRequested) {
      await panel()
        .getByRole("button", { name: "검토한 초안 적용", exact: true })
        .click();
      if (scopedTextDraft) {
        await expect
          .poll(
            async () =>
              readScreen(
                (await owner()).objects.find(
                  (object) => object.id === objectId,
                )!,
              )!.ui.elements.title.props.text,
          )
          .toBe(draft.screen.ui.elements.title.props.text);
      } else {
        await expect
          .poll(
            async () =>
              (await owner()).objects.filter(
                (object) => object.kind === "ui-screen",
              ).length,
          )
          .toBe(2);
      }
      const applied = await owner();
      if (scopedTextDraft) {
        const actual = readScreen(
          applied.objects.find((object) => object.id === objectId)!,
        )!;
        expect(actual.ui.elements.description.props.text).toBe(
          authoredDraftSource!.ui.elements.description.props.text,
        );
        expect(actual.interactions).toEqual(authoredDraftSource!.interactions);
        expect(
          applied.objects.filter((object) => object.kind === "ui-screen"),
        ).toHaveLength(1);
      } else {
        expect(
          applied.objects.find((object) => object.id === objectId),
        ).toEqual(before.objects.find((object) => object.id === objectId));
        appliedCopyId = applied.objects.find(
          (object) => object.kind === "ui-screen" && object.id !== objectId,
        )!.id;
      }
      await page!.screenshot({
        path: join(directory, "03-explicit-copy-applied.png"),
      });
      await closeApp();
      await start();
      expect((await owner()).objects).toEqual(applied.objects);
      reopened = true;
      await page!
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      await page!.screenshot({
        path: join(directory, "04-reopened-canonical-copy.png"),
      });
    }
    expect(calls).toHaveLength(1);
    const firstText = chunks.find((chunk) => chunk.text.length),
      frameEvents = received.frames as {
        observedAt: number;
        elements?: number;
        elementCount?: number;
      }[],
      firstFrame = frameEvents.find(
        (frame) => (frame.elementCount ?? frame.elements ?? 0) > 0,
      ),
      sourceAfter = await hashes();
    expect(sourceAfter).toEqual(sourceBefore);
    expect(errors).toEqual([]);
    const result = {
      transportAssertionsPassed: true,
      actualModel: true,
      fixture: false,
      setup:
        "Isolated0600 personal profile provisioned for this test; real UI Markdown import/selection/review/start. Native profile file picker not tested; no model response or renderer is mocked.",
      hardcodedModelOutput: false,
      grammarConstraint: false,
      attempt,
      case: scopedTextDraft ? "scoped-text-draft" : "full-new-screen",
      authoredDraftIsSetupOnly: scopedTextDraft,
      scopedProposal,
      canonicalSource,
      authoredDraftSource,
      outputEnvelopePolicy:
        "Current parser accepts one optional outer json/jsonl fence; actual body remains strict catalog JSONL. No rewrite/protocol fallback; original attempt1/2 failure artifacts remain unchanged.",
      cancelRequested,
      cancelClickedAt,
      cancelUnavailableReason,
      draftStatus: draft.status,
      schemaErrors,
      schemaAcceptedOutput: valid,
      designQualityApproved: false,
      qualityScope:
        "A single explicitly prompted0.5B localmodel attempt; schema validity is not design/usability approval or general model compatibility",
      canonicalUnchangedUntilExplicitApply: true,
      appliedCopyId,
      reopened,
      calls: calls.length,
      timing: {
        clickedAt,
        proxyReceivedAt: calls[0].startedAt,
        firstUpstreamBytesAt: calls[0].chunks[0]?.at,
        firstBridgeTextAt: firstText?.observedAt,
        firstValidFrameAt: firstFrame?.observedAt,
        firstRendererAcknowledgementAt: frameEvents[0]?.observedAt,
        terminalObservedAt,
        cancelConfirmedAt:
          cancelClickedAt && draft.status === "canceled"
            ? terminalObservedAt
            : undefined,
        includesRecordingProxyOverhead: true,
      },
      profile: {
        id: modelProfile.id,
        label: modelProfile.label,
        model: modelProfile.model,
        capability: draft.capability,
        profileVersion: draft.request?.connection.profileVersion,
      },
      selectedRule: ruleText,
      selectedReference: referenceText,
      reviewedPromptBytes: Buffer.byteLength(reviewed),
      draftRequest: draft.request,
      sourceBefore,
      sourceAfter,
      sourceUnchangedDuringRun: true,
      versions: await electron!.evaluate(() => process.versions),
      pageErrors: errors,
    };
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(result, null, 2),
    );
  } catch (error) {
    if (page && !page.isClosed()) {
      await page
        .screenshot({ path: join(directory, "failure.png") })
        .catch(() => {});
      await writeFile(
        join(directory, "failure.html"),
        await page.content(),
      ).catch(() => {});
    }
    throw error;
  } finally {
    await closeApp();
    await vite.close();
    await proxy.close();
    for (let index = 0; index < calls.length; index++) {
      const { wire, ...metadata } = calls[index];
      await writeFile(
        join(directory, `http-call-${index + 1}.json`),
        JSON.stringify(metadata, null, 2),
      );
      await writeFile(
        join(directory, `http-call-${index + 1}.sse.bin`),
        Buffer.concat(wire),
      );
    }
    await writeFile(join(directory, "electron.log"), logs.join(""));
  }
});
