import {
  test,
  expect,
  type Browser,
  type APIRequestContext,
  type Page,
  _electron,
  type ElectronApplication,
} from "@playwright/test";
import { createServer as tcpServer } from "node:net";
import {
  spawn,
  execFileSync,
  execFile,
  type ChildProcess,
} from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { TEST_RUN_DIR, artifactPath } from "./artifacts";
import { createUiDesign, readUiDesign } from "../src/uiDesign";
import type { Auth } from "../src/api";
import { indieArcade } from "./fixtures/indieArcade";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
import { createHtmlObject } from "../src/htmlPreview";

const root = resolve(import.meta.dirname, "../../..");
const evidenceFiles = [
  "target/debug/wa",
  "target/debug/wa-server",
  "package-lock.json",
  "apps/web/src/uiDesign.ts",
  "apps/web/src/uiDesignRuntime.ts",
  "apps/web/src/uiDesignSession.ts",
  "apps/web/src/UiDesignFrame.tsx",
  "apps/web/src/UiDesignObject.tsx",
  "apps/web/src/UiDesignViewer.tsx",
  "apps/web/src/UiDesignSourceEditor.tsx",
  "apps/web/src/browserDesignBridge.ts",
  "apps/web/src/BrowserDesignLink.tsx",
  "crates/wa-server/src/browser_design.rs",
  "crates/wa-cli/src/config.rs",
  "apps/web/src/uiDesignCompiler.ts",
  "apps/web/src/uiDesignSnapshot.ts",
  "apps/web/src/ui-design.css",
  "apps/web/src/content.tsx",
  "apps/web/src/document.ts",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/PresentationView.tsx",
  "apps/web/src/HtmlObject.tsx",
  "apps/web/src/htmlPreview.ts",
  "apps/web/src/htmlAutoPreview.ts",
  "apps/web/src/html-object.css",
  "apps/web/src/importExport.ts",
  "crates/wa-core/src/ui_design.rs",
  "crates/wa-cli/src/design.rs",
  "crates/wa-server/src/ui_selection.rs",
  "apps/web/tests/ui-design-surface.e2e.ts",
  "apps/web/tests/fixtures/indieArcade.ts",
];
const hashes = async () =>
  Object.fromEntries(
    await Promise.all(
      evidenceFiles.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(join(root, file)))
          .digest("hex"),
      ]),
    ),
  );
let beforeHashes: Record<string, string>;
let service: ChildProcess,
  vite: ViteDevServer,
  apiOrigin = "",
  origin = "",
  directory = "";
async function port() {
  const server = tcpServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const value = (server.address() as { port: number }).port;
  await new Promise<void>((done) => server.close(() => done()));
  return value;
}
async function personalOverview(page: Page) {
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await page.locator(".local-project-home .project-file-open").first().click();
  await expect(page.locator(".personal-home")).toBeVisible();
}
async function createPersonalCanvasFromHome(page: Page) {
  await personalOverview(page);
  await page
    .locator(".personal-home-section-heading")
    .getByRole("button", { name: "새 캔버스", exact: true })
    .click();
}
test.beforeAll(async () => {
  beforeHashes = await hashes();
  directory = join(TEST_RUN_DIR, `ui-design-${process.pid}`);
  await mkdir(directory, { recursive: true });
  const apiPort = await port();
  apiOrigin = `http://127.0.0.1:${apiPort}`;
  service = spawn(
    join(root, "target/debug/wa-server"),
    [
      "--bind",
      `127.0.0.1:${apiPort}`,
      "--data-dir",
      join(directory, "data"),
      "--web-dir",
      join(root, "apps/web/dist"),
    ],
    { cwd: root, stdio: "ignore" },
  );
  await expect
    .poll(
      () =>
        fetch(`${apiOrigin}/api/health`)
          .then((value) => value.status)
          .catch(() => 0),
      { timeout: 20000 },
    )
    .toBe(200);
  if (process.env.WA_UDS_PRODUCTION === "1") {
    origin = apiOrigin;
    return;
  }
  vite = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: await port(),
      strictPort: true,
      hmr: false,
      watch: null,
      proxy: { "/api": { target: apiOrigin, ws: true } },
    },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
});
test.afterAll(async ({ browser }) => {
  const afterHashes = await hashes();
  await writeFile(
    artifactPath("ui-design-source-evidence.json"),
    JSON.stringify(
      {
        before: beforeHashes,
        after: afterHashes,
        unchanged: JSON.stringify(beforeHashes) === JSON.stringify(afterHashes),
        gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
        }).trim(),
        browser: browser.version(),
        mode:
          process.env.WA_UDS_PRODUCTION === "1"
            ? "production"
            : "Vite development",
        apiOrigin,
        origin,
        dataDirectory: directory,
        syntheticTestReplay: true,
        externalModelCalledDuringTest: false,
        recordedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  await vite?.close();
  service?.kill("SIGTERM");
  expect(afterHashes).toEqual(beforeHashes);
});
async function fixture(request: APIRequestContext) {
  const auth = (await (
    await request.post(`${apiOrigin}/api/register`, {
      data: {
        name: "시안 작성자",
        email: `uds-${randomUUID()}@test.invalid`,
        password: "ui-design-password-123",
      },
    })
  ).json()) as Auth;
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post(`${apiOrigin}/api/projects`, {
      headers,
      data: { title: "자유 시안 인수" },
    })
  ).json();
  const object = createUiDesign();
  object.title = "인디 아케이드 홈";
  object.x = 30;
  object.y = 120;
  const design = readUiDesign(object)!;
  design.elements!.page.className = "bg-[#f7f1e5] p-8 md:p-16 text-[#25241f]";
  design.elements!.title = {
    tag: "h1",
    text: "작은 게임, 오래 남는 세계.",
    className: "text-[32px] md:text-[64px] leading-tight font-bold",
  };
  design.elements!.intro.text = "인디 아케이드 · 가상의 게임으로 구성한 시안";
  design.elements!.page.children!.push("long", "save", "status", "footer");
  design.elements!.long = {
    tag: "section",
    className: "min-h-[1800px] mt-16",
    text: "오래 머무는 게임 이야기",
  };
  design.elements!.save = {
    tag: "button",
    text: "목록에 저장",
    className: "px-6 py-4 bg-[#254a40] text-white",
    on: { click: [{ type: "set", key: "saved", value: "저장했어요" }] },
  };
  design.elements!.status = {
    tag: "p",
    text: "아직 저장하지 않음",
    bind: { text: "saved" },
  };
  design.elements!.footer = {
    tag: "footer",
    text: "다음 세계에서 만나요.",
    className: "mt-20 border-t py-10",
  };
  const response = await request.post(
    `${apiOrigin}/api/projects/${project.id}/canvases`,
    { headers, data: { title: "시안 선택과 수정", initialObjects: [object] } },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const { canvas } = await response.json();
  return { auth, canvas, object, headers, project };
}
async function open(
  browser: Browser,
  auth: Auth,
  canvas: string,
  deviceScaleFactor = 1,
) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1100 },
    deviceScaleFactor,
  });
  const page = await context.newPage();
  await page.addInitScript(
    (auth) => {
      if (window === window.top)
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth));
    },
    { ...auth, scope: "team", serverUrl: origin },
  );
  await page.goto(`${origin}/#canvas=${canvas}`);
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
  return { page, context };
}
function cli(auth: Auth, args: string[]) {
  return JSON.parse(
    execFileSync(
      join(root, "target/debug/wa"),
      ["--server", apiOrigin, ...args],
      {
        cwd: root,
        env: { ...process.env, WA_TOKEN: auth.token },
        encoding: "utf8",
      },
    ),
  );
}
test("전체 길이·반응형·실제 요소 선택 CLI 수정·undo·통합 발표 테스트", async ({
  browser,
  request,
}) => {
  test.setTimeout(150000);
  const f = await fixture(request),
    { page, context } = await open(browser, f.auth, f.canvas.id);
  page.on("pageerror", (error) =>
    console.error("UI frame error:", error.message),
  );
  try {
    const object = page.getByTestId("object-ui-design"),
      frame = object.frameLocator("iframe");
    await expect(frame.getByRole("heading")).toHaveCSS("font-size", "64px");
    await expect
      .poll(async () =>
        Number.parseFloat(
          await object.evaluate((node) => getComputedStyle(node).height),
        ),
      )
      .toBeGreaterThan(2100);
    await frame.getByRole("heading").click();
    await expect(object).toHaveClass(/selected/);
    await object
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await frame.getByRole("heading").click();
    await expect(
      object.page().getByLabel("시안 요소", { exact: true }),
    ).toHaveValue("title");
    await expect(
      object.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    const selected = cli(f.auth, ["design", "selection"]);
    const selection = selected.data ?? selected.result ?? selected;
    expect(selection.elementId).toBe("title");
    expect(selection.element.text).toBe("작은 게임, 오래 남는 세계.");
    const customWidth = page.getByLabel("시안 폭", { exact: true });
    await customWidth.focus();
    await customWidth.press("ControlOrMeta+A");
    await customWidth.pressSequentially("640");
    await customWidth.press("Tab");
    await expect(customWidth).toHaveValue("640");
    await object.page().getByLabel("시안 기기 보기").selectOption("390");
    await expect(frame.getByRole("heading")).toHaveCSS("font-size", "32px");
    const input = join(directory, "feedback.json");
    await writeFile(
      input,
      JSON.stringify({
        selection,
        changes: { text: "오늘의 작은 모험을 찾아보세요." },
      }),
    );
    cli(f.auth, ["design", "apply", "--input", input]);
    await expect(frame.getByRole("heading")).toHaveText(
      "오늘의 작은 모험을 찾아보세요.",
    );
    await object.page().getByLabel("시안 기기 보기").selectOption("1440");
    await expect(frame.getByRole("heading")).toHaveText(
      "오늘의 작은 모험을 찾아보세요.",
    );
    await expect(frame.getByRole("heading")).toHaveCSS("font-size", "64px");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(frame.getByRole("heading")).toHaveText(
      "작은 게임, 오래 남는 세계.",
    );
    await page.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(frame.getByRole("heading")).toHaveText(
      "오늘의 작은 모험을 찾아보세요.",
    );
    const doc = await (
      await request.get(`${apiOrigin}/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(doc.objects[0].height).toBe(400);
    expect(JSON.stringify(doc.objects)).not.toContain("windowId");
    await page.screenshot({
      path: artifactPath("ui-design-desktop-selection.png"),
    });
    await object
      .page()
      .getByRole("button", { name: "발표 / 테스트", exact: true })
      .click();
    await page
      .getByRole("button", { name: "시안 테스트", exact: true })
      .click();
    const player = page.locator(".ui-design-viewer").frameLocator("iframe");
    await expect(player.locator("body")).toHaveAttribute("data-mode", "test");
    await player.getByRole("button", { name: "목록에 저장" }).click();
    await expect(player.getByText("저장했어요", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "발표", exact: true }).click();
    await expect(page.locator(".ui-design-viewer")).toBeVisible();
    await page.getByRole("button", { name: "발표 종료", exact: true }).click();
    await expect(
      object.page().getByLabel("시안 요소", { exact: true }),
    ).toHaveValue("title");
    await page.reload();
    await expect(frame.getByRole("heading")).toHaveText(
      "오늘의 작은 모험을 찾아보세요.",
    );
    await frame.getByRole("heading").click();
    await page.getByRole("button", { name: "요소 선택", exact: true }).click();
    await frame.getByRole("heading").click();
    await expect(
      page.getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    const reopened = cli(f.auth, ["design", "selection"]);
    expect((reopened.result ?? reopened.data ?? reopened).objectId).toBe(
      f.object.id,
    );
  } finally {
    await context.close();
  }
});

test("두 사용자: 필드별 오프라인 수렴·개인 undo·보기와 선택 격리·권한 회수·재시작", async ({
  browser,
  request,
}) => {
  test.setTimeout(150000);
  const f = await fixture(request);
  const peer = (await (
    await request.post(`${apiOrigin}/api/register`, {
      data: {
        name: "시안 동료",
        email: `uds-peer-${randomUUID()}@test.invalid`,
        password: "ui-design-password-123",
      },
    })
  ).json()) as Auth;
  const member = await request.post(
    `${apiOrigin}/api/projects/${f.project.id}/members`,
    { headers: f.headers, data: { email: peer.user.email, role: "editor" } },
  );
  expect(member.ok(), await member.text()).toBe(true);
  const alice = await open(browser, f.auth, f.canvas.id),
    bob = await open(browser, peer, f.canvas.id);
  const a = alice.page.getByTestId("object-ui-design"),
    b = bob.page.getByTestId("object-ui-design");
  const af = a.frameLocator("iframe"),
    bf = b.frameLocator("iframe");
  try {
    await af.getByRole("heading").click();
    await bf.getByRole("heading").click();
    await a.page().getByLabel("시안 기기 보기").selectOption("390");
    await b.page().getByLabel("시안 기기 보기").selectOption("768");
    await expect(a.page().getByLabel("시안 기기 보기")).toHaveValue("390");
    await expect(b.page().getByLabel("시안 기기 보기")).toHaveValue("768");
    await a
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await af.getByRole("heading").click();
    await expect(
      a.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    const peerSelections = await (
      await request.get(`${apiOrigin}/api/ui-design/selection`, {
        headers: { Authorization: `Bearer ${peer.token}` },
      })
    ).json();
    expect(peerSelections.selections).toHaveLength(0);
    await a.page().getByRole("button", { name: "원문 / 연결" }).click();
    await b.page().getByRole("button", { name: "원문 / 연결" }).click();
    const ae = alice.page.getByLabel("UI 시안 원문 JSON"),
      be = bob.page.getByLabel("UI 시안 원문 JSON");
    const av = JSON.parse(await ae.inputValue()),
      bv = JSON.parse(await be.inputValue());
    av.elements.title.text = "함께 만드는 인디 아케이드";
    bv.elements.intro.text = "동료가 쓴 탐험 안내";
    await ae.fill(JSON.stringify(av, null, 2));
    await be.fill(JSON.stringify(bv, null, 2));
    await alice.context.setOffline(true);
    await bob.context.setOffline(true);
    await Promise.all([
      alice.page
        .getByRole("button", { name: "원문 저장", exact: true })
        .click(),
      bob.page.getByRole("button", { name: "원문 저장", exact: true }).click(),
    ]);
    await expect(af.getByRole("heading")).toHaveText(
      "함께 만드는 인디 아케이드",
    );
    await expect(
      bf.getByText("동료가 쓴 탐험 안내", { exact: true }),
    ).toBeVisible();
    await alice.context.setOffline(false);
    await bob.context.setOffline(false);
    await expect(bf.getByRole("heading")).toHaveText(
      "함께 만드는 인디 아케이드",
    );
    await expect(
      af.getByText("동료가 쓴 탐험 안내", { exact: true }),
    ).toBeVisible();
    await alice.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(bf.getByRole("heading")).toHaveText(
      "작은 게임, 오래 남는 세계.",
    );
    await expect(
      bf.getByText("동료가 쓴 탐험 안내", { exact: true }),
    ).toBeVisible();
    await bob.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(
      af.getByText("인디 아케이드 · 가상의 게임으로 구성한 시안", {
        exact: true,
      }),
    ).toBeVisible();
    await alice.page
      .getByRole("button", { name: "다시 실행", exact: true })
      .click();
    await expect(bf.getByRole("heading")).toHaveText(
      "함께 만드는 인디 아케이드",
    );
    const revoke = await request.post(
      `${apiOrigin}/api/projects/${f.project.id}/members`,
      { headers: f.headers, data: { email: peer.user.email, role: "viewer" } },
    );
    expect(revoke.ok()).toBe(true);
    await b.page().getByRole("button", { name: "원문 / 연결" }).click();
    await expect(
      bob.page.getByRole("button", { name: "원문 저장", exact: true }),
    ).toBeDisabled();
    await bob.page.getByRole("button", { name: "시안 원문 닫기" }).click();
    await expect(alice.page.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    const exited = new Promise<void>((done) =>
      service.once("exit", () => done()),
    );
    service.kill("SIGTERM");
    await exited;
    service = spawn(
      join(root, "target/debug/wa-server"),
      [
        "--bind",
        new URL(apiOrigin).host,
        "--data-dir",
        join(directory, "data"),
        "--web-dir",
        join(root, "apps/web/dist"),
      ],
      { cwd: root, stdio: "ignore" },
    );
    await expect
      .poll(
        () =>
          fetch(`${apiOrigin}/api/health`)
            .then((response) => response.status)
            .catch(() => 0),
        { timeout: 20000 },
      )
      .toBe(200);
    await alice.page.reload();
    await expect(af.getByRole("heading")).toHaveText(
      "함께 만드는 인디 아케이드",
    );
    const restored = await (
      await request.get(`${apiOrigin}/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(restored.objects[0].data.uiDesign.elements.title.text).toBe(
      "함께 만드는 인디 아케이드",
    );
    await writeFile(
      artifactPath("ui-design-collaboration.json"),
      JSON.stringify(
        {
          twoIndependentBrowserContexts: true,
          distinctUsers: true,
          offlineBothBeforeConcurrentEdits: true,
          fields: ["title.text", "intro.text"],
          userUndoPreservedPeer: true,
          privateViewport: [390, 768],
          permission: "editor to viewer",
          serverRestart: true,
          server: apiOrigin,
          browser: browser.version(),
          dataDirectory: directory,
          mobilePhysicalDevice: false,
          source: "Vite development App and actual Rust server/CLI",
          recordedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  } finally {
    await alice.context.close();
    await bob.context.close();
  }
});

test("인디 아케이드 실제 CLI 생성·혼합 발표·검색/목록/메뉴/모달/폼·portable 새 저장소 복원", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  const f = await fixture(request);
  const sample = indieArcade();
  const oldHtml = {
    ...f.object,
    id: "preserved-html",
    kind: "html",
    title: "보존한 HTML",
    x: -900,
    y: 0,
    width: 600,
    height: 400,
    z: -3,
    text: "<!doctype html><p>기존 실행 원문 보존</p>",
    data: {},
  };
  const regular = [
    {
      ...f.object,
      id: "brief",
      kind: "markdown",
      title: "인디 아케이드 기획",
      x: 0,
      y: -700,
      width: 600,
      height: 400,
      z: -2,
      text: "# 인디 아케이드\n\n취향으로 게임을 찾고, 내 목록에 모읍니다. 게임과 개발자는 가상의 예시입니다.",
      data: {},
    },
    {
      ...f.object,
      id: "flow",
      kind: "mermaid",
      title: "탐색 흐름",
      x: 700,
      y: -700,
      width: 600,
      height: 400,
      z: -1,
      text: "flowchart LR\n홈-->탐색-->상세-->목록\n홈-->인터뷰",
      data: {},
    },
    oldHtml,
  ];
  const response = await request.post(
    `${apiOrigin}/api/projects/${f.project.id}/canvases`,
    {
      headers: f.headers,
      data: { title: "인디 아케이드 전체 인수", initialObjects: regular },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const { canvas } = await response.json();
  const generatedFile = artifactPath("indie-arcade-generated.json");
  await writeFile(generatedFile, JSON.stringify(sample, null, 2));
  const created = cli(f.auth, [
    "design",
    "create",
    "--canvas",
    canvas.id,
    "--input",
    generatedFile,
  ]);
  expect((created.result ?? created.data ?? created).objectIds).toHaveLength(
    10,
  );
  const { page, context } = await open(browser, f.auth, canvas.id);
  let bundlePath = "";
  try {
    await page
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    const panel = page.getByRole("complementary", { name: "발표 설정" });
    await panel.getByRole("button", { name: "전체 선택", exact: true }).click();
    await panel
      .getByRole("button", { name: "12개 선택 발표", exact: true })
      .click();
    const stage = page.getByRole("region", { name: "프레임 발표" });
    await expect(stage.locator("header strong")).toHaveText(
      "인디 아케이드 기획",
    );
    await page
      .getByRole("button", { name: "다음 슬라이드", exact: true })
      .click();
    await expect(stage.locator("header strong")).toHaveText("탐색 흐름");
    await page
      .getByRole("button", { name: "다음 슬라이드", exact: true })
      .click();
    await expect(stage.locator("header strong")).toHaveText(
      "인디 아케이드 · 홈 전체",
    );
    await expect(
      stage
        .frameLocator("iframe")
        .getByRole("heading", { name: "오늘은 어떤 세계에 머물까요?" }),
    ).toBeVisible();
    await page.screenshot({
      path: artifactPath("indie-arcade-home-desktop.png"),
    });
    const scrollingPage = stage.getByLabel("시안 전체 페이지 발표", {
      exact: true,
    });
    await scrollingPage.focus();
    await scrollingPage.press("End");
    await expect(stage.locator("header strong")).toHaveText(
      "인디 아케이드 · 홈 전체",
    );
    await expect
      .poll(() => scrollingPage.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(300);
    await page.screenshot({
      path: artifactPath("indie-arcade-home-footer.png"),
    });
    await scrollingPage.press("Home");
    await expect
      .poll(() => scrollingPage.evaluate((node) => node.scrollTop))
      .toBe(0);
    await page.getByLabel("뷰어 기기 보기").selectOption("390");
    await expect(stage.frameLocator("iframe").locator("body")).toHaveJSProperty(
      "clientWidth",
      390,
    );
    await scrollingPage.evaluate((node) => node.scrollTo(0, 0));
    await expect
      .poll(() => scrollingPage.evaluate((node) => node.scrollTop))
      .toBe(0);
    await page.screenshot({
      path: artifactPath("indie-arcade-home-mobile.png"),
    });
    await page.getByLabel("뷰어 기기 보기").selectOption("1440");
    await page
      .getByRole("button", { name: "시안 테스트", exact: true })
      .click();
    const player = stage.frameLocator("iframe");
    await player
      .getByRole("button", { name: "내 기분에 맞는 게임 찾기 →", exact: true })
      .click();
    await player
      .getByRole("searchbox", { name: "게임 검색", exact: true })
      .fill("없는게임");
    await expect(
      player.getByRole("heading", {
        name: "아직 찾지 못한 세계예요.",
        exact: true,
      }),
    ).toBeVisible();
    await player
      .getByRole("button", { name: "전체 게임 보기", exact: true })
      .click();
    await player.getByRole("button", { name: "잔잔한", exact: true }).click();
    await expect(
      player.getByRole("heading", { name: "파도가 놓고 간 편지", exact: true }),
    ).toBeVisible();
    await expect(
      player.getByRole("heading", { name: "막차는 별을 지나", exact: true }),
    ).toBeHidden();
    await player
      .getByRole("button", { name: "살펴보기 →", exact: true })
      .first()
      .click();
    await player
      .getByRole("button", { name: "내 플레이 목록에 저장", exact: true })
      .click();
    await expect(
      player.getByText("목록에 저장했어요.", { exact: true }),
    ).toBeVisible();
    await player
      .getByRole("button", { name: "무료 데모 안내", exact: true })
      .click();
    await expect(
      player.getByRole("dialog", { name: "무료 데모 안내" }),
    ).toBeVisible();
    await player
      .getByRole("button", { name: "안내 닫기", exact: true })
      .click();
    await player
      .getByRole("button", { name: "내 목록으로 →", exact: true })
      .click();
    await player
      .getByRole("button", { name: "목록에서 빼기", exact: true })
      .click();
    await expect(
      player.getByRole("heading", {
        name: "아직 첫 게임을 고르지 않았어요.",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "테스트 초기화", exact: true })
      .click();
    await page.getByLabel("뷰어 기기 보기").selectOption("390");
    await player.getByRole("button", { name: "메뉴", exact: true }).click();
    await expect(
      player.getByRole("button", { name: "만드는 사람들", exact: true }),
    ).toBeVisible();
    await player
      .getByRole("button", { name: "만드는 사람들", exact: true })
      .click();
    await expect(
      player.getByRole("heading", {
        name: "서두르지 않는 세계를 만드는 두 사람",
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "테스트 초기화", exact: true })
      .click();
    await player
      .getByRole("button", {
        name: "출시 예정 · 무료 데모 보기 →",
        exact: true,
      })
      .click();
    await player
      .getByRole("button", { name: "출시 소식 신청 체험", exact: true })
      .click();
    await expect(
      player.getByText("필수 입력을 확인하세요.", { exact: true }),
    ).toBeVisible();
    await player
      .getByRole("textbox", { name: "출시 알림 이메일", exact: true })
      .fill("visitor@example.test");
    await player
      .getByRole("button", { name: "출시 소식 신청 체험", exact: true })
      .click();
    await expect(
      player.getByText(
        "모의 신청을 마쳤어요. 실제 이메일은 전송하지 않았습니다.",
        { exact: true },
      ),
    ).toBeVisible();
    await page.screenshot({
      path: artifactPath("indie-arcade-mobile-test.png"),
    });
    await page.getByRole("button", { name: "발표", exact: true }).click();
    await expect(stage.locator("header strong")).toHaveText(
      "인디 아케이드 · 홈 전체",
    );
    await page.getByRole("button", { name: "발표 종료", exact: true }).click();
    await page
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: "인디 아케이드 · 홈 전체 프레임으로 이동",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "발표 설정 닫기", exact: true })
      .click();
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    await page.screenshot({
      path: artifactPath("indie-arcade-source-connections.png"),
    });
    await page
      .getByRole("button", { name: "시안 원문 닫기", exact: true })
      .click();
    await page.getByRole("button", { name: "독립 복제", exact: true }).click();
    let copied:
      | {
          id: string;
          data: {
            uiDesign: {
              elements: { brand: { on: { click: { target: string }[] } } };
            };
          };
        }
      | undefined;
    await expect
      .poll(async () => {
        const doc = await (
          await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
            headers: f.headers,
          })
        ).json();
        copied = doc.objects.find(
          (item: { title: string }) =>
            item.title === "인디 아케이드 · 홈 전체 사본",
        );
        return Boolean(copied);
      })
      .toBe(true);
    expect(copied!.data.uiDesign.elements.brand.on.click[0].target).toBe(
      copied!.id,
    );
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () => {
        const doc = await (
          await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
            headers: f.headers,
          })
        ).json();
        return doc.objects.filter(
          (item: { kind: string }) => item.kind === "ui-design",
        ).length;
      })
      .toBe(10);
    const beforeDelete = await (
        await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
          headers: f.headers,
        })
      ).json(),
      deletion = artifactPath("indie-delete-target.json");
    await writeFile(
      deletion,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: beforeDelete.revision,
        operations: [{ type: "delete", id: "indie-browse" }],
      }),
    );
    cli(f.auth, ["apply", "--canvas", canvas.id, "--input", deletion]);
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "시안 원문과 연결" }),
    ).toContainText("연결 대상 없음");
    await page
      .getByRole("button", { name: "시안 원문 닫기", exact: true })
      .click();
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "시안 원문과 연결" }),
    ).not.toContainText("연결 대상 없음");
    await page
      .getByRole("button", { name: "시안 원문 닫기", exact: true })
      .click();
    const persisted = await (
      await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(
      persisted.objects.find(
        (object: { id: string }) => object.id === oldHtml.id,
      ),
    ).toMatchObject(oldHtml);
    expect(JSON.stringify(persisted.objects)).not.toContain(
      "visitor@example.test",
    );
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await page.getByLabel("대상", { exact: true }).selectOption("all");
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    bundlePath = artifactPath("indie-arcade.bundle.zip");
    await (await download).saveAs(bundlePath);
  } finally {
    await context.close();
  }
  const fresh = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    restoredPage = await fresh.newPage();
  try {
    await restoredPage.goto(origin);
    await createPersonalCanvasFromHome(restoredPage);
    await restoredPage
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await restoredPage
      .getByRole("dialog")
      .getByRole("button", { name: "가져오기", exact: true })
      .click();
    await restoredPage
      .getByLabel("문서·이미지·HTML·SVG·Figma JSON")
      .setInputFiles(bundlePath);
    await restoredPage
      .getByRole("button", { name: "파일 분석", exact: true })
      .click();
    await restoredPage
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await restoredPage
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect(restoredPage.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const restoredTitle = await restoredPage
      .locator(".canvas-title:visible")
      .innerText();
    await restoredPage.reload();
    await personalOverview(restoredPage);
    await restoredPage
      .locator(".personal-recent-grid")
      .getByRole("button", { name: restoredTitle.trim(), exact: true })
      .click();
    await restoredPage
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    await expect(
      restoredPage.getByLabel("탐색 · 빈 결과 발표 선택", { exact: true }),
    ).toBeVisible();
    await expect(
      restoredPage.getByLabel("게임 상세 · 데모 안내 열림 발표 선택", {
        exact: true,
      }),
    ).toBeVisible();
    const setup = restoredPage.getByRole("complementary", {
      name: "발표 설정",
    });
    for (const checkbox of await setup.getByRole("checkbox").all())
      await checkbox.uncheck();
    await restoredPage
      .getByLabel("탐색 · 빈 결과 발표 선택", { exact: true })
      .check();
    await setup
      .getByRole("button", { name: "1개 선택 발표", exact: true })
      .click();
    const restoredFrame = restoredPage
      .locator(".ui-design-viewer")
      .frameLocator("iframe");
    await expect(
      restoredFrame.getByRole("heading", {
        name: "아직 찾지 못한 세계예요.",
        exact: true,
      }),
    ).toBeVisible();
    await restoredPage
      .getByRole("button", { name: "시안 테스트", exact: true })
      .click();
    await restoredFrame
      .getByRole("button", { name: "전체 게임 보기", exact: true })
      .click();
    await restoredFrame
      .getByRole("button", { name: "살펴보기 →", exact: true })
      .first()
      .click();
    await expect(restoredFrame.getByRole("heading", { level: 1 })).toHaveText(
      "파도가 놓고 간 편지",
    );
    await restoredFrame
      .getByRole("button", { name: "내 목록으로 →", exact: true })
      .click();
    await expect(
      restoredFrame.getByRole("heading", {
        name: "아직 첫 게임을 고르지 않았어요.",
        exact: true,
      }),
    ).toBeVisible();
    await restoredPage.screenshot({
      path: artifactPath("indie-arcade-restored-flow.png"),
    });
  } finally {
    await fresh.close();
  }
});

test("자산과 폰트: portable 개인 복원·명시 팀 사본·실제 backup 새 owner 복원", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  const font = await readFile(
    join(
      root,
      "crates/wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf",
    ),
  );
  const upload = async (name: string, mimeType: string, buffer: Buffer) => {
    const response = await request.post(
      `${apiOrigin}/api/projects/${f.project.id}/assets`,
      { headers: f.headers, multipart: { file: { name, mimeType, buffer } } },
    );
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).asset.url as string;
  };
  const imageUrl = await upload("pixel.png", "image/png", png),
    fontUrl = await upload("LiberationSans-Regular.ttf", "font/ttf", font);
  const object = createUiDesign(),
    design = readUiDesign(object)!;
  object.title = "시안 자산 보존";
  object.x = 20;
  object.y = 130;
  design.assets = { picture: imageUrl, font: fontUrl };
  design.css = '@font-face{font-family:AssetProof;src:url("asset:font")}';
  design.elements!.intro.text = imageUrl;
  design.elements!.page.children!.push("picture", "font");
  design.elements!.picture = {
    tag: "img",
    attrs: { src: "asset:picture", alt: "저장한 PNG" },
    className: "w-16 h-16",
  };
  design.elements!.font = {
    tag: "p",
    text: "A",
    style: { fontFamily: "AssetProof" },
  };
  const { canvas } = await (
    await request.post(`${apiOrigin}/api/projects/${f.project.id}/canvases`, {
      headers: f.headers,
      data: { title: "자산 이식", initialObjects: [object] },
    })
  ).json();
  const original = await open(browser, f.auth, canvas.id);
  const bundlePath = artifactPath("ui-design-assets.bundle.zip");
  try {
    const frame = original.page
      .getByTestId("object-ui-design")
      .frameLocator("iframe");
    await expect(frame.getByAltText("저장한 PNG")).toHaveJSProperty(
      "naturalWidth",
      1,
    );
    await expect
      .poll(() =>
        frame
          .locator("body")
          .evaluate(
            () =>
              [...document.fonts].find((font) => font.family === "AssetProof")
                ?.status,
          ),
      )
      .toBe("loaded");
    await original.page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await original.page.getByLabel("대상", { exact: true }).selectOption("all");
    const download = original.page.waitForEvent("download");
    await original.page
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    await (await download).saveAs(bundlePath);
  } finally {
    await original.context.close();
  }
  const archived = JSON.parse(
    strFromU8(unzipSync(await readFile(bundlePath))["document.json"]),
  );
  expect(archived.assets).toHaveLength(2);
  expect(archived.objects[0].data.uiDesign.elements.intro.text).toBe(imageUrl);
  const personal = await browser.newContext(),
    page = await personal.newPage();
  let copiedCanvas = "",
    copiedImage = "",
    copiedFont = "";
  try {
    await page.goto(origin);
    await createPersonalCanvasFromHome(page);
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "가져오기", exact: true })
      .click();
    await page
      .getByLabel("문서·이미지·HTML·SVG·Figma JSON")
      .setInputFiles(bundlePath);
    await page.getByRole("button", { name: "파일 분석", exact: true }).click();
    await page
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    const frame = page.getByTestId("object-ui-design").frameLocator("iframe");
    await expect(frame.getByAltText("저장한 PNG")).toHaveJSProperty(
      "naturalWidth",
      1,
    );
    await expect
      .poll(() =>
        frame
          .locator("body")
          .evaluate(
            () =>
              [...document.fonts].find((font) => font.family === "AssetProof")
                ?.status,
          ),
      )
      .toBe("loaded");
    await page.getByRole("button", { name: "설정: 계정 및 협업" }).click();
    await page.getByLabel("협업 서버 주소").fill(origin);
    await page.getByLabel("이메일", { exact: true }).fill(f.auth.user.email);
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("ui-design-password-123");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(
      page.getByText("팀 계정이 연결되어 있습니다.", { exact: false }),
    ).toBeVisible();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    const prior = await (
      await request.get(`${apiOrigin}/api/projects/${f.project.id}/canvases`, {
        headers: f.headers,
      })
    ).json();
    expect(prior.canvases).toHaveLength(2);
    await page.getByRole("button", { name: "팀에 공유", exact: true }).click();
    const committed = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/personal-copies"),
    );
    await page
      .getByRole("button", { name: "팀에 사본 만들기", exact: true })
      .click();
    const result = await (await committed).json();
    copiedCanvas = result.canvas.id;
    await expect(
      page.getByText("팀 문서와 첨부를 저장했습니다.", { exact: true }),
    ).toBeVisible();
    const copied = await (
      await request.get(`${apiOrigin}/api/canvases/${copiedCanvas}`, {
        headers: f.headers,
      })
    ).json();
    const copiedDesign = copied.objects.find(
      (value: { kind: string }) => value.kind === "ui-design",
    ).data.uiDesign;
    expect(copiedDesign.elements.intro.text).toBe(imageUrl);
    copiedImage = copiedDesign.assets.picture;
    copiedFont = copiedDesign.assets.font;
    expect(copiedImage).toMatch(/^\/api\/assets\//);
    expect(copiedImage).not.toBe(imageUrl);
    expect(
      Buffer.from(
        await (
          await request.get(`${apiOrigin}${copiedImage}`, {
            headers: f.headers,
          })
        ).body(),
      ),
    ).toEqual(png);
    expect(
      Buffer.from(
        await (
          await request.get(`${apiOrigin}${copiedFont}`, { headers: f.headers })
        ).body(),
      ),
    ).toEqual(font);
  } finally {
    await personal.close();
  }
  const exited = new Promise<void>((done) =>
    service.once("exit", () => done()),
  );
  service.kill("SIGTERM");
  await exited;
  const backup = join(directory, "ui-design-backup"),
    restored = join(directory, "restored-owner");
  // The Taskfile-launched E2E uses the exact already-fingerprinted server binary.
  // Nesting task here inherits WA_TASK_ARGS and cargo run can relink another feature set.
  execFileSync(
    join(root, "target/debug/wa-server"),
    ["--data-dir", join(directory, "data"), "backup", "--output", backup],
    { cwd: root, encoding: "utf8" },
  );
  execFileSync(
    join(root, "target/debug/wa-server"),
    ["--data-dir", restored, "restore", "--input", backup],
    { cwd: root, encoding: "utf8" },
  );
  service = spawn(
    join(root, "target/debug/wa-server"),
    [
      "--bind",
      new URL(apiOrigin).host,
      "--data-dir",
      restored,
      "--web-dir",
      join(root, "apps/web/dist"),
    ],
    { cwd: root, stdio: "ignore" },
  );
  await expect
    .poll(
      () =>
        fetch(`${apiOrigin}/api/health`)
          .then((response) => response.status)
          .catch(() => 0),
      { timeout: 20000 },
    )
    .toBe(200);
  const recovered = await (
    await request.get(`${apiOrigin}/api/canvases/${copiedCanvas}`, {
      headers: f.headers,
    })
  ).json();
  expect(
    recovered.objects.find(
      (value: { kind: string }) => value.kind === "ui-design",
    ).data.uiDesign.assets,
  ).toEqual({ picture: copiedImage, font: copiedFont });
  expect(
    Buffer.from(
      await (
        await request.get(`${apiOrigin}${copiedFont}`, { headers: f.headers })
      ).body(),
    ),
  ).toEqual(font);
  await writeFile(
    artifactPath("ui-design-assets-recovery.json"),
    JSON.stringify(
      {
        bundledAssets: 2,
        pngBytes: png.length,
        fontBytes: font.length,
        fontSource:
          "crates/wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf",
        fontLoaded: true,
        portableNewBrowserStore: true,
        explicitTeamCopy: true,
        loginDidNotUpload: true,
        literalCopyPreserved: true,
        backup,
        restored,
        sourceOwner: join(directory, "data"),
        restoredCanvas: copiedCanvas,
        byteEquality: true,
      },
      null,
      2,
    ),
  );
});

test("키보드·휠 확대·숨겨진 선택·여러 창·실제 CLI 충돌·시안 PDF/PNG", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    first = await open(browser, f.auth, f.canvas.id),
    second = await open(browser, f.auth, f.canvas.id, 2);
  const a = first.page.getByTestId("object-ui-design"),
    af = a.frameLocator("iframe"),
    b = second.page.getByTestId("object-ui-design"),
    bf = b.frameLocator("iframe");
  try {
    await af.getByRole("heading").click();
    await a
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await af.getByRole("heading").click();
    await af.locator("body").press("ArrowUp");
    await expect(a.page().getByLabel("시안 요소", { exact: true })).toHaveValue(
      "page",
    );
    await af.locator("body").press("Escape");
    await expect(a.page().getByLabel("시안 요소", { exact: true })).toHaveValue(
      "",
    );
    await af.locator("body").press("Escape");
    await expect(
      a.page().getByRole("button", { name: "요소 선택", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(first.page.getByTestId("canvas-surface")).toBeFocused();
    const before = await a.boundingBox();
    const heading = await af.getByRole("heading").boundingBox();
    await first.page.mouse.move(heading!.x + 20, heading!.y + 20);
    await first.page.keyboard.down("Control");
    await first.page.mouse.wheel(0, 40);
    await first.page.keyboard.up("Control");
    await expect
      .poll(async () => (await a.boundingBox())!.width)
      .toBeLessThan(before!.width);
    await expect(a.page().getByLabel("시안 폭")).toHaveValue("1440");
    await a.page().getByRole("button", { name: "원문 / 연결" }).click();
    const source = first.page.getByLabel("UI 시안 원문 JSON"),
      data = JSON.parse(await source.inputValue());
    data.elements.intro.className = "hidden md:block";
    await source.fill(JSON.stringify(data));
    await first.page
      .getByRole("button", { name: "원문 저장", exact: true })
      .click();
    await a
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await a
      .page()
      .getByLabel("시안 요소", { exact: true })
      .selectOption("intro");
    await a.page().getByLabel("시안 기기 보기").selectOption("390");
    await expect(
      a.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("현재 폭/상태에서 숨겨진 요소");
    await expect(a.page().getByLabel("시안 요소", { exact: true })).toHaveValue(
      "intro",
    );
    await a.page().getByLabel("시안 기기 보기").selectOption("1440");
    await af.getByRole("heading").click();
    await expect(
      a.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    await bf.getByRole("heading").click();
    await b
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await bf.getByRole("heading").click();
    await expect(
      b.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(`${apiOrigin}/api/ui-design/selection`, {
                headers: f.headers,
              })
            ).json()
          ).selections.length,
      )
      .toBe(2);
    let ambiguous: unknown;
    try {
      cli(f.auth, ["design", "selection"]);
    } catch (error) {
      ambiguous = JSON.parse((error as { stdout: string }).stdout);
    }
    expect((ambiguous as { error: { code: string } }).error.code).toBe(
      "AMBIGUOUS_SELECTION",
    );
    const choices = await (
      await request.get(`${apiOrigin}/api/ui-design/selection`, {
        headers: f.headers,
      })
    ).json();
    const selected = cli(f.auth, [
        "design",
        "selection",
        "--window",
        choices.selections[0].windowId,
      ]),
      selection = selected.result ?? selected.data ?? selected;
    await b.page().getByRole("button", { name: "원문 / 연결" }).click();
    const other = second.page.getByLabel("UI 시안 원문 JSON"),
      changed = JSON.parse(await other.inputValue());
    changed.elements.title.text = "동료의 최신 제목";
    await other.fill(JSON.stringify(changed));
    await second.page
      .getByRole("button", { name: "원문 저장", exact: true })
      .click();
    await expect(af.getByRole("heading")).toHaveText("동료의 최신 제목");
    const conflict = join(directory, "conflict.json");
    await writeFile(
      conflict,
      JSON.stringify({ selection, changes: { text: "오래된 요청" } }),
    );
    let refused: unknown;
    try {
      cli(f.auth, ["design", "apply", "--input", conflict]);
    } catch (error) {
      refused = JSON.parse((error as { stdout: string }).stdout);
    }
    expect((refused as { error: { code: string } }).error.code).toBe(
      "UI_DESIGN_CONFLICT",
    );
    await expect(af.getByRole("heading")).toHaveText("동료의 최신 제목");
    await first.page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await first.page.getByLabel("대상", { exact: true }).selectOption("all");
    await first.page
      .getByLabel("출력 형식", { exact: true })
      .selectOption("pdf");
    let download = first.page.waitForEvent("download");
    await first.page
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const pdfPath = artifactPath("ui-design-static.pdf");
    await (await download).saveAs(pdfPath);
    const pdf = await PDFDocument.load(await readFile(pdfPath));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getHeight()).toBeGreaterThan(2100);
    await first.page
      .getByLabel("출력 형식", { exact: true })
      .selectOption("png");
    download = first.page.waitForEvent("download");
    await first.page
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    await (await download).saveAs(artifactPath("ui-design-static.png"));
    await first.page.getByRole("button", { name: "닫기", exact: true }).click();
    await first.page.getByLabel("시안 기기 보기").selectOption("390");
    await first.page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await first.page
      .getByLabel("출력 형식", { exact: true })
      .selectOption("png");
    await first.page.getByLabel("대상", { exact: true }).selectOption("all");
    download = first.page.waitForEvent("download");
    await first.page
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const mobilePng = artifactPath("ui-design-mobile-static.png");
    await (await download).saveAs(mobilePng);
    expect((await readFile(mobilePng)).readUInt32BE(16)).toBe(390);
  } finally {
    await first.context.close();
    await second.context.close();
  }
});

test("큰 시안과 다수 변형: 전체 길이·8개 측정 묶음·정렬 undo·한도 오류 복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    large = createUiDesign(),
    design = readUiDesign(large)!;
  large.title = "긴 시안 성능 과제";
  large.x = 20;
  large.y = 140;
  design.elements = {
    page: {
      tag: "main",
      className: "bg-white text-slate-900 p-8",
      children: [],
    },
  };
  for (let index = 0; index < 2000; index++) {
    const id = `line-${index}`;
    design.elements.page.children!.push(id);
    design.elements[id] = {
      tag: "p",
      text: `긴 한글 콘텐츠 ${index} · 끝까지 편집 가능한 정본`,
      className: "h-5 text-sm",
    };
  }
  const variants = Array.from({ length: 15 }, (_, index) => ({
    ...createUiDesign(),
    title: `공통 화면 변형 ${index + 1}`,
    x: 1600 * (index + 1),
    y: 140,
    z: index + 1,
    data: {
      uiDesign: {
        format: "workanything.ui-design.v1",
        baseId: large.id,
        overrides: { "line-0": { text: `상태 변형 ${index + 1}` } },
      },
    },
  }));
  const { canvas } = await (
    await request.post(`${apiOrigin}/api/projects/${f.project.id}/canvases`, {
      headers: f.headers,
      data: { title: "긴 시안 측정", initialObjects: [large, ...variants] },
    })
  ).json();
  const started = performance.now(),
    { page, context } = await open(browser, f.auth, canvas.id);
  try {
    await expect(page.getByTestId("canvas-surface")).toHaveAttribute(
      "data-ui-design-measured",
      "16",
      { timeout: 15000 },
    );
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(15000);
    const first = page.locator(`[data-object-id="${large.id}"]`),
      frame = first.frameLocator("iframe");
    await expect
      .poll(async () =>
        Number.parseFloat(
          await first.evaluate((node) => getComputedStyle(node).height),
        ),
      )
      .toBeGreaterThan(40000);
    const initial = await (
      await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(
      initial.objects.every(
        (object: { height: number }) => object.height === 400,
      ),
    ).toBe(true);
    await frame.locator("#line-0").click();
    await page.getByRole("button", { name: "시안 정렬", exact: true }).click();
    await expect
      .poll(async () => {
        const value = await (
          await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
            headers: f.headers,
          })
        ).json();
        return value.objects.find(
          (object: { id: string }) => object.id === variants[3].id,
        ).y;
      })
      .toBeGreaterThan(40000);
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () => {
        const value = await (
          await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
            headers: f.headers,
          })
        ).json();
        return value.objects.find(
          (object: { id: string }) => object.id === variants[3].id,
        ).y;
      })
      .toBe(140);
    await page.getByRole("button", { name: "원문 / 연결" }).click();
    const source = page.getByLabel("UI 시안 원문 JSON"),
      authored = JSON.parse(await source.inputValue());
    authored.elements.page.className = "bg-white min-h-[110000px]";
    await source.fill(JSON.stringify(authored));
    await page.getByRole("button", { name: "원문 저장", exact: true }).click();
    await expect(first).toContainText("100000px 표시 한도를 넘었습니다");
    await page.getByRole("button", { name: "원문 / 연결" }).click();
    await source.fill(JSON.stringify(design));
    await page.getByRole("button", { name: "원문 저장", exact: true }).click();
    await expect(first).not.toContainText("100000px 표시 한도를 넘었습니다");
    await writeFile(
      artifactPath("ui-design-performance.json"),
      JSON.stringify(
        {
          phase: "navigation-to-all-pages-measured",
          elapsedMs: elapsed,
          targetMs: 15000,
          browser: browser.version(),
          pages: 16,
          elementsPerPage: 2001,
          commonSource: true,
          totalRenderedElementsAcrossPages: 32016,
          maxConcurrentInitialMeasurementFrames: 8,
          viewport: { width: 1600, height: 1100 },
          storage: "fresh browser context and isolated self-hosted server",
          latency: "loopback, no added latency",
          offline: false,
          otherTraffic: "none intentionally generated",
          mode:
            process.env.WA_UDS_PRODUCTION === "1"
              ? "production"
              : "Vite development",
          server: apiOrigin,
          dataDirectory: directory,
          persistedHeightUnchanged: true,
          explicitRearrangeUndo: true,
          heightLimitRecovery: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("분할 캔버스: 활성 시안만 CLI 선택을 제공하고 각 보기 폭을 보존", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request),
    other = createUiDesign();
  other.title = "분할의 두 번째 시안";
  other.x = 20;
  other.y = 120;
  readUiDesign(other)!.elements!.title.text = "두 번째 문서의 선택";
  const { canvas } = await (
    await request.post(`${apiOrigin}/api/projects/${f.project.id}/canvases`, {
      headers: f.headers,
      data: { title: "다른 시안 문서", initialObjects: [other] },
    })
  ).json();
  const { page, context } = await open(browser, f.auth, f.canvas.id);
  try {
    await page.getByRole("button", { name: "2분할", exact: true }).click();
    await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(2);
    const first = page.locator(
        `.dock-canvas-slot[data-canvas-id="${f.canvas.id}"]`,
      ),
      second = page.locator(`.dock-canvas-slot[data-canvas-id="${canvas.id}"]`);
    const af = first.getByTestId("object-ui-design").frameLocator("iframe"),
      bf = second.getByTestId("object-ui-design").frameLocator("iframe");
    await af.getByRole("heading").click({ position: { x: 20, y: 20 } });
    await expect(first).toHaveAttribute("data-active", "true");
    await page.getByRole("button", { name: "요소 선택", exact: true }).click();
    await af.getByRole("heading").click({ position: { x: 20, y: 20 } });
    await page.getByLabel("시안 기기 보기").selectOption("390");
    await expect
      .poll(async () => {
        const value = await (
          await request.get(`${apiOrigin}/api/ui-design/selection`, {
            headers: f.headers,
          })
        ).json();
        return value.selections.map(
          (selection: { canvasId: string }) => selection.canvasId,
        );
      })
      .toEqual([f.canvas.id]);
    await bf.getByRole("heading").click({ position: { x: 20, y: 20 } });
    await expect(second).toHaveAttribute("data-active", "true");
    await expect(
      page.getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toHaveCount(1);
    await page.getByRole("button", { name: "요소 선택", exact: true }).click();
    await bf.getByRole("heading").click({ position: { x: 20, y: 20 } });
    await expect
      .poll(async () => {
        const value = await (
          await request.get(`${apiOrigin}/api/ui-design/selection`, {
            headers: f.headers,
          })
        ).json();
        return value.selections.map(
          (selection: { canvasId: string }) => selection.canvasId,
        );
      })
      .toEqual([canvas.id]);
    await expect(page.getByLabel("시안 기기 보기")).toHaveValue("1440");
    await af.getByRole("heading").click({ position: { x: 20, y: 20 } });
    await expect(first).toHaveAttribute("data-active", "true");
    await expect(page.getByLabel("시안 기기 보기")).toHaveValue("390");
    await expect
      .poll(async () => {
        const value = await (
          await request.get(`${apiOrigin}/api/ui-design/selection`, {
            headers: f.headers,
          })
        ).json();
        return value.selections.map(
          (selection: { canvasId: string }) => selection.canvasId,
        );
      })
      .toEqual([f.canvas.id]);
    await page.screenshot({
      path: artifactPath("ui-design-split-selection.png"),
    });
  } finally {
    await context.close();
  }
});

test("브라우저 개인 원본: 일회용 CLI 연결·생성·선택·즉시 수정·undo·초안 Escape 보존·해제", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const context = await browser.newContext({
      viewport: { width: 1500, height: 1000 },
    }),
    page = await context.newPage();
  const config = join(directory, "browser-cli.json"),
    env = { ...process.env };
  delete env.WA_SERVER;
  delete env.WA_TOKEN;
  const run = async (args: string[]) =>
    JSON.parse(
      (
        await promisify(execFile)(
          join(root, "target/debug/wa"),
          ["--config", config, ...args],
          { cwd: root, env, encoding: "utf8" },
        )
      ).stdout,
    );
  try {
    await page.goto(origin);
    await createPersonalCanvasFromHome(page);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const title = await page.locator(".canvas-title:visible").innerText();
    await page.getByRole("button", { name: "CLI 연결", exact: true }).click();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "CLI 연결 파일 다운로드", exact: true })
      .click();
    const descriptorPath = artifactPath("browser-cli-link.json");
    await (await download).saveAs(descriptorPath);
    const descriptor = JSON.parse(await readFile(descriptorPath, "utf8"));
    const paired = await run(["design", "connect", "--input", descriptorPath]);
    expect(paired.ok).toBe(true);
    expect(paired.result.storage).toBe("browser-indexeddb");
    expect(JSON.stringify(paired)).not.toContain(descriptor.pairSecret);
    if (process.platform !== "win32")
      expect((await stat(config)).mode & 0o077).toBe(0);
    const secondPair = await request.post(
      `${apiOrigin}/api/ui-design/browser/pair`,
      { data: { id: descriptor.id, pairSecret: descriptor.pairSecret } },
    );
    expect(secondPair.status()).toBe(401);
    await expect(
      page
        .getByRole("region", { name: "브라우저 개인 시안 CLI 연결" })
        .or(page.locator(".browser-design-link section")),
    ).toContainText("외부 CLI가 이 창의 개인 시안에 연결됨");
    await page
      .getByRole("button", { name: "연결 안내 닫기", exact: true })
      .click();
    const object = createUiDesign();
    object.x = 20;
    object.y = 100;
    object.title = "계정 없는 브라우저 시안";
    const sourcePath = artifactPath("browser-created-design.json");
    await writeFile(sourcePath, JSON.stringify(object));
    const created = await run([
      "design",
      "create",
      "--canvas",
      descriptor.canvasId,
      "--input",
      sourcePath,
    ]);
    expect(created.result.result.browserConfirmed).toBe(true);
    const surface = page.getByTestId("object-ui-design"),
      frame = surface.frameLocator("iframe");
    await expect(frame.getByRole("heading")).toHaveText("새 UI 시안");
    await frame.getByRole("heading").click();
    await page.getByRole("button", { name: "요소 선택", exact: true }).click();
    await frame.getByRole("heading").click();
    const common = await run([
      "--browser",
      "context",
      "--canvas",
      descriptor.canvasId,
      "--ids",
      object.id,
    ]);
    expect(common.result.objects[0].kind).toBe("ui-design");
    const blocked = artifactPath("browser-forbidden-command.json");
    await writeFile(
      blocked,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: common.result.revision,
        operations: [
          {
            type: "create",
            object: {
              ...createUiDesign(),
              kind: "html",
              text: "<script>document.body.textContent='not authorized'</script>",
              data: {},
            },
          },
        ],
      }),
    );
    let denial: unknown;
    try {
      await run([
        "--browser",
        "apply",
        "--canvas",
        descriptor.canvasId,
        "--input",
        blocked,
      ]);
    } catch (error) {
      denial = JSON.parse((error as { stdout: string }).stdout);
    }
    expect((denial as { error: { code: string } }).error.code).toBe(
      "NOT_AUTHORIZED",
    );
    expect(
      (await run(["--browser", "context", "--canvas", descriptor.canvasId]))
        .result.objects,
    ).toHaveLength(1);
    let selected: Record<string, unknown> | undefined;
    await expect
      .poll(async () => {
        try {
          const value = await run(["design", "selection"]);
          selected = value.result;
          return value.result.elementId;
        } catch {
          return "";
        }
      })
      .toBe("title");
    const feedback = artifactPath("browser-feedback.json");
    await writeFile(
      feedback,
      JSON.stringify({
        selection: selected,
        changes: { text: "브라우저 개인 원본을 바로 수정했습니다." },
      }),
    );
    const applied = await run(["design", "apply", "--input", feedback]);
    expect(applied.result.result.browserConfirmed).toBe(true);
    await expect(frame.getByRole("heading")).toHaveText(
      "브라우저 개인 원본을 바로 수정했습니다.",
    );
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(frame.getByRole("heading")).toHaveText("새 UI 시안");
    await page.getByRole("button", { name: "다시 실행", exact: true }).click();
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    const raw = page.getByLabel("UI 시안 원문 JSON"),
      initial = await raw.inputValue(),
      draft = initial.replace(
        "브라우저 개인 원본을 바로 수정했습니다.",
        "아직 저장하지 않은 원문 초안",
      );
    await raw.fill(draft);
    await raw.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "시안 원문과 연결" }),
    ).toBeVisible();
    await expect(raw).toHaveValue(draft);
    await page
      .getByRole("button", { name: "시안 원문 닫기", exact: true })
      .click();
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    await expect(raw).toHaveValue(draft);
    await page
      .getByRole("button", { name: "시안 원문 닫기", exact: true })
      .click();
    await page.screenshot({
      path: artifactPath("ui-design-browser-personal-cli.png"),
    });
    const disconnected = await run(["design", "disconnect"]);
    expect(disconnected.result.documentDeleted).toBe(false);
    await page.reload();
    await personalOverview(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: title.trim(), exact: true })
      .click();
    await expect(frame.getByRole("heading")).toHaveText(
      "브라우저 개인 원본을 바로 수정했습니다.",
    );
    await frame.getByRole("heading").click();
    await page
      .getByRole("button", { name: "원문 / 연결", exact: true })
      .click();
    await expect(raw).toHaveValue(draft);
    await page
      .getByRole("button", { name: "임시 원문 버리고 다시 읽기", exact: true })
      .click();
    await expect(raw).toHaveValue(initial);
    await writeFile(
      artifactPath("ui-design-browser-owner.json"),
      JSON.stringify(
        {
          personalBrowser: true,
          newAccount: false,
          oneTimePairConsumed: true,
          documentStorage: "IndexedDB",
          serverRelay: "TEMP memory tables",
          actualCliCreate: true,
          actualInternalSelection: true,
          actualCliApply: true,
          browserAcknowledgedStorage: true,
          undoRedo: true,
          disconnectPreservedDocument: true,
          reloadPreservedDocumentAndPrivateDraft: true,
          firstEscapePreservedDraft: true,
          modelCalled: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("기존 HTML 회귀: 실행·입력·원문 편집·재실행·중지가 새 시안과 분리됨", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request),
    html = createHtmlObject();
  html.data = {};
  html.x = 20;
  html.y = 100;
  html.z = 10;
  const added = await request.post(
    `${apiOrigin}/api/canvases/${f.canvas.id}/commands`,
    {
      headers: f.headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object: html }],
      },
    },
  );
  expect(added.ok(), await added.text()).toBe(true);
  const { page, context } = await open(browser, f.auth, f.canvas.id);
  try {
    const object = page.getByTestId("object-html");
    await object.click({ position: { x: 20, y: 20 } });
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "전체 화면으로 플레이" }),
    ).toBeDisabled();
    await page
      .locator(".html-object-inspector")
      .getByRole("button", { name: "실행", exact: true })
      .click();
    const frame = object
      .frameLocator("iframe:not(.html-object-auto-preview)")
      .frameLocator("#renderer");
    await expect(
      frame.getByRole("heading", { name: "HTML 미리보기" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "입력 시작", exact: true }).click();
    await frame.getByRole("button", { name: "눌러 보세요" }).click();
    await expect(
      frame.getByRole("button", { name: "클릭했습니다" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "전체 화면으로 플레이" }).click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement === null))
      .toBe(true);
    await expect(
      page.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "전체 화면으로 플레이" }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.className))
      .toContain("html-object-surface");
    await expect(
      frame.getByRole("button", { name: "클릭했습니다" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "전체 화면 종료" }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement === null))
      .toBe(true);
    await expect(
      page.getByRole("button", { name: "입력 시작", exact: true }),
    ).toBeVisible();
    await expect(
      frame.getByRole("button", { name: "클릭했습니다" }),
    ).toBeVisible();
    // Camera culling must preserve the live browsing context, even deselected.
    const liveFrame = await object
      .locator("iframe:not(.html-object-auto-preview)")
      .elementHandle();
    const canvas = page.getByTestId("canvas-surface");
    await canvas.dispatchEvent("wheel", { deltaX: 5000, deltaY: 5000 });
    await expect(object).not.toBeInViewport();
    await expect(
      object.locator("iframe:not(.html-object-auto-preview)"),
    ).toHaveCount(1);
    await canvas.click({ position: { x: 400, y: 400 } });
    await expect(
      object.locator("iframe:not(.html-object-auto-preview)"),
    ).toHaveCount(1);
    expect(await liveFrame!.evaluate((element) => element.isConnected)).toBe(
      true,
    );
    await expect(
      frame.getByRole("button", { name: "클릭했습니다" }),
    ).toHaveCount(1);
    await canvas.dispatchEvent("wheel", { deltaX: -5000, deltaY: -5000 });
    await expect(object).toBeInViewport();
    await object.click({ position: { x: 20, y: 20 } });
    await expect(
      frame.getByRole("button", { name: "클릭했습니다" }),
    ).toBeVisible();
    await page.getByText("HTML 코드 · 공동 편집", { exact: true }).click();
    const source =
      '<!doctype html><html lang="ko"><meta charset="utf-8"><h1>기존 HTML 편집 경로</h1><button>HTML 입력</button></html>';
    await page
      .getByRole("textbox", { name: "HTML 코드", exact: true })
      .fill(source);
    await expect(page.locator(".html-object-inspector")).toContainText(
      "코드를 수정했습니다",
    );
    await expect(
      frame.getByRole("heading", { name: "HTML 미리보기" }),
    ).toBeVisible();
    await page
      .locator(".html-object-inspector")
      .getByRole("button", { name: "다시 실행", exact: true })
      .click();
    await expect(
      frame.getByRole("heading", { name: "기존 HTML 편집 경로" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "중지", exact: true }).click();
    await expect(object.locator("iframe")).toHaveCount(0);
    const stored = await (
      await request.get(`${apiOrigin}/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(
      stored.objects.find((item: { id: string }) => item.id === html.id),
    ).toMatchObject({ kind: "html", text: source });
    expect(
      stored.objects.find((item: { id: string }) => item.id === f.object.id)
        .data.uiDesign,
    ).toEqual(f.object.data.uiDesign);
  } finally {
    await context.close();
  }
});

test("HTML 저장 프리뷰: 정적 WebGL 픽셀·재열기·갱신·오류 시 보존", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request);
  const source = `<!doctype html><style>body{margin:0;background:#fff}canvas{display:block;width:100vw;height:100vh}h1{position:fixed;top:20px;left:24px;color:white;font:32px system-ui}</style><canvas id="scene"></canvas><h1>WebGL 프리뷰</h1><script>
const canvas=document.querySelector('canvas');canvas.width=innerWidth;canvas.height=innerHeight;
const gl=canvas.getContext('webgl');if(!gl)throw Error('WebGL unavailable');gl.clearColor(0.2,0.7,0.3,1);gl.clear(gl.COLOR_BUFFER_BIT);
window.drawScene=()=>{gl.clearColor(0.8,0.2,0.1,1);gl.clear(gl.COLOR_BUFFER_BIT)};
</script>`;
  const html = {
    ...createHtmlObject(source, "WebGL 화면"),
    data: {}, // Legacy automatic previews.
    x: 20,
    y: 100,
    z: 10,
    width: 800,
    height: 600,
  };
  const added = await request.post(
    `${apiOrigin}/api/canvases/${f.canvas.id}/commands`,
    {
      headers: f.headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object: html }],
      },
    },
  );
  expect(added.ok(), await added.text()).toBe(true);
  const { page, context } = await open(browser, f.auth, f.canvas.id);
  const object = page.getByTestId("object-html");
  const image = object.locator(".html-object-preview");
  const pixel = () =>
    image.evaluate((element: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = element.naturalWidth;
      canvas.height = element.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(element, 0, 0);
      return [...ctx.getImageData(200, 200, 1, 1).data];
    });
  // GPU backends can round fractional clear colors in opposite directions.
  const expectPixel = (expected: number[]) =>
    expect
      .poll(async () =>
        Math.max(...(await pixel()).map((v, i) => Math.abs(v - expected[i]))),
      )
      .toBeLessThanOrEqual(1);
  try {
    await expect(object.locator("iframe")).toHaveCount(0);
    await expect(image).toBeVisible();
    await expect(object.locator("iframe")).toHaveCount(0);
    await expectPixel([51, 179, 77, 255]);
    await page
      .locator(".save-status:visible")
      .filter({ hasText: "팀 서버에 동기화됨" })
      .waitFor();
    await object.screenshot({
      path: artifactPath("html-webgl-stopped-preview.png"),
    });
    await page.reload();
    await expect(image).toBeVisible();
    await expect(object.locator("iframe")).toHaveCount(0);
    await expectPixel([51, 179, 77, 255]);
    await object.click({ position: { x: 20, y: 20 } });
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    const inspector = page.locator(".html-object-inspector");
    await inspector.getByRole("button", { name: "실행", exact: true }).click();
    const frame = object
      .frameLocator("iframe:not(.html-object-auto-preview)")
      .frameLocator("#renderer");
    await expect(
      frame.getByRole("heading", { name: "WebGL 프리뷰" }),
    ).toBeVisible();
    await frame
      .locator("body")
      .evaluate(() =>
        (window as unknown as { drawScene: () => void }).drawScene(),
      );
    await inspector
      .getByRole("button", { name: "프리뷰 갱신", exact: true })
      .click();
    await expect(
      inspector.getByRole("button", { name: "프리뷰 갱신", exact: true }),
    ).toBeEnabled();
    await expect(object.locator("iframe")).toHaveCount(1);
    await inspector.getByRole("button", { name: "중지", exact: true }).click();
    await expect(image).toBeVisible();
    await expectPixel([204, 51, 26, 255]);
    await page.getByText("HTML 코드 · 공동 편집", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "HTML 코드", exact: true })
      .fill("<script>throw Error('preview failed')</script>");
    await expect(
      object.getByRole("status", { name: "이전 코드의 프리뷰" }),
    ).toBeVisible();
    await expect(inspector.getByRole("alert")).toContainText("preview failed");
    await expect(object.locator("iframe")).toHaveCount(0);
    await expectPixel([204, 51, 26, 255]);
    const stored = await (
      await request.get(`${apiOrigin}/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    const preview = stored.objects.find(
      (item: { id: string }) => item.id === html.id,
    ).data.htmlPreview;
    expect(preview.url).toMatch(/^\/api\/assets\//);
    expect(preview.sourceHash).toBe(
      createHash("sha256").update(source).digest("hex"),
    );
  } finally {
    await context.close();
  }
});

test("HTML 저장 프리뷰: 실제 Three.js 템플릿의 장면을 PNG로 저장한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request);
  const html = {
    ...createHtmlObject(
      await readFile(
        join(root, "apps/web/public/html-templates/threejs.html"),
        "utf8",
      ),
      "작은 블록 월드",
    ),
    data: {},
    x: 20,
    y: 100,
    z: 10,
    width: 960,
    height: 800,
  };
  const added = await request.post(
    `${apiOrigin}/api/canvases/${f.canvas.id}/commands`,
    {
      headers: f.headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object: html }],
      },
    },
  );
  expect(added.ok(), await added.text()).toBe(true);
  const { page, context } = await open(browser, f.auth, f.canvas.id);
  try {
    const object = page.getByTestId("object-html");
    const image = object.locator(".html-object-preview");
    await expect(image).toBeVisible();
    await expect(object.locator("iframe")).toHaveCount(0);
    const scene = await image.evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set<string>();
      for (let i = 0; i < data.length; i += 4 * 503)
        colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      return {
        colors: colors.size,
        sky: [...ctx.getImageData(600, 180, 1, 1).data],
        ground: [...ctx.getImageData(200, 700, 1, 1).data],
      };
    });
    expect(scene.colors).toBeGreaterThan(5);
    expect(scene.sky[2]).toBeGreaterThan(scene.sky[0]);
    expect(scene.ground[1]).toBeGreaterThan(scene.ground[0]);
    expect(scene.ground[1]).toBeGreaterThan(scene.ground[2]);
    await object.screenshot({
      path: artifactPath("html-threejs-stopped-preview.png"),
    });
  } finally {
    await context.close();
  }
});

test("HTML 자동 프리뷰: 최신 수정 debounce·CLI 변경·게임 실행 상태 보존", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request);
  const htmlSource = (revision: string, color: string) =>
    `<!doctype html><style>body{margin:0;background:${color};font:28px system-ui}</style><h1>${revision}</h1><button onclick="this.textContent='카운터 '+(++window.counter)">카운터 0</button><script>window.counter=0;window.liveToken=Math.random();</script>`;
  const a = htmlSource("A", "#33aa55"),
    b = htmlSource("B", "#cc6633"),
    c = htmlSource("C", "#3366cc"),
    d = htmlSource("CLI D", "#aa33cc");
  const html = {
    ...createHtmlObject(a, "자동 프리뷰"),
    data: {},
    x: 20,
    y: 100,
    z: 10,
    width: 800,
    height: 600,
  };
  const response = await request.post(
    `${apiOrigin}/api/canvases/${f.canvas.id}/commands`,
    {
      headers: f.headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object: html }],
      },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const { page, context } = await open(browser, f.auth, f.canvas.id);
  const storedHash = async () => {
    const doc = await (
      await request.get(`${apiOrigin}/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    return (
      doc.objects.find((item: { id: string }) => item.id === html.id).data
        .htmlPreview?.sourceHash ?? ""
    );
  };
  try {
    const object = page.getByTestId("object-html"),
      image = object.locator(".html-object-preview");
    await page.evaluate(() => {
      const state = window as unknown as { autoStarts: number };
      state.autoStarts = document.querySelectorAll(
        ".html-object-auto-preview",
      ).length;
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof Element)
              state.autoStarts +=
                (node.matches(".html-object-auto-preview") ? 1 : 0) +
                node.querySelectorAll(".html-object-auto-preview").length;
      }).observe(document, { subtree: true, childList: true });
    });
    await expect(image).toBeVisible();
    await expect(object.locator(".object-fallback")).toHaveCount(0);
    await expect
      .poll(storedHash)
      .toBe(createHash("sha256").update(a).digest("hex"));
    await expect(object.locator("iframe")).toHaveCount(0);
    const starts = await page.evaluate(
      () => (window as unknown as { autoStarts: number }).autoStarts,
    );
    await object.click({ position: { x: 20, y: 20 } });
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    const inspector = page.locator(".html-object-inspector");
    await inspector.getByRole("button", { name: "실행", exact: true }).click();
    const frame = object
      .frameLocator("iframe:not(.html-object-auto-preview)")
      .frameLocator("#renderer");
    await inspector
      .getByRole("button", { name: "입력 시작", exact: true })
      .click();
    await frame.getByRole("button", { name: "카운터 0", exact: true }).click();
    const token = await frame
      .locator("body")
      .evaluate(() => (window as unknown as { liveToken: number }).liveToken);
    await page.getByText("HTML 코드 · 공동 편집", { exact: true }).click();
    const editor = page.getByRole("textbox", {
      name: "HTML 코드",
      exact: true,
    });
    await editor.fill(b);
    await editor.fill(c);
    await expect
      .poll(storedHash)
      .toBe(createHash("sha256").update(c).digest("hex"));
    await expect(object.locator(".html-object-auto-preview")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { autoStarts: number }).autoStarts,
      ),
    ).toBe(starts + 1);
    await expect(
      frame.getByRole("heading", { name: "A", exact: true }),
    ).toBeVisible();
    await expect(
      frame.getByRole("button", { name: "카운터 1", exact: true }),
    ).toBeVisible();
    expect(
      await frame
        .locator("body")
        .evaluate(() => (window as unknown as { liveToken: number }).liveToken),
    ).toBe(token);
    const command = artifactPath("html-auto-cli-source.json");
    await writeFile(
      command,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations: [
          { type: "textDelete", id: html.id, index: 0, length: c.length },
          { type: "textInsert", id: html.id, index: 0, text: d },
        ],
      }),
    );
    cli(f.auth, ["apply", "--canvas", f.canvas.id, "--input", command]);
    await expect
      .poll(storedHash)
      .toBe(createHash("sha256").update(d).digest("hex"));
    await expect(
      frame.getByRole("button", { name: "카운터 1", exact: true }),
    ).toBeVisible();
    await expect(
      inspector.getByRole("button", { name: "입력 종료", exact: true }),
    ).toBeVisible();
    await inspector.getByRole("button", { name: "중지", exact: true }).click();
    await expect(image).toBeVisible();
    await expect(object.locator("iframe")).toHaveCount(0);
    const viewportPixels = await image.evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return {
        top: [...context.getImageData(canvas.width - 20, 20, 1, 1).data],
        bottom: [...context.getImageData(200, canvas.height - 20, 1, 1).data],
      };
    });
    expect(viewportPixels.top).toEqual([170, 51, 204, 255]);
    expect(viewportPixels.bottom).toEqual([170, 51, 204, 255]);
    await object.screenshot({
      path: artifactPath("html-auto-latest-preview.png"),
    });
    await page.addInitScript(() => {
      if (window !== window.top) return;
      const state = window as unknown as { autoReopenStarts: number };
      state.autoReopenStarts = 0;
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof Element)
              state.autoReopenStarts +=
                (node.matches(".html-object-auto-preview") ? 1 : 0) +
                node.querySelectorAll(".html-object-auto-preview").length;
      }).observe(document, { subtree: true, childList: true });
    });
    await page.reload();
    await expect(image).toBeVisible();
    // Observe more than one debounce + capture interval: a current cover must not start a frame.
    await page.waitForTimeout(1600);
    await expect(object.locator("iframe")).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { autoReopenStarts: number }).autoReopenStarts,
      ),
    ).toBe(0);
  } finally {
    await context.close();
  }
});

test("HTML 저장 프리뷰: 무로그인 개인 첨부·undo·재열기", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  let teamUploads = 0;
  page.on("request", (request) => {
    if (/\/api\/projects\/[^/]+\/assets/.test(request.url())) teamUploads++;
  });
  try {
    await page.goto(origin);
    await createPersonalCanvasFromHome(page);
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "추가할 오브젝트 검색" })
      .fill("HTML 화면");
    await page
      .getByRole("region", { name: "오브젝트 더 보기", exact: true })
      .getByRole("button", { name: "HTML 화면", exact: true })
      .click();
    const object = page.getByTestId("object-html"),
      image = object.locator(".html-object-preview");
    await expect(object.locator("iframe")).toHaveCount(0);
    await object.click({ position: { x: 20, y: 20 } });
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    const inspector = page.locator(".html-object-inspector");
    await inspector
      .getByRole("button", { name: "프리뷰 만들기", exact: true })
      .click();
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(100);
    await expect(object.locator("iframe")).toHaveCount(0);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const surface = page.getByTestId("canvas-surface");
    await surface.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(image).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(image).toBeVisible();
    await page.getByText("HTML 코드 · 공동 편집", { exact: true }).click();
    const editor = page.getByRole("textbox", {
      name: "HTML 코드",
      exact: true,
    });
    const previousImage = await image.getAttribute("src");
    await editor.fill(
      "<!doctype html><style>body{margin:0;background:#3366cc}</style><h1>자동 수정 B</h1>",
    );
    await inspector
      .getByRole("button", { name: "프리뷰 갱신", exact: true })
      .click();
    await expect(image).not.toHaveAttribute("src", previousImage!);
    await expect(object.locator(".html-object-auto-preview")).toHaveCount(0);
    const editedImage = await image.getAttribute("src");
    await surface.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(image).not.toHaveAttribute("src", editedImage!);
    await expect(object.locator(".html-object-auto-preview")).toHaveCount(0);
    await expect(
      object.locator("iframe:not(.html-object-auto-preview)"),
    ).toHaveCount(0);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const canvasTitle = await page.locator(".canvas-title:visible").innerText();
    await page.reload();
    await personalOverview(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: canvasTitle, exact: true })
      .click();
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(100);
    await expect(object.locator("iframe")).toHaveCount(0);
    expect(teamUploads).toBe(0);
    await object.screenshot({
      path: artifactPath("html-personal-reopened-preview.png"),
    });
  } finally {
    await context.close();
  }
});

test("HTML 저장 프리뷰: 실제 Electron 개인 owner·Three.js·재시작", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "격리 Electron 명시 실행 검사",
  );
  test.setTimeout(120000);
  const profile = join(directory, "html-electron-profile");
  const hook = join(directory, "html-electron-window.cjs");
  await writeFile(
    hook,
    `const {BrowserWindow,app}=require('electron');
BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)};
app.on('browser-window-created',(_,window)=>window.webContents.setBackgroundThrottling(false));\n`,
    { flag: "wx" },
  );
  let application: ElectronApplication | undefined;
  const launch = async () => {
    const env: Record<string, string> = Object.fromEntries(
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
    application = await _electron.launch({
      args: ["-r", hook, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    const page = await application.firstWindow();
    await expect(
      page.getByRole("heading", { name: "프로젝트", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    return page;
  };
  try {
    let page = await launch();
    await application!.evaluate(
      ({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: file,
        });
      },
      join(profile, "html-preview.wa"),
    );
    await page.locator('summary[aria-label="프로젝트 추가"]').click();
    await page
      .getByRole("button", { name: "새 프로젝트 파일…", exact: true })
      .click();
    await page
      .getByRole("button", { name: "문서함으로", exact: true })
      .first()
      .click();
    await page.getByRole("button", { name: "템플릿…", exact: true }).click();
    await page
      .getByRole("button", {
        name: "Three.js · 작은 블록 월드로 시작",
        exact: true,
      })
      .click();
    let object = page.getByTestId("object-html");
    await expect(object.locator("iframe")).toHaveCount(0);
    await object.getByRole("button", { name: /작은 블록 월드 실행/ }).click();
    await expect(object.locator("iframe")).toHaveCount(1);
    await object.click({ position: { x: 20, y: 20 } });
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    await page
      .locator(".html-object-inspector")
      .getByRole("button", { name: "프리뷰 만들기", exact: true })
      .click();
    await expect(
      page
        .locator(".html-object-inspector")
        .getByRole("button", { name: "프리뷰 갱신", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "중지", exact: true }).click();
    await expect(object.locator(".html-object-preview")).toBeVisible();
    await expect(object.locator("iframe")).toHaveCount(0);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const title = await page.locator(".canvas-title:visible").innerText();
    await application!.close();
    application = undefined;
    page = await launch();
    await personalOverview(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: title, exact: true })
      .click();
    object = page.getByTestId("object-html");
    const image = object.locator(".html-object-preview");
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(100);
    await expect(object.locator("iframe")).toHaveCount(0);
    await object.screenshot({
      path: artifactPath("html-electron-reopened-preview.png"),
    });
  } finally {
    await application?.close();
  }
});

test("고정 요소·vh·내부 스크롤의 선택 경계와 캔버스 입력 담당", async ({
  browser,
  request,
}) => {
  const f = await fixture(request),
    object = createUiDesign(),
    design = readUiDesign(object)!;
  object.x = 20;
  object.y = 100;
  design.elements = {
    page: {
      tag: "main",
      className: "bg-white text-slate-900",
      children: ["fixed-header", "content", "fixed-footer"],
    },
    "fixed-header": {
      tag: "header",
      text: "한 번만 표시하는 고정 헤더",
      className: "fixed top-0 left-0 right-0 h-12 bg-slate-100 z-10",
    },
    content: {
      tag: "section",
      className: "pt-16 px-8 min-h-[1600px]",
      children: ["scroll", "viewport"],
    },
    scroll: {
      tag: "div",
      className: "h-32 overflow-y-auto border",
      children: [],
    },
    viewport: {
      tag: "div",
      text: "900 CSS px 기기 높이",
      style: { height: "100vh" },
    },
    "fixed-footer": {
      tag: "footer",
      text: "고정 하단",
      className: "fixed bottom-0 left-0 right-0 h-12 bg-slate-900 text-white",
    },
  };
  for (let index = 0; index < 20; index++) {
    const id = `item-${index}`;
    design.elements.scroll.children!.push(id);
    design.elements[id] = {
      tag: "p",
      text: `스크롤 항목 ${index}`,
      className: "h-10",
    };
  }
  const response = await request.post(
    `${apiOrigin}/api/projects/${f.project.id}/canvases`,
    {
      headers: f.headers,
      data: { title: "고정과 내부 스크롤", initialObjects: [object] },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const { canvas } = await response.json();
  const { page, context } = await open(browser, f.auth, canvas.id);
  try {
    const surface = page.getByTestId("object-ui-design"),
      frame = surface.frameLocator("iframe");
    await expect(frame.locator("#viewport")).toHaveCSS("height", "900px");
    await expect
      .poll(() =>
        frame
          .locator("#fixed-footer")
          .evaluate((node) => node.getBoundingClientRect().top),
      )
      .toBe(852);
    await expect(frame.locator("#fixed-header")).toHaveCount(1);
    await frame.locator("#item-0").click();
    await page.getByRole("button", { name: "요소 선택", exact: true }).click();
    await frame.locator("#item-0").click();
    await expect(page.getByLabel("시안 요소", { exact: true })).toHaveValue(
      "item-0",
    );
    const before = await page
        .locator(".canvas-world")
        .evaluate((node) => getComputedStyle(node).transform),
      bounds = await frame.locator("#item-0").boundingBox();
    await page.mouse.move(bounds!.x + 20, bounds!.y + 15);
    await page.mouse.wheel(0, 240);
    await expect
      .poll(() => frame.locator("#scroll").evaluate((node) => node.scrollTop))
      .toBeGreaterThan(100);
    await expect(
      page.getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("내부 스크롤 영역 밖의 요소");
    expect(
      await page
        .locator(".canvas-world")
        .evaluate((node) => getComputedStyle(node).transform),
    ).toBe(before);
    const persisted = await (
      await request.get(`${apiOrigin}/api/canvases/${canvas.id}`, {
        headers: f.headers,
      })
    ).json();
    expect(
      persisted.objects[0].data.uiDesign.elements.viewport.style.height,
    ).toBe("100vh");
  } finally {
    await context.close();
  }
});

test("목적 상태 변형의 시작값과 뒤로 가기 복구는 다른 모의 값을 보존", async ({
  browser,
  request,
}) => {
  const f = await fixture(request),
    base = createUiDesign(),
    variant = {
      ...createUiDesign(),
      title: "모달 상태",
      x: 1600,
      data: {
        uiDesign: {
          format: "workanything.ui-design.v1",
          baseId: "",
          initialState: { modal: true },
        },
      },
    };
  variant.data.uiDesign.baseId = base.id;
  const source = readUiDesign(base)!;
  source.initialState = { modal: false, saved: [] };
  source.elements!.page.children!.push("save", "go", "modal", "saved");
  source.elements!.save = {
    tag: "button",
    text: "관심 항목 저장",
    on: { click: [{ type: "add", key: "saved", value: "game" }] },
  };
  source.elements!.go = {
    tag: "button",
    text: "모달 상태로 이동",
    on: { click: [{ type: "navigate", target: variant.id }] },
  };
  source.elements!.modal = {
    tag: "section",
    text: "목적 상태의 모달",
    attrs: { role: "dialog", "aria-label": "목적 상태" },
    when: { key: "modal", equals: true },
  };
  source.elements!.saved = {
    tag: "p",
    text: "관심 항목이 남아 있습니다",
    when: { key: "saved", contains: "game" },
  };
  const response = await request.post(
    `${apiOrigin}/api/projects/${f.project.id}/canvases`,
    {
      headers: f.headers,
      data: { title: "상태 전환 인수", initialObjects: [base, variant] },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const { canvas } = await response.json();
  const { page, context } = await open(browser, f.auth, canvas.id);
  try {
    const object = page.locator(`[data-object-id="${base.id}"]`);
    await object.frameLocator("iframe").getByRole("heading").click();
    await page
      .getByRole("button", { name: "발표 / 테스트", exact: true })
      .click();
    await page
      .getByRole("button", { name: "시안 테스트", exact: true })
      .click();
    const player = page.locator(".ui-design-viewer").frameLocator("iframe");
    await player
      .getByRole("button", { name: "관심 항목 저장", exact: true })
      .click();
    await player
      .getByRole("button", { name: "모달 상태로 이동", exact: true })
      .click();
    await expect(
      player.getByRole("dialog", { name: "목적 상태", exact: true }),
    ).toBeVisible({ timeout: 6000 });
    await expect(
      player.getByText("관심 항목이 남아 있습니다", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(
      player.getByRole("dialog", { name: "목적 상태", exact: true }),
    ).toBeHidden();
    await expect(
      player.getByText("관심 항목이 남아 있습니다", { exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
