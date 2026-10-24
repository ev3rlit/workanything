import { test, expect, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

const root = resolve("."),
  directory = join(TEST_RUN_DIR, "ide-language-production");
let server: PreviewServer;
async function freePort() {
  const listener = createServer();
  await new Promise<void>((resolve) =>
    listener.listen(0, "127.0.0.1", resolve),
  );
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}
async function workers(page: Page) {
  const connection = await page.context().browser()!.newBrowserCDPSession();
  try {
    const { targetInfos } = await connection.send("Target.getTargets");
    return targetInfos.filter(
      (target: any) =>
        target.type === "worker" && target.url.includes("ideLanguage.worker"),
    );
  } finally {
    await connection.detach();
  }
}
test("production app: opt-in language bundle, real editing/rename undo and cached offline worker", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await mkdir(directory, { recursive: true });
  const marker = await readFile(
      join(root, "apps/web/dist/.workanything-build.json"),
    ),
    build = JSON.parse(marker.toString()),
    buildSha256 = createHash("sha256").update(marker).digest("hex");
  const errors: string[] = [],
    requests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  try {
    server = await preview({
      root: join(root, "apps/web"),
      preview: { host: "127.0.0.1", port: await freePort(), strictPort: true },
    });
    const origin = server.resolvedUrls!.local[0].replace(/\/$/, "");
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    await page.locator(".personal-recent-grid button").first().click();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const canvas = page.locator('.dock-canvas-slot[data-active="true"]');
    await canvas
      .getByRole("button", { name: "프로젝트 파일 추가", exact: true })
      .click();
    await canvas
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    const panel = canvas
      .getByTestId("object-ide-project")
      .locator(".canvas-ide-panel");
    await expect(panel).toBeVisible();
    const helper =
        "export function increment(value: number) { return value + 1; }\n",
      main =
        "import {increment} from './helper.js';\nconst bad: string = 123;\nconst value = increment(2);\nconst label='hello';\nlabel.toU";
    const add = async (path: string, text: string) => {
      await panel.getByLabel("프로젝트 파일 경로", { exact: true }).fill(path);
      await panel.getByRole("button", { name: "새 파일", exact: true }).click();
      await panel.getByLabel(`${path} 파일 원문`, { exact: true }).fill(text);
    };
    await add("src/helper.ts", helper);
    await add("src/main.ts", main);
    expect(await workers(page)).toHaveLength(0);
    expect(
      requests.filter((url) => url.includes("ideLanguage.worker")),
    ).toHaveLength(0);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => resolve(),
            { once: true },
          ),
        );
    });
    await panel
      .getByRole("button", { name: "언어 도구 켜기", exact: true })
      .click();
    const source = panel.getByLabel("src/main.ts 파일 원문", { exact: true });
    await source.focus();
    await source.press("ControlOrMeta+End");
    await source.press("Control+Space");
    await expect(
      page.getByRole("option", { name: /toUpperCase/ }),
    ).toBeVisible();
    await page.getByRole("option", { name: /toUpperCase/ }).click();
    await expect(source).toContainText("label.toUpperCase");
    await panel
      .getByRole("button", { name: "진단 새로고침", exact: true })
      .click();
    await expect(panel.locator(".ide-language-results")).toContainText(
      "TS2322",
    );
    await panel.locator('.ide-file-list button[title="src/helper.ts"]').click();
    const declaration = panel.getByLabel("src/helper.ts 파일 원문", {
      exact: true,
    });
    await declaration.focus();
    await declaration.press("ControlOrMeta+Home");
    for (let index = 0; index < "export function ".length; index++)
      await declaration.press("ArrowRight");
    await panel.getByLabel("src/helper.ts 새 식별자 이름").fill("increase");
    await panel
      .getByRole("button", { name: "이름 변경 검토", exact: true })
      .click();
    await expect(
      panel.getByRole("button", { name: "검토한 이름 변경 적용", exact: true }),
    ).toBeEnabled();
    const tools = panel.locator(".ide-language-tools");
    await tools.hover();
    await page.mouse.wheel(0, 600);
    const languageLayout = await tools.evaluate((element) => {
      const parent = element.parentElement!,
        a = element.getBoundingClientRect(),
        b = parent.getBoundingClientRect();
      return {
        toolsHeight: a.height,
        workbenchHeight: b.height,
        toolsBottom: a.bottom,
        workbenchBottom: b.bottom,
        outerScroll: parent.scrollTop,
        innerScroll: element.scrollTop,
      };
    });
    expect(languageLayout.toolsBottom).toBeLessThanOrEqual(
      languageLayout.workbenchBottom + 2,
    );
    expect(languageLayout.outerScroll).toBe(0);
    await expect(
      panel.getByRole("button", { name: "검토한 이름 변경 적용", exact: true }),
    ).toBeInViewport();
    await page.screenshot({
      path: join(directory, "rename-review.png"),
      fullPage: true,
    });
    await panel
      .getByRole("button", { name: "검토한 이름 변경 적용", exact: true })
      .click();
    await expect(declaration).toContainText("function increase");
    await declaration.focus();
    await declaration.press("ControlOrMeta+z");
    await expect(declaration).toContainText("function increment");
    await panel.locator('.ide-file-list button[title="src/main.ts"]').click();
    await expect(source).toContainText("increment(2)");
    await expect(source).not.toContainText("increase");
    await panel.getByRole("button", { name: "지금 저장", exact: true }).click();
    await expect(panel.locator(".ide-save-state")).toContainText(
      "이 기기에 저장됨",
    );
    await page.reload();
    if (
      await page
        .getByRole("heading", { name: "개인 작업", exact: true })
        .isVisible()
    )
      await page.locator(".personal-recent-grid button").first().click();
    await expect(canvas.getByTestId("object-ide-project")).toBeVisible();
    expect(await workers(page)).toHaveLength(0);
    await panel.locator('.ide-file-list button[title="src/main.ts"]').click();
    await expect(source).toContainText("label.toUpperCase");
    await context.setOffline(true);
    await panel
      .getByRole("button", { name: "언어 도구 켜기", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "진단 새로고침", exact: true })
      .click();
    await expect(panel.locator(".ide-language-results")).toContainText(
      "TS2322",
    );
    await panel
      .getByRole("button", { name: /TS2322/ })
      .scrollIntoViewIfNeeded();
    await expect(
      panel.getByRole("button", { name: /TS2322/ }),
    ).toBeInViewport();
    await page.screenshot({
      path: join(directory, "offline-worker-diagnostic.png"),
      fullPage: true,
    });
    await panel
      .getByRole("button", { name: "언어 도구 끄기", exact: true })
      .click();
    await expect.poll(() => workers(page)).toHaveLength(0);
    expect(errors).toEqual([]);
    expect(
      requests.filter(
        (url) =>
          !url.startsWith(origin) &&
          !url.startsWith("blob:") &&
          !url.startsWith("data:"),
      ),
    ).toEqual([]);
    expect(
      createHash("sha256")
        .update(
          await readFile(join(root, "apps/web/dist/.workanything-build.json")),
        )
        .digest("hex"),
    ).toBe(buildSha256);
    const workerAssets = Object.entries(build.files).filter(([path]) =>
      /ideLanguage\.worker-.*\.js$/.test(path),
    );
    expect(workerAssets).toHaveLength(1);
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          result: "pass",
          production: true,
          webBuildSha256: buildSha256,
          builtAt: build.builtAt,
          workerAssets,
          languageLayout,
          workerRequests: requests.filter((url) =>
            url.includes("ideLanguage.worker"),
          ),
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          chromium: context.browser()?.version(),
          viewport: page.viewportSize(),
          origin,
          storage:
            "fresh Playwright personal IndexedDB then same-profile reload",
          network:
            "same-host; no artificial latency; Chromium offline after first explicit worker use was cached",
          checks: [
            "full product UI creates real managed files",
            "no compiler worker before opt-in",
            "production semantic completion/diagnostics",
            "cross-file rename review and one undo",
            "saved source reopen",
            "cached compiler worker restart and diagnostics while offline",
          ],
          browserErrors: errors,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.setOffline(false);
    if (server)
      await new Promise<void>((resolve) =>
        server.httpServer.close(() => resolve()),
      );
  }
});
