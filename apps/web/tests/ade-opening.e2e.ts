import { expect, test } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { attemptArtifact } from "./artifacts";
import { writeFile } from "node:fs/promises";

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 740],
]) {
  test(
    "처음 열 때 기획서·표·에이전트·실행 화면을 동시에 볼 수 있다 · " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await openPersonalProject(page);
      const name = "달빛 정원 · 게임 개발";
      await page.getByRole("button", { name: "템플릿…", exact: true }).click();
      await page
        .getByRole("button", { name: name + "로 시작", exact: true })
        .click();
      const surface = page.getByTestId("canvas-surface");
      await expect(surface).toBeVisible();
      const selected = surface.locator(
        '[data-ade="game"], [data-ade="agent"], .object-markdown, .object-table',
      );
      await expect(selected).toHaveCount(4);
      await expect(
        page.locator('[data-tool="game"] canvas').first(),
      ).toBeVisible();
      const bounds = async () =>
        selected.evaluateAll((items) =>
          items.map((item) => {
            const { x, y, width, height, bottom, right } =
              item.getBoundingClientRect();
            const canvas = item
              .closest(".canvas-surface")!
              .getBoundingClientRect();
            const clear = [
              [x + 8, y + 8],
              [right - 8, y + 8],
              [x + 8, bottom - 8],
              [right - 8, bottom - 8],
              [x + width / 2, y + height / 2],
            ].every(([u, v]) => item.contains(document.elementFromPoint(u, v)));
            return {
              name: item.ariaLabel,
              x,
              y,
              width,
              height,
              clear,
              inside:
                x >= canvas.left &&
                y >= canvas.top &&
                bottom <= canvas.bottom &&
                right <= canvas.right,
            };
          }),
        );
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      const opened = await bounds();
      await page.screenshot({
        path: attemptArtifact("opening-" + width + ".png"),
      });
      await writeFile(
        attemptArtifact("opening-" + width + ".json"),
        JSON.stringify(opened),
      );
      expect(opened.filter((o) => !o.inside || !o.clear)).toEqual([]);
      await expect(surface.locator('[data-tool="game"]')).toHaveAttribute(
        "data-zoom",
        "preview",
      );
      const preview = surface.locator(".object-table .object-body");
      await expect(preview.locator("button,input,select")).toHaveCount(0);
      const price = preview.getByRole("cell", { name: "1.85", exact: true });
      await expect(price).toBeInViewport();
      await expect(
        preview.getByRole("columnheader", { name: "speed" }),
      ).toBeVisible();
      expect(
        await preview
          .locator("td,th")
          .evaluateAll((cells) =>
            cells.every((cell) => cell.clientWidth >= cell.scrollWidth),
          ),
      ).toBe(true);
      if (width === 1440 || width === 390) {
        const agent = surface.locator('[data-ade="agent"]'),
          panel = agent.locator(".ade");
        const camera = surface.locator(".canvas-world");
        const start = await camera.getAttribute("style");
        const center = await agent.boundingBox();
        await agent.dblclick();
        await expect(panel).toHaveAttribute(
          "data-zoom",
          width === 1440 ? "edit" : "full",
        );
        await expect(panel.getByLabel("목표", { exact: true })).toBeFocused();
        await page.screenshot({
          path: attemptArtifact("agent-open-" + width + ".png"),
        });
        if (width === 1440) {
          await expect(agent).toBeInViewport({ ratio: 0.99 });
          expect((await agent.boundingBox())!.height).toBeGreaterThan(
            center!.height * 1.8,
          );
          await panel
            .getByRole("button", { name: "전체 화면", exact: true })
            .click();
          await expect(panel).toHaveAttribute("data-zoom", "full");
          await page.keyboard.press("Escape");
          await expect(panel).toHaveAttribute("data-zoom", "edit");
        }
        await page.keyboard.press("Escape");
        await expect(panel).toHaveAttribute("data-zoom", "preview");
        await expect.poll(() => agent.boundingBox()).toEqual(center);
        await expect(camera).toHaveAttribute("style", start!);
        await expect(surface).toBeFocused();
        await surface.click({ position: { x: 165, y: 16 } });
      }
      if (width === 1024) {
        const find = page
          .getByRole("navigation", { name: "작업 탐색" })
          .getByRole("button", { name: "검색", exact: true });
        await find.click();
        const search = page.getByLabel("캔버스 검색", { exact: true });
        await search.fill("전투 실험실");
        await search.press("ArrowDown");
        const row = page
          .locator(".navigator-object-list .navigator-object")
          .first();
        await expect(row).toBeFocused();
        await row.press("Enter");
        await expect(row).toBeFocused();
        await search.focus();
        await search.press("Enter");
        const simulation = surface.locator('[data-ade="simulation"].selected');
        await expect(simulation).toBeInViewport({ ratio: 0.99 });
        await expect(surface).toBeFocused();
        const original = await simulation.evaluate((el) =>
          el.getAttribute("style"),
        );
        await page.keyboard.press("Enter");
        await expect(simulation.locator(".ade")).toHaveAttribute(
          "data-zoom",
          "edit",
        );
        await expect(simulation).toBeInViewport({ ratio: 0.99 });
        await expect(simulation.locator(".resize-handle")).toHaveCount(0);
        await page.screenshot({ path: attemptArtifact("simulation-open.png") });
        await page.keyboard.press("Escape");
        await expect(simulation.locator(".ade")).toHaveAttribute(
          "data-zoom",
          "preview",
        );
        await expect(simulation).toHaveAttribute("style", original!);
        await expect(simulation.locator(".resize-handle")).toBeVisible();
      }
      if (width === 1440) {
        await preview.getByRole("cell", { name: "1200", exact: true }).click();
        const hp = preview.getByLabel(/^셀 /).nth(1);
        await expect(hp).toBeFocused();
        await expect(preview.getByLabel("표 검색")).toBeVisible();
        await expect(
          preview.getByRole("button", { name: "CSV 내보내기" }),
        ).toBeVisible();
        await hp.fill("1330");
        await hp.press("Escape");
        await expect(
          preview.getByRole("cell", { name: "1330", exact: true }),
        ).toBeVisible();
        await surface.click({ position: { x: 190, y: 24 } });
        await page.keyboard.press("Control+z");
        await expect(
          preview.getByRole("cell", { name: "1200", exact: true }),
        ).toBeVisible();
        await page.getByRole("button", { name: "확대", exact: true }).click();
        await expect.poll(bounds).not.toEqual(opened);
        const moved = await bounds();
        await page
          .getByRole("button", { name: "문서함으로", exact: true })
          .click();
        await page
          .locator(".personal-recent-grid")
          .getByRole("button", { name: new RegExp(name) })
          .click();
        await expect.poll(bounds).toEqual(moved);
      }
    },
  );
}
