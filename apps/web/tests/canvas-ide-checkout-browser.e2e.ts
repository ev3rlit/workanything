import { expect, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as tcpServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

test("일반 브라우저 checkout: 선택적 패널 열기로 파일 접근하지 않고 기기 bridge 없이 연결 거부", async ({
  page,
}) => {
  const directory = join(TEST_RUN_DIR, "ide-checkout-browser");
  await mkdir(directory, { recursive: true });
  const listener = tcpServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  let web: ViteDevServer | undefined;
  const runtimeRequests: string[] = [],
    errors: string[] = [];
  page.on("request", (request) => {
    if (
      /\/(?:api\/)?(?:runtime|canvases\/[^/]+\/runtime)(?:\/|$)/.test(
        new URL(request.url()).pathname,
      )
    )
      runtimeRequests.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    web = await createServer({
      root: resolve("apps/web"),
      cacheDir: join(directory, "vite-cache"),
      server: {
        host: "127.0.0.1",
        port,
        strictPort: true,
        hmr: false,
        watch: null,
      },
    });
    await web.listen();
    await page.goto(`http://127.0.0.1:${port}`);
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    await page.locator(".personal-recent-grid button").first().click();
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
    await expect(panel.locator(".ide-checkout-panel")).toHaveCount(0);
    expect(runtimeRequests).toEqual([]);
    await panel
      .getByRole("button", { name: "개인 Git checkout 연결·비교", exact: true })
      .click();
    const checkout = panel.locator(".ide-checkout-panel");
    await expect(checkout.getByRole("status")).toContainText(
      "파일에 접근하지 않았습니다",
    );
    expect(runtimeRequests).toEqual([]);
    await expect(
      checkout.getByRole("button", {
        name: "기기 실행 설정 열기",
        exact: true,
      }),
    ).toHaveCount(0);
    await checkout
      .getByRole("button", { name: "기기 owner 확인·연결", exact: true })
      .click();
    await expect(checkout.getByRole("alert")).toContainText(
      "데스크톱 앱에서 기기를 연결하세요",
    );
    await expect(
      checkout.getByLabel("checkout 상대 파일 경로", { exact: true }),
    ).toHaveCount(0);
    expect(runtimeRequests).toEqual([]);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: join(directory, "browser-device-required.png"),
    });
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          completedAt: new Date().toISOString(),
          browser: page.context().browser()?.version(),
          runtimeRequests,
          errors,
          scope:
            "fresh ordinary Chromium browser and actual application UI; no desktop bridge, no file/network fallback",
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await web?.close();
  }
});
