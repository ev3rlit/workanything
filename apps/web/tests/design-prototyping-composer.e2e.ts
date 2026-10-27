import { expect, test, type Locator, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as createTcpServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import type { CanvasObject } from "../src/document";
import type { UiScreen } from "../src/progressiveUi";

const repository = resolve(import.meta.dirname, "../../..");
const work = join(TEST_RUN_DIR, "composer-web", String(process.pid));
let server: ViteDevServer | undefined;
let origin = "";
let initialSource: Record<string, string>;
const sourceFiles = [
  "package-lock.json",
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/canvas-chrome.css",
  "apps/web/src/PresentationView.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/docking.css",
  "apps/web/src/Inspector.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/UiGenerationComposer.tsx",
  "apps/web/src/UiExternalResultInput.tsx",
  "apps/web/src/uiExternalGeneration.ts",
  "apps/web/src/uiScopedChanges.ts",
  "apps/web/src/UiScopedChangeReview.tsx",
  "apps/web/src/ui-generation-composer.css",
  "apps/web/src/UiDraftRecoveryPanel.tsx",
  "apps/web/src/ui-draft-recovery-panel.css",
  "apps/web/src/document.ts",
  "apps/web/src/personalStore.ts",
  "apps/web/src/style.css",
  "apps/web/tests/design-prototyping-composer.e2e.ts",
];
type CanvasExport = {
  canvasId: string;
  title: string;
  objects: CanvasObject[];
};
type Observation = {
  test: string;
  pageErrors: string[];
  remoteRequests: string[];
  serverWrites: string[];
};
const observations: Observation[] = [];
const checks: { test: string; detail: unknown }[] = [];
async function hashes() {
  const generationFiles = (await readdir(join(repository, "apps/web/src")))
    .filter(
      (name) =>
        /^(?:progressive|uiGeneration|uiDesign|uiDraft)/.test(name) &&
        !name.includes(".test.") &&
        !name.endsWith(".d.ts"),
    )
    .map((name) => `apps/web/src/${name}`);
  return Object.fromEntries(
    await Promise.all(
      [...new Set([...sourceFiles, ...generationFiles])]
        .sort()
        .map(async (file) => [
          file,
          createHash("sha256")
            .update(await readFile(join(repository, file)))
            .digest("hex"),
        ]),
    ),
  );
}
const namedArtifact = (name: string) =>
  artifactPath(`composer-${process.pid}-${name}`);
async function freePort() {
  const socket = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", resolve);
  });
  const address = socket.address();
  if (!address || typeof address === "string")
    throw Error("개인 평가 포트를 할당하지 못했습니다");
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
const composer = (page: Page) =>
  page.getByRole("region", { name: "시안 생성 요청 구성", exact: true });
const review = (page: Page) =>
  page.getByRole("region", { name: "검토한 생성 요청", exact: true });
const panel = (page: Page) => page.locator(".pui-panel:visible");
const screens = (page: Page) => page.getByTestId("object-ui-screen");
async function openDetails(summary: Locator) {
  if (
    !(await summary.evaluate(
      (node) => (node.closest("details") as HTMLDetailsElement).open,
    ))
  )
    await summary.click();
}
async function sources(page: Page) {
  await openDetails(
    composer(page)
      .locator("summary")
      .filter({ hasText: /^디자인 규칙·참조 자료/ }),
  );
}
async function importSection(page: Page) {
  await sources(page);
  await openDetails(
    composer(page)
      .locator("summary")
      .filter({ hasText: /^로컬 문서 가져오기$/ }),
  );
}
async function command(page: Page, label: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(label);
  await dialog.getByRole("option", { name: new RegExp(`^${label}`) }).click();
  await expect(dialog).not.toBeVisible();
}
async function blank(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin);
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await command(page, "시안 만들기");
  await expect(screens(page)).toHaveCount(1);
  const id = (await screens(page).first().getAttribute("data-object-id"))!;
  const canvasTitle = (
    await page.locator(".canvas-title:visible").innerText()
  ).trim();
  await command(page, "시안 대안");
  await expect(composer(page)).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        !!(window as unknown as { workanythingPersonal?: unknown })
          .workanythingPersonal,
    ),
  ).toBe(false);
  await expect(
    page.getByRole("button", { name: "선택한 모델로 생성", exact: true }),
  ).toHaveCount(0);
  await expect(panel(page)).toContainText(
    "이 브라우저에서는 모델을 호출하지 않습니다",
  );
  return { id, canvasTitle };
}
async function downloadJson<T>(
  page: Page,
  button: Locator,
  name: string,
): Promise<T> {
  const downloading = page.waitForEvent("download");
  await button.click();
  const path = namedArtifact(name);
  await (await downloading).saveAs(path);
  return JSON.parse(await readFile(path, "utf8")) as T;
}
async function exportCanvas(page: Page, name: string) {
  return downloadJson<CanvasExport>(
    page,
    page.getByRole("button", { name: "내보내기", exact: true }),
    name,
  );
}
async function exportSpec(page: Page, name: string) {
  return downloadJson<UiScreen>(
    page,
    page.getByRole("button", { name: "Spec 저장", exact: true }),
    name,
  );
}
async function capture(page: Page, name: string) {
  await page.screenshot({ path: namedArtifact(`${name}.png`) });
}
async function tabTo(page: Page, target: Locator, limit = 65) {
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((node) => node === document.activeElement))
      return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
async function importMarkdown(
  page: Page,
  name: string,
  text: string,
  keyboard = false,
) {
  await importSection(page);
  const input = composer(page).getByLabel("디자인 문서 파일 가져오기", {
    exact: true,
  });
  await input.setInputFiles({
    name,
    mimeType: "text/markdown",
    buffer: Buffer.from(text, "utf8"),
  });
  await expect(
    composer(page).getByLabel("가져올 문서 원문", { exact: true }),
  ).toBeVisible();
  const add = composer(page).getByRole("button", {
    name: "문서 추가",
    exact: true,
  });
  await expect(add).toBeEnabled();
  if (keyboard) {
    await input.focus();
    await tabTo(page, add, 6);
    await expect(add).toBeInViewport();
    await page.keyboard.press("Enter");
  } else await add.click();
  await expect(
    composer(page).getByLabel("가져올 문서 원문", { exact: true }),
  ).toHaveCount(0);
  await expect(
    composer(page).getByRole("checkbox", {
      name: `디자인 규칙 포함: ${name}`,
      exact: true,
    }),
  ).not.toBeChecked();
}
async function reviewedPayload(page: Page) {
  const exact = review(page).getByLabel("실제 전송 요청 원문", { exact: true });
  await openDetails(
    review(page)
      .locator("summary")
      .filter({ hasText: /^실제 전송 요청 원문$/ }),
  );
  const prompt = await exact.inputValue();
  const payload = JSON.parse(prompt.split(/\r\n|\r|\n/).at(-1)!) as Record<
    string,
    any
  >;
  const bytes = Buffer.byteLength(prompt, "utf8");
  await expect(review(page)).toContainText(
    `합계 ${bytes.toLocaleString()} UTF-8 바이트`,
  );
  await expect(review(page)).toContainText("호출당 최대 20,000바이트");
  return { prompt, bytes, payload };
}

test.beforeAll(async () => {
  await mkdir(work, { recursive: true, mode: 0o700 });
  initialSource = await hashes();
  server = await createServer({
    root: join(repository, "apps/web"),
    cacheDir: join(work, "vite-cache"),
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === "string")
    throw Error("개인 웹 평가 origin을 만들지 못했습니다");
  origin = `http://127.0.0.1:${address.port}`;
});
test.beforeEach(async ({ page }, info) => {
  page.setDefaultTimeout(15000);
  const observed: Observation = {
    test: info.title,
    pageErrors: [],
    remoteRequests: [],
    serverWrites: [],
  };
  observations.push(observed);
  page.on("pageerror", (error) => observed.pageErrors.push(error.message));
  page.on("request", (request) => {
    if (!/^https?:/.test(request.url())) return;
    const url = new URL(request.url());
    if (url.origin !== origin)
      observed.remoteRequests.push(
        `${request.method()} ${url.origin}${url.pathname}`,
      );
    if (url.pathname.startsWith("/api/") && request.method() !== "GET")
      observed.serverWrites.push(`${request.method()} ${url.pathname}`);
  });
});
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus)
    await capture(
      page,
      `failure-${createHash("sha256").update(info.title).digest("hex").slice(0, 10)}`,
    );
});
test.afterAll(async ({ browser }) => {
  const finalSource = await hashes();
  try {
    await writeFile(
      namedArtifact("evidence.json"),
      JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
            cwd: repository,
            encoding: "utf8",
          }).trim(),
          origin,
          browser: browser.version(),
          platform: process.platform,
          arch: process.arch,
          storage:
            "Fresh personal IndexedDB in real full-product pages; no bridge/account/server",
          viewports: ["1440x900", "390x844"],
          initialSource,
          finalSource,
          sourceUnchanged:
            JSON.stringify(initialSource) === JSON.stringify(finalSource),
          modelCalls: 0,
          observations,
          checks,
          limitations: [
            "No real model/CLI/Electron transport",
            "No physical mobile, OS IME or screen reader",
            "Fixed authored external JSON input is manual data, not generated model output",
          ],
        },
        null,
        2,
      ) + "\n",
      { encoding: "utf8", flag: "wx" },
    );
  } finally {
    await server?.close();
  }
  expect(finalSource).toEqual(initialSource);
  for (const observation of observations) {
    expect(observation.pageErrors, observation.test).toEqual([]);
    expect(observation.remoteRequests, observation.test).toEqual([]);
    expect(observation.serverWrites, observation.test).toEqual([]);
  }
});

test("DP C web: 명시 자료·선택 요소·정확한 요청 bytes·공개 export와 개인 입력 복구", async ({
  page,
}) => {
  test.setTimeout(150000);
  const { id, canvasTitle } = await blank(page);
  const privatePrompt = `문화센터 예약 경험을 구성해 주세요. PRIVATE-COMPOSER-${randomUUID()}`;
  await command(page, "선택 화면 수정");
  await panel(page)
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("title");
  await command(page, "시안 스타일");
  const png = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 4;
      canvas.height = 4;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#236346";
      context.fillRect(0, 0, 4, 4);
      return canvas.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  );
  await page.getByLabel("시안 이미지 추가", { exact: true }).setInputFiles({
    name: "culture-swatch.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await command(page, "시안 대안");
  await expect(composer(page)).toContainText("현재 선택: Heading");
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill(privatePrompt);
  await openDetails(
    composer(page)
      .locator("summary")
      .filter({ hasText: /^디자인 요구 보완/ }),
  );
  const fields = {
    "대상 사용자": "동네 문화센터에서 토요일 수업을 찾는 주민",
    "주요 사용자 과제": "클래스 비교 후 이름을 입력하고 예약 신청",
    "플랫폼·화면 크기": "모바일 웹 390px와 큰 화면",
    "원하는 분위기": "차분한 녹색, 선명한 정보 위계",
    "필요 화면·상태": "목록·상세·완료·확인 모달·빈 목록·입력 오류",
  };
  for (const [label, text] of Object.entries(fields))
    await composer(page).getByLabel(label, { exact: true }).fill(text);
  await composer(page)
    .getByLabel("디자인 요청 가정", { exact: true })
    .fill(
      "수업과 재고 수치는 평가용 가상 자료\n실제 결제와 DB 연결은 사용하지 않음",
    );
  const rule =
    "\uFEFF# 문화센터 규칙\r\n주요색 #236346, 본문 16px, 여백 24px.\r\n";
  const reference =
    "# 예약 과제\n도자기 첫걸음 · 토요일 10:00 · 4주 · 가상 요금 40,000원";
  const excluded = `DO-NOT-SEND-${randomUUID()} · 이 문서는 전송 제외`;
  await importMarkdown(page, "culture-rules.md", rule, true);
  await importMarkdown(page, "class-reference.md", reference);
  await importMarkdown(page, "excluded-reference.md", excluded);
  await composer(page)
    .getByRole("checkbox", {
      name: "디자인 규칙 포함: culture-rules.md",
      exact: true,
    })
    .check();
  await composer(page)
    .getByRole("checkbox", {
      name: "참조 문서 포함: class-reference.md",
      exact: true,
    })
    .check();
  const excludedCheckbox = composer(page).getByRole("checkbox", {
    name: "참조 문서 포함: excluded-reference.md",
    exact: true,
  });
  await excludedCheckbox.check();
  await excludedCheckbox.uncheck();
  await composer(page)
    .getByRole("checkbox", {
      name: "참조 이미지 포함: culture-swatch.png",
      exact: true,
    })
    .check();
  const before = await exportCanvas(page, "before-review.wa.json");
  expect(
    before.objects
      .filter((object) => object.kind === "markdown")
      .map((object) => object.text),
  ).toEqual(expect.arrayContaining([rule, reference, excluded]));
  const reviewButton = composer(page).getByRole("button", {
    name: "전송 내용 검토",
    exact: true,
  });
  await composer(page).getByLabel("UI 생성 요청", { exact: true }).focus();
  await tabTo(page, reviewButton);
  await expect(reviewButton).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(review(page)).toBeVisible();
  const actual = await reviewedPayload(page);
  expect(actual.payload.target.objectId).toBe(id);
  expect(actual.payload.target.scope).toBe("screen");
  expect(actual.payload.brief.prompt).toBe(privatePrompt);
  expect(actual.payload.brief.audience).toBe(fields["대상 사용자"]);
  expect(actual.payload.connection).toMatchObject({
    source: "file",
    capability: "final-only",
  });
  expect(actual.payload.resultsPerCall).toBe(1);
  expect(
    Object.values(actual.payload.rules).map((value: any) => value.text),
  ).toEqual([rule]);
  expect(
    Object.values(actual.payload.rules).map((value: any) => value.sha256),
  ).toEqual([createHash("sha256").update(Buffer.from(rule)).digest("hex")]);
  expect(
    Object.values(actual.payload.references)
      .filter((value: any) => value.kind === "markdown")
      .map((value: any) => value.text),
  ).toEqual([reference]);
  expect(actual.prompt).not.toContain(excluded);
  expect(actual.prompt).not.toContain("data:image/");
  expect(actual.payload.screen.images).toBeUndefined();
  expect(actual.payload.imageAssets).toEqual([
    expect.objectContaining({
      alt: "culture-swatch.png",
      sha256: createHash("sha256").update(png).digest("hex"),
      pixelsSent: false,
    }),
  ]);
  const exported = await downloadJson<{
    format: string;
    prompt: string;
    bytes: number;
    payload: unknown;
  }>(
    page,
    page.getByRole("button", { name: "검토한 요청 저장", exact: true }),
    "public-reviewed-request.json",
  );
  expect(exported).toEqual({
    format: "workanything.ui-generation-export.v1",
    prompt: actual.prompt,
    bytes: actual.bytes,
    payload: actual.payload,
  });
  expect(JSON.stringify(exported)).not.toContain(excluded);
  expect(Object.keys(exported).sort()).toEqual([
    "bytes",
    "format",
    "payload",
    "prompt",
  ]);
  expect((await exportCanvas(page, "after-review.wa.json")).objects).toEqual(
    before.objects,
  );
  expect(JSON.stringify(before)).not.toContain(privatePrompt);
  await capture(page, "reviewed-1440");

  await openDetails(page.locator(".dock-layout-menu > summary"));
  await page.getByRole("button", { name: "속성 숨기기", exact: true }).click();
  await command(page, "시안 대안");
  await expect(
    composer(page).getByLabel("UI 생성 요청", { exact: true }),
  ).toHaveValue(privatePrompt);
  await page.reload();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: canvasTitle, exact: true })
    .click();
  await screens(page)
    .first()
    .locator(".pui-canvas-hit-area")
    .click({ position: { x: 20, y: 20 } });
  await command(page, "시안 대안");
  await expect(
    composer(page).getByLabel("UI 생성 요청", { exact: true }),
  ).toHaveValue(privatePrompt);
  await expect(review(page)).toHaveCount(0);
  await openDetails(
    composer(page)
      .locator("summary")
      .filter({ hasText: /^디자인 요구 보완/ }),
  );
  for (const [label, text] of Object.entries(fields))
    await expect(composer(page).getByLabel(label, { exact: true })).toHaveValue(
      text,
    );
  await sources(page);
  await expect(
    composer(page).getByRole("checkbox", {
      name: "디자인 규칙 포함: culture-rules.md",
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    composer(page).getByRole("checkbox", {
      name: "참조 문서 포함: class-reference.md",
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    composer(page).getByRole("checkbox", {
      name: "참조 문서 포함: excluded-reference.md",
      exact: true,
    }),
  ).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await command(page, "시안 대안");
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  const narrow = await reviewedPayload(page);
  expect(narrow.payload.brief.prompt).toBe(privatePrompt);
  expect(narrow.prompt).not.toContain(excluded);
  const changed = `${privatePrompt} · 적용 전 다시 바꾼 한글 요구`;
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill(changed);
  await expect(review(page)).toContainText(
    "검토 이후 대상·자료·요청이 바뀌었습니다",
  );
  await expect(
    page.getByRole("button", { name: "검토한 요청 저장", exact: true }),
  ).toBeDisabled();
  await capture(page, "stale-review-390");
  checks.push({
    test: "explicit-context-and-private-input",
    detail: {
      exactBytes: actual.bytes,
      explicitRuleCount: 1,
      includedMarkdown: 1,
      excludedMarkerNotSent: true,
      imagePixelsSent: false,
      reviewedExportPublicOnly: true,
      canonicalUnchanged: true,
      reloadRequiresReview: true,
      narrowStaleness: true,
    },
  });
});

test("DP C web: UTF-8·확장자·64KiB 실패 원문 보존과 390px 키보드 취소", async ({
  page,
}) => {
  test.setTimeout(120000);
  await blank(page);
  const privatePrompt = "파일을 잘못 선택해도 이 요청을 유지합니다";
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill(privatePrompt);
  const before = await exportCanvas(page, "invalid-input-before.wa.json");
  await page.setViewportSize({ width: 390, height: 844 });
  await command(page, "시안 대안");
  await importSection(page);
  const input = composer(page).getByLabel("디자인 문서 파일 가져오기", {
    exact: true,
  });
  const samples = [
    {
      name: "invalid-utf8.md",
      mimeType: "text/markdown",
      buffer: Buffer.from([0x23, 0x20, 0xc3, 0x28]),
      expected: "UTF-8로 읽을 수 없는 파일",
    },
    {
      name: "too-large.md",
      mimeType: "text/markdown",
      buffer: Buffer.alloc(65_537, 0x61),
      expected: "UTF-8 바이트 이내",
    },
    {
      name: "website.html",
      mimeType: "text/html",
      buffer: Buffer.from("<html>전체 변환을 지원한다고 표시하면 안 됨</html>"),
      expected: ".md 또는 .txt",
    },
  ];
  for (const sample of samples) {
    await input.setInputFiles({
      name: sample.name,
      mimeType: sample.mimeType,
      buffer: sample.buffer,
    });
    await expect(composer(page)).toContainText(sample.expected);
    await expect(composer(page)).toContainText(sample.name);
    await expect(
      composer(page).getByRole("button", { name: "문서 추가", exact: true }),
    ).toBeDisabled();
    const selectedBytes = await input.evaluate(async (element) => [
      ...new Uint8Array(
        await (element as HTMLInputElement).files![0].arrayBuffer(),
      ),
    ]);
    expect(Buffer.from(selectedBytes)).toEqual(sample.buffer);
    await expect(
      composer(page).getByLabel("UI 생성 요청", { exact: true }),
    ).toHaveValue(privatePrompt);
    const cancel = composer(page).getByRole("button", {
      name: "가져오기 취소",
      exact: true,
    });
    await input.focus();
    await tabTo(page, cancel, 6);
    await expect(cancel).toBeInViewport();
    await capture(page, `input-error-${sample.name.replace(/\./g, "-")}-390`);
    await page.keyboard.press("Enter");
    await expect(cancel).toHaveCount(0);
    await expect(input).toHaveValue("");
  }
  const text = "# 확인만 한 원문\n아직 문서에 추가하거나 전송하지 않았습니다.";
  await input.setInputFiles({
    name: "not-imported.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(text),
  });
  await expect(
    composer(page).getByLabel("가져올 문서 원문", { exact: true }),
  ).toHaveValue(text);
  const cancel = composer(page).getByRole("button", {
    name: "가져오기 취소",
    exact: true,
  });
  await input.focus();
  await tabTo(page, cancel, 6);
  await page.keyboard.press("Enter");
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(
    (await exportCanvas(page, "invalid-input-after.wa.json")).objects,
  ).toEqual(before.objects);
  checks.push({
    test: "local-source-validation",
    detail: {
      invalidUtf8Rejected: true,
      oversizedBytesRejected: 65537,
      unsupportedFormatRejected: true,
      selectedFileBytesPreserved: true,
      keyboardCancelAt390: true,
      previewNeverAutoImports: true,
      canonicalUnchanged: true,
    },
  });
});

test("DP C web: 부분 범위 선택과 실제 20000바이트 사전 차단", async ({
  page,
}) => {
  test.setTimeout(90000);
  await blank(page);
  const before = await exportCanvas(page, "budget-before.wa.json");
  const scope = composer(page).getByLabel("UI 생성 범위", { exact: true });
  for (const value of ["text", "layout", "style", "elements"])
    await expect(scope.locator(`option[value="${value}"]`)).toHaveJSProperty(
      "disabled",
      false,
    );
  // Partial scopes are selectable; the reviewed request fixes their exact IDs.
  await scope.selectOption("new-screen");
  await scope.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(scope).toHaveValue("text");
  await scope.selectOption("screen");
  const oversized = "한".repeat(7000);
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill(oversized);
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  await expect(composer(page).getByRole("alert")).toContainText(
    "20000바이트 한도",
  );
  await expect(
    composer(page).getByLabel("UI 생성 요청", { exact: true }),
  ).toHaveValue(oversized);
  await expect(review(page)).toHaveCount(0);
  await capture(page, "budget-rejected-1440");
  expect((await exportCanvas(page, "budget-after.wa.json")).objects).toEqual(
    before.objects,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await command(page, "시안 대안");
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill("길이를 줄인 문화센터 예약 시안");
  await scope.selectOption("new-screen");
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  expect((await reviewedPayload(page)).payload.target.scope).toBe("new-screen");
  await capture(page, "budget-fixed-new-screen-390");
  checks.push({
    test: "scope-and-transport-budget",
    detail: {
      partialScopesEnabled: 4,
      typedBytesNotTruncated: Buffer.byteLength(oversized),
      over20000RejectedBeforeExecution: true,
      canonicalUnchanged: true,
      newScreenReviewCreatesNoObject: true,
    },
  });
});

test("DP C web: 외부 완성본의 개인 초안·새 화면 적용·undo와 삭제 대상 복구", async ({
  page,
}) => {
  test.setTimeout(150000);
  const { id } = await blank(page);
  const before = await exportCanvas(page, "manual-original.wa.json");
  const original = before.objects.find((object) => object.id === id)!;
  const spec = await exportSpec(page, "manual-original-spec.json");
  const privatePrompt = `EXTERNAL-REQUEST-${randomUUID()} · 원본을 보존할 새 시안`;
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill(privatePrompt);
  await composer(page)
    .getByLabel("UI 생성 범위", { exact: true })
    .selectOption("new-screen");
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  const ui = structuredClone(spec.ui);
  ui.elements.title.props.text = "외부 도구에서 작성한 클래스 예약 완성본";
  const raw = JSON.stringify(ui, null, 2);
  const invalidOutput = Buffer.from([0xc3, 0x28]);
  await openDetails(
    panel(page)
      .locator("summary")
      .filter({ hasText: /^외부 도구의 요청·결과$/ }),
  );
  await page
    .getByLabel("외부 UI 완성본 가져오기", { exact: true })
    .setInputFiles({
      name: "invalid-ui-output.json",
      mimeType: "application/json",
      buffer: invalidOutput,
    });
  const failedDownload = page.getByRole("button", {
    name: "가져오기 실패 원문 저장",
    exact: true,
  });
  await expect(failedDownload).toBeVisible();
  const downloadingInvalid = page.waitForEvent("download");
  await failedDownload.click();
  const invalidPath = namedArtifact("invalid-ui-output-preserved.json");
  await (await downloadingInvalid).saveAs(invalidPath);
  expect(await readFile(invalidPath)).toEqual(invalidOutput);
  expect(
    (await exportCanvas(page, "invalid-output-unchanged.wa.json")).objects,
  ).toEqual(before.objects);
  await page
    .getByLabel("외부 UI 완성본 가져오기", { exact: true })
    .setInputFiles({
      name: "class-authored-output.json",
      mimeType: "application/json",
      buffer: Buffer.from(raw),
    });
  await expect(panel(page).locator(".pui-draft")).toContainText("ready ·");
  await expect(panel(page).locator(".pui-draft")).toContainText(
    "새 화면으로 추가하며 원본은 유지",
  );
  expect(
    (await exportCanvas(page, "manual-draft-not-applied.wa.json")).objects,
  ).toEqual(before.objects);
  const draft = await downloadJson<any>(
    page,
    page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
    "manual-private-draft.json",
  );
  expect(draft.source).toBe("file");
  expect(draft.request.brief.prompt).toBe(privatePrompt);
  expect(draft.rawOutput.text).toBe(raw);
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill("아직 실행하지 않은 새 요청 입력");
  await page
    .getByRole("button", { name: "이 요청 다시 편집", exact: true })
    .click();
  await expect(
    composer(page).getByLabel("UI 생성 요청", { exact: true }),
  ).toHaveValue(privatePrompt);
  await expect(review(page)).toHaveCount(0);
  const apply = page.getByRole("button", {
    name: "검토한 초안 적용",
    exact: true,
  });
  await page.getByLabel("외부 UI 완성본 가져오기", { exact: true }).focus();
  await tabTo(page, apply, 15);
  await expect(apply).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(screens(page)).toHaveCount(2);
  const applied = await exportCanvas(page, "manual-copy-applied.wa.json");
  expect(applied.objects.find((object) => object.id === id)).toEqual(original);
  const created = applied.objects.find(
    (object) => object.kind === "ui-screen" && object.id !== id,
  )!;
  const createdUi = (created.data.progressiveUi as UiScreen).ui;
  expect(
    Object.keys(createdUi.elements).some((key) =>
      Object.hasOwn(spec.ui.elements, key),
    ),
  ).toBe(false);
  expect(
    Object.values(createdUi.elements).some(
      (element) =>
        element.props.text === "외부 도구에서 작성한 클래스 예약 완성본",
    ),
  ).toBe(true);
  expect(JSON.stringify(applied)).not.toContain(privatePrompt);
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(screens(page)).toHaveCount(1);
  expect(
    (await exportCanvas(page, "manual-copy-undone.wa.json")).objects,
  ).toEqual(before.objects);
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect(screens(page)).toHaveCount(2);
  expect(
    (await exportCanvas(page, "manual-copy-redone.wa.json")).objects.find(
      (object) => object.id === created.id,
    ),
  ).toEqual(created);
  await page.getByTestId("canvas-surface").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await command(page, "선택 삭제");
  await expect(screens(page)).toHaveCount(0);
  const recovery = page.locator("details.ui-draft-recovery");
  await openDetails(recovery.locator(":scope > summary"));
  const target = recovery.locator(`[data-ui-recovery-target="${id}"]`);
  await openDetails(target.locator(":scope > summary"));
  await expect(target).toContainText("원본 화면 삭제됨");
  const recoverButton = target
    .getByRole("button", { name: "새 화면으로 복구", exact: true })
    .first();
  await expect(recoverButton).toBeEnabled();
  await recoverButton.click();
  await expect(screens(page)).toHaveCount(1);
  const recovered = await exportCanvas(
    page,
    "deleted-target-recovered.wa.json",
  );
  const restored = recovered.objects.find(
    (object) => object.kind === "ui-screen",
  )!;
  expect([id, created.id]).not.toContain(restored.id);
  expect(
    Object.values((restored.data.progressiveUi as UiScreen).ui.elements).some(
      (element) =>
        element.props.text === "외부 도구에서 작성한 클래스 예약 완성본",
    ),
  ).toBe(true);
  expect(JSON.stringify(recovered)).not.toContain(privatePrompt);
  await capture(page, "deleted-target-recovered");
  checks.push({
    test: "manual-output-and-deleted-target",
    detail: {
      authoredFileNotModelOutput: true,
      privateBeforeApply: true,
      newScreenKeepsOriginal: true,
      freshElementIds: true,
      oneUndoCopy: true,
      redoSameIds: true,
      deletedTargetRecoverableWithoutBridge: true,
      originalRequestAndRawExported: true,
      invalidExternalOutputBytesPreserved: true,
      requestReuseRequiresNewReview: true,
    },
  });
});

test("DP D web: 미적용 수동 초안의 반복 생성과 누적 변경 적용", async ({
  page,
}) => {
  const { id } = await blank(page);
  const original = await exportSpec(page, "refinement-canonical-A.json");
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill("제목을 바꾸는 첫 외부 초안");
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  await expect(review(page)).toBeVisible();
  await openDetails(
    panel(page)
      .locator("summary")
      .filter({ hasText: /^외부 도구의 요청·결과$/ }),
  );
  const first = structuredClone(original.ui);
  first.elements.title.props.text = "첫 외부 초안";
  await page
    .getByLabel("외부 UI 완성본 가져오기", { exact: true })
    .setInputFiles({
      name: "first-ui.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(first)),
    });
  await expect(panel(page).locator(".pui-draft")).toContainText("ready");
  await command(page, "선택 화면 수정");
  await page.getByLabel("UI 요소 선택", { exact: true }).selectOption("title");
  const manualTitle = "사람이 직접 고친 제목 · 보존";
  await page.getByLabel("제목 문구", { exact: true }).fill(manualTitle);
  await page.getByLabel("제목 문구", { exact: true }).press("Tab");
  await page.getByLabel("UI 요소 선택", { exact: true }).selectOption("layout");
  await command(page, "시안 대안");
  await expect(page.getByLabel("UI 생성 기준", { exact: true })).toHaveValue(
    "draft",
  );
  await composer(page)
    .getByLabel("UI 생성 범위", { exact: true })
    .selectOption("layout");
  await composer(page)
    .getByLabel("UI 생성 요청", { exact: true })
    .fill("선택 배치의 간격만 28로 바꿔 주세요");
  await composer(page)
    .getByRole("button", { name: "전송 내용 검토", exact: true })
    .click();
  const outgoing = await reviewedPayload(page);
  expect(outgoing.payload.source.kind).toBe("draft");
  expect(outgoing.payload.screen.ui.elements.title.props.text).toBe(
    manualTitle,
  );
  expect(outgoing.payload.target.scope).toBe("layout");

  // An independent canonical edit after review is not part of the private input.
  await page
    .getByLabel("UI 생성 기준", { exact: true })
    .selectOption("canonical");
  await command(page, "선택 화면 수정");
  await page
    .getByLabel("UI 요소 선택", { exact: true })
    .selectOption("description");
  const independent = "정식 문서의 독립된 후속 수정";
  await page.getByLabel("본문 문구", { exact: true }).fill(independent);
  await page.getByLabel("본문 문구", { exact: true }).press("Tab");
  await command(page, "시안 대안");
  await openDetails(
    panel(page)
      .locator("summary")
      .filter({ hasText: /^외부 도구의 요청·결과$/ }),
  );
  await page.evaluate(() => {
    const received: unknown[] = [];
    (window as any).__refinementRenders = received;
    window.addEventListener("workanything:ui-rendered", (event) =>
      received.push((event as CustomEvent).detail),
    );
  });
  await page
    .getByLabel("외부 UI 완성본 가져오기", { exact: true })
    .setInputFiles({
      name: "rejected-refinement.json",
      mimeType: "application/json",
      buffer: Buffer.from("not-json"),
    });
  await expect(panel(page).locator(".pui-draft")).toContainText("error");
  const rejected = await downloadJson<any>(
    page,
    page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
    "refinement-rejected-baseline.json",
  );
  expect(rejected.events).toEqual([]);
  expect(rejected.screen.ui.elements.title.props.text).toBe(manualTitle);
  await expect(
    screens(page)
      .first()
      .frameLocator("iframe")
      .getByRole("heading", { name: manualTitle, exact: true }),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
      ),
  );
  expect(
    await page.evaluate(
      (runId) =>
        (window as any).__refinementRenders.filter(
          (event: any) => event.runId === runId,
        ),
      rejected.runId,
    ),
  ).toEqual([]);
  await page
    .getByLabel("외부 UI 완성본 가져오기", { exact: true })
    .setInputFiles({
      name: "refinement-ui.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          patches: [
            { op: "replace", path: "/elements/layout/props/gap", value: 28 },
          ],
        }),
      ),
    });
  await expect(panel(page).locator(".pui-draft")).toContainText("ready");
  const draft = await downloadJson<any>(
    page,
    page.getByRole("button", { name: "초안·수신 기록 저장", exact: true }),
    "refinement-private-E.json",
  );
  expect(draft.request.source.screen.ui.elements.title.props.text).toBe(
    manualTitle,
  );
  expect(draft.request.base.screen.ui).toEqual(original.ui);
  expect(draft.screen.ui.elements.title.props.text).toBe(manualTitle);
  expect(draft.screen.ui.elements.layout.props.gap).toBe(28);
  await page
    .getByRole("button", { name: "검토한 초안 적용", exact: true })
    .click();
  await expect(panel(page).locator(".pui-draft")).toHaveCount(0);
  const adopted = (
    await exportCanvas(page, "refinement-adopted.json")
  ).objects.find((value) => value.id === id)!;
  const adoptedUi = (adopted.data.progressiveUi as UiScreen).ui;
  expect(adoptedUi.elements.title.props.text).toBe(manualTitle);
  expect(adoptedUi.elements.description.props.text).toBe(independent);
  expect(adoptedUi.elements.layout.props.gap).toBe(28);
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  const undone = (
    await exportCanvas(page, "refinement-undone.json")
  ).objects.find((value) => value.id === id)!;
  const undoneUi = (undone.data.progressiveUi as UiScreen).ui;
  expect(undoneUi.elements.title.props.text).toBe(
    original.ui.elements.title.props.text,
  );
  expect(undoneUi.elements.description.props.text).toBe(independent);
  expect(undoneUi.elements.layout.props.gap).toBe(
    original.ui.elements.layout.props.gap,
  );
  checks.push({
    test: "unapplied-draft-refinement",
    detail: {
      manualDraftTextPreserved: true,
      generationScope: "layout",
      adoptionScope: "accumulated",
      independentCanonicalEditPreserved: true,
      rejectedOutputKeptInputWithoutReceivedRender: true,
      oneUndo: true,
      modelCalls: 0,
    },
  });
});
