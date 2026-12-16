import { expect, test } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { createServer } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

test("Markdown 표와 긴 코드의 스크롤은 문서 오브젝트에서만 처리한다", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const server = await createServer({
    root,
    cacheDir: resolve(TEST_RUN_DIR, "markdown-vite-cache"),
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
    const origin = server.resolvedUrls!.local[0];
    await page.goto(origin);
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
      const object = canvas.createObject("markdown", 80, 80, 0);
      object.width = 880;
      object.height = 620;
      object.text = [
        "# 용어집 · 재시작과 화면",
        "",
        "| 용어 | 의미 |",
        "| --- | --- |",
        ...Array.from(
          { length: 40 },
          (_, i) => `| 용어 ${i + 1} | 표의 모든 행이 문서 안에 펼쳐집니다. |`,
        ),
        "",
        "표 다음 문단",
        "",
        "```text",
        ...Array.from(
          { length: 40 },
          (_, i) => `코드 ${i + 1} ${"긴 내용 ".repeat(35)}`,
        ),
        "```",
        "",
        "문서 마지막 문단",
      ].join("\n");
      session.add(object);
      await session.flushLocal();
      session.destroy();
      return { title: target.title, id: object.id };
    });
    await page.reload();
    await openPersonalProject(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: fixture.title, exact: true })
      .click();
    const object = page.locator(`[data-object-id="${fixture.id}"]`);
    await object.dblclick({ position: { x: 100, y: 75 } });
    await expect(object.locator(".object-body")).not.toHaveAttribute("inert");
    const scroller = object.locator(".cm-scroller");
    const table = object.locator(".wa-md-table-wrap");
    await expect(table).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveCount(40);
    const tableSize = await table.evaluate((element) => ({
      height: element.clientHeight,
      contentHeight: element.scrollHeight,
      overflow: getComputedStyle(element).overflowY,
    }));
    expect(tableSize.height).toBeGreaterThan(360);
    expect(tableSize.contentHeight).toBeLessThanOrEqual(tableSize.height + 1);
    expect(tableSize.overflow).toBe("visible");
    await expect
      .poll(() =>
        scroller.evaluate(
          (element) => element.scrollHeight > element.clientHeight,
        ),
      )
      .toBe(true);

    // Wheel over the table must move the document, including its following text.
    await object.screenshot({
      path: artifactPath("markdown-scroll-table.png"),
    });
    const bounds = await scroller.boundingBox();
    if (!bounds) throw Error("문서 스크롤 영역이 표시되지 않았습니다");
    await page.mouse.move(bounds.x + 80, bounds.y + 140);
    await page.mouse.wheel(0, 400);
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    expect(await table.evaluate((element) => element.scrollTop)).toBe(0);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(
      object.getByText("문서 마지막 문단", { exact: true }),
    ).toBeInViewport();
    await expect(object.locator(".wa-md-code-line").last()).toBeInViewport();
    expect(
      await object.locator(".cm-content").evaluate((content) =>
        [...content.querySelectorAll<HTMLElement>("*")]
          .filter((element) => {
            const style = getComputedStyle(element);
            return (
              (["auto", "scroll"].includes(style.overflowY) &&
                element.scrollHeight > element.clientHeight + 1) ||
              (["auto", "scroll"].includes(style.overflowX) &&
                element.scrollWidth > element.clientWidth + 1)
            );
          })
          .map((element) => element.className),
      ),
    ).toEqual([]);
    expect(errors).toEqual([]);
    await object.screenshot({ path: artifactPath("markdown-scroll-end.png") });
  } finally {
    await server.close();
  }
});
