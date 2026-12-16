import { openPersonalProject } from "./personal-project";
import { expect, test } from "@playwright/test";
import { createServer } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

test("영역 선택 사각형은 캔버스 이동·확대·패널 offset에서도 드래그 포인터와 일치한다", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const server = await createServer({
    root,
    cacheDir: resolve(TEST_RUN_DIR, "marquee-vite-cache"),
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      hmr: false,
      watch: null,
    },
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await server.listen();
    await page.goto(server.resolvedUrls!.local[0], {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await openPersonalProject(page);
    const fixture = await page.evaluate(async () => {
      const load = (path: string) => import(path);
      const [store, documents, canvas] = await Promise.all([
        load("/src/personalStore.ts"),
        load("/src/document.ts"),
        load("/src/CanvasView.tsx"),
      ]);
      const workspace = await store.ensurePersonalWorkspace();
      const target = workspace.canvases[0];
      const session = new documents.DocumentSession(
        target.id,
        await store.personalAuth(),
      );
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
      const inside = canvas.createObject("sticky", 250, 200, 0);
      Object.assign(inside, { width: 120, height: 80, text: "선택 대상" });
      // Keep the control on screen after opening the project panel at 144%.
      // At x=680 the view culls the second item before we can inspect it.
      const outside = canvas.createObject("sticky", 454, 324, 1);
      Object.assign(outside, { width: 120, height: 80, text: "선택 영역 밖" });
      session.add(inside);
      session.add(outside);
      await session.flushLocal();
      session.destroy();
      return { title: target.title, inside: inside.id, outside: outside.id };
    });
    await page.reload();
    await openPersonalProject(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: fixture.title, exact: true })
      .click();
    const surface = page.getByTestId("canvas-surface");
    const inside = page.locator(`[data-object-id="${fixture.inside}"]`);
    const outside = page.locator(`[data-object-id="${fixture.outside}"]`);
    const outsideSelected = page.locator(
      `[data-object-id="${fixture.outside}"].selected`,
    );
    const marquee = surface.locator(".selection-marquee");
    const drag = async (name: string, reverse = false) => {
      await expect(outside).toBeInViewport();
      await surface.focus();
      await page.keyboard.press("Escape");
      const bounds = await inside.boundingBox();
      if (!bounds) throw Error("선택 대상이 표시되지 않았습니다");
      const a = { x: bounds.x - 24, y: bounds.y - 24 };
      const b = {
        x: bounds.x + bounds.width + 24,
        y: bounds.y + bounds.height + 24,
      };
      const [start, end] = reverse ? [b, a] : [a, b];
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      try {
        await page.mouse.move(end.x, end.y, { steps: 6 });
        await expect(marquee).toBeVisible();
        const box = await marquee.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeCloseTo(a.x, 0);
        expect(box!.y).toBeCloseTo(a.y, 0);
        expect(box!.width).toBeCloseTo(b.x - a.x, 0);
        expect(box!.height).toBeCloseTo(b.y - a.y, 0);
        await expect(inside).toHaveClass(/selected/);
        await expect(outsideSelected).toHaveCount(0);
        await page.screenshot({ path: artifactPath(`marquee-${name}.png`) });
      } finally {
        await page.mouse.up();
      }
      await expect(marquee).toHaveCount(0);
      await expect(inside).toHaveClass(/selected/);
    };

    await drag("default");
    await page.getByRole("button", { name: "확대", exact: true }).click();
    await page.getByRole("button", { name: "확대", exact: true }).click();
    await expect(page.locator(".zoom-value")).toHaveText("144%");
    await page
      .getByRole("button", { name: "캔버스 이동", exact: true })
      .click();
    const viewport = await surface.boundingBox();
    if (!viewport) throw Error("캔버스가 표시되지 않았습니다");
    await page.mouse.move(viewport.x + 1100, viewport.y + 700);
    await page.mouse.down();
    await page.mouse.move(viewport.x + 1170, viewport.y + 745, { steps: 5 });
    await page.mouse.up();
    await page.getByRole("button", { name: "선택", exact: true }).click();
    await page
      .getByRole("button", { name: "프로젝트 패널 열기/닫기", exact: true })
      .click();
    await drag("pan-zoom-panel", true);
    for (let i = 0; i < 5; i++)
      await page.getByRole("button", { name: "축소", exact: true }).click();
    await expect(page.locator(".zoom-value")).toHaveText("58%");
    await drag("zoom-out-panel");
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});
