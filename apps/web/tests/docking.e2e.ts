import { expect, test, type Page } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { createServer, type ViteDevServer } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { artifactPath } from "./artifacts";

async function layout(page: Page, name: "한 영역" | "4분할") {
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page
    .getByRole("region", { name: "보기", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
}
async function nameNote(page: Page, name: string) {
  const body = page.locator(
    ".dock-canvas-slot[data-active=true] .canvas-object.selected [contenteditable=true]",
  );
  await expect(body).toBeVisible({ timeout: 3500 });
  await body.press("Escape");
  const field = page.getByLabel("오브젝트 이름", { exact: true });
  if (!(await field.isVisible()))
    await page
      .locator(".dock-canvas-slot[data-active=true]")
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click({ timeout: 5500 });
  await field.fill(name);
  await expect(
    page.locator(`.canvas-object[aria-label="${name}"]`),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page
    .getByRole("button", { name: "캔버스에 집중", exact: true })
    .click();
}
let server: ViteDevServer;
let origin: string;
test.beforeAll(async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  server = await createServer({
    root,
    configFile: resolve(root, "vite.config.ts"),
    server: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === "string")
    throw Error("테스트 웹 포트가 없습니다");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async ({ browser }) => {
  await server?.close();
  const repository = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../..",
  );
  const sourceFiles = [
    "apps/web/src/DockWorkspace.tsx",
    "apps/web/src/docking.ts",
    "apps/web/src/docking.css",
    "apps/web/src/App.tsx",
    "apps/web/src/PersonalWorkspace.tsx",
    "apps/web/src/CanvasView.tsx",
    "apps/web/tests/docking.e2e.ts",
    "apps/web/package.json",
    "package-lock.json",
  ];
  const source = Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(resolve(repository, path)))
          .digest("hex"),
      ]),
    ),
  );
  await writeFile(
    artifactPath("docking-source.json"),
    JSON.stringify(
      {
        recordedAt: new Date().toISOString(),
        gitHead: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: repository,
          encoding: "utf8",
        }).trim(),
        source,
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        chromium: browser.version(),
        origin,
        storage: "new Playwright context / personal IndexedDB",
        viewports: ["1440x1000", "800x900"],
        fixture: { canvases: 4, stickyObjects: 2 },
      },
      null,
      2,
    ) + "\n",
    { encoding: "utf8", flag: "wx" },
  );
});

test("개인 도킹: 네 캔버스 편집·탭 이동·닫기·재열기·독립 배치 복구", async ({
  page,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await openPersonalProject(page);
  await page.evaluate(async () => {
    const load = (path: string) => import(path);
    const store = await load("/src/personalStore.ts");
    const workspace = await store.ensurePersonalWorkspace();
    await store.renamePersonalCanvas(workspace.canvases[0].id, "도킹 A");
    for (const title of ["도킹 B", "도킹 C", "도킹 D"])
      await store.createPersonalCanvas(workspace.projects[0].id, title);
  });
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "도킹 A", exact: true })
    .click();
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await layout(page, "4분할");
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
  const first = page.locator(".dock-canvas-slot:visible").first();
  expect((await first.boundingBox())!.width).toBeGreaterThan(300);
  await expect(page.locator(".canvas-navigator")).toHaveCount(1);
  const positions = () =>
    page
      .locator(".dock-canvas-slot:visible .canvas-surface")
      .evaluateAll((els) =>
        els.map((el) => {
          const rect = el.getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height];
        }),
      );
  const initialBounds = await positions();
  await first
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  expect(await positions()).toEqual(initialBounds);
  await nameNote(page, "A에만 추가됨");
  await expect(first.locator(".object-sticky")).toHaveCount(1);
  await expect(
    page.locator(".dock-canvas-slot:visible .object-sticky"),
  ).toHaveCount(1);
  const aId = await first.getAttribute("data-canvas-id");
  await page
    .locator(".dock-canvas-slot:visible")
    .nth(1)
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await nameNote(page, "B에만 추가됨");
  await expect(
    page.locator(".dock-canvas-slot:visible .object-sticky"),
  ).toHaveCount(2);
  await page
    .locator(".dock-canvas-slot:visible")
    .nth(1)
    .locator(".canvas-surface")
    .click({ position: { x: 50, y: 150 } });
  await page.keyboard.press("Control+z");
  await expect(first.locator(".object-sticky")).toHaveCount(1);
  await expect(
    first.locator('.canvas-object[aria-label="A에만 추가됨"]'),
  ).toHaveCount(1);
  await expect(
    page.locator(
      '.dock-canvas-slot:visible .canvas-object[aria-label="B에만 추가됨"]',
    ),
  ).toHaveCount(0);
  const sourceTab = page
    .locator(".flexlayout__tab_button")
    .filter({ hasText: "도킹 A" });
  const targetTab = page
    .locator(".flexlayout__tab_button")
    .filter({ hasText: "도킹 B" });
  const targetPanel = await targetTab.getAttribute("aria-controls");
  const sourceRect = (await sourceTab.boundingBox())!;
  const targetRect = (await page
    .locator(`[id="${targetPanel}"]`)
    .boundingBox())!;
  await page.mouse.move(
    sourceRect.x + sourceRect.width / 2,
    sourceRect.y + sourceRect.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    sourceRect.x + sourceRect.width / 2 + 12,
    sourceRect.y + sourceRect.height / 2,
    { steps: 3 },
  );
  await page.mouse.move(
    targetRect.x + targetRect.width / 2,
    targetRect.y + targetRect.height / 2,
    { steps: 12 },
  );
  await page.mouse.move(
    targetRect.x + targetRect.width / 2 + 2,
    targetRect.y + targetRect.height / 2 + 2,
  );
  await page.mouse.up();
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(3);
  await layout(page, "4분할");
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
  const layoutBeforeResize = await page.evaluate(
    () =>
      Object.entries(localStorage).find(
        ([key]) =>
          key.startsWith("workanything.docking.v1.") && key.endsWith(".wide"),
      )![1],
  );
  const splitter = await page
    .locator(".flexlayout__splitter:visible")
    .evaluateAll(
      (nodes) =>
        nodes
          .map((node) => {
            const rect = node.getBoundingClientRect();
            return {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            };
          })
          .filter((rect) => rect.height > 200 && rect.width < 20)
          .sort((a, b) => Math.abs(a.x - 720) - Math.abs(b.x - 720))[0],
    );
  await page.mouse.move(
    splitter.x + splitter.width / 2,
    splitter.y + splitter.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    splitter.x + splitter.width / 2 + 35,
    splitter.y + splitter.height / 2,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.entries(localStorage).find(
            ([key]) =>
              key.startsWith("workanything.docking.v1.") &&
              key.endsWith(".wide"),
          )![1],
      ),
    )
    .not.toBe(layoutBeforeResize);
  await page.screenshot({ path: artifactPath("docking-four-canvases.png") });
  const before = await page.evaluate(() =>
    Object.entries(localStorage).find(
      ([key]) =>
        key.startsWith("workanything.docking.v1.") && key.endsWith(".wide"),
    ),
  );
  expect(before).toBeTruthy();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.locator(".dock-workspace")).toHaveClass(/dock-compact/);
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(1);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), before![0]),
  ).toBe(before![1]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "도킹 A", exact: true })
    .click();
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
  await expect(
    page.locator(`[data-canvas-id="${aId}"] .object-sticky`),
  ).toHaveCount(1);
  await layout(page, "한 영역");
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(1);
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByText("탭·패널 배치", { exact: true }).click();
  await page.getByRole("button", { name: "활성 탭 닫기", exact: true }).click();
  await page.getByLabel("캔버스 열기", { exact: true }).selectOption(aId!);
  await expect(
    page.locator(`[data-canvas-id="${aId}"] .object-sticky:visible`),
  ).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("손상된 개인 배치를 복구해도 문서와 원래 배치 복구본을 보존한다", async ({
  page,
}) => {
  await page.goto(origin);
  await openPersonalProject(page);
  const key = await page.evaluate(async () => {
    const load = (path: string) => import(path);
    const store = await load("/src/personalStore.ts");
    const api = await load("/src/api.ts");
    const auth = await store.personalAuth();
    const key = `workanything.docking.v1.${api.authScope(auth)}.wide`;
    localStorage.setItem(key, "{broken-layout");
    return key;
  });
  await page.locator(".personal-recent-grid button").first().click();
  await expect(page.locator(".dock-notice")).toContainText("개인 배치가 손상");
  await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(1);
  expect(
    await page.evaluate((key) => localStorage.getItem(`${key}.recovery`), key),
  ).toBe("{broken-layout");
  await page
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await nameNote(page, "배치와 독립된 문서");
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await page.reload();
  await openPersonalProject(page);
  await page.locator(".personal-recent-grid button").first().click();
  await expect(
    page.locator('.canvas-object[aria-label="배치와 독립된 문서"]'),
  ).toBeVisible();
});
