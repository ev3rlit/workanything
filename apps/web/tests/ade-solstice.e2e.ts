import { expect, test, type Page } from "@playwright/test";
import { startPersonalCanvas, openPersonalProject } from "./personal-project";
import { attemptArtifact } from "./artifacts";

const surface = (page: Page) => page.locator('[data-ade="solstice"]:visible');
async function insert(page: Page) {
  await startPersonalCanvas(page);
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByLabel("추가할 오브젝트 검색").fill("C++ 3D");
  await page
    .getByRole("button", { name: "천문항 · 3D 레벨", exact: true })
    .click();
  await expect(surface(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.click(140, 140);
}
test("브라우저는 Metal을 가장하지 않고 오프라인에서도 같은 장면을 보여 준다", async ({
  page,
  context,
}) => {
  await insert(page);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker?.controller), {
      timeout: 30000,
    })
    .toBe(true);
  const title = (
    await page.locator(".canvas-title:visible").innerText()
  ).trim();
  const poster = surface(page).locator("img");
  const checkPoster = async () => {
    // The project tile can overlap the scene after navigation. Leave it
    // before checking idle chrome, then check the scene itself on hover.
    await page.mouse.move(140, 140);
    expect(
      await page.evaluate(() => window.workanythingSolstice),
    ).toBeUndefined();
    const photo = await poster.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      return [el.naturalWidth, el.naturalHeight];
    });
    expect(photo).toEqual([1600, 900]);
    await expect(surface(page).locator("[data-live]")).toHaveCount(0);
    await expect(surface(page).getByRole("status")).toHaveCount(0);
    await expect(surface(page).getByRole("button")).toHaveCount(0);
    return poster.getAttribute("src");
  };
  const src = await checkPoster();
  await expect(page.locator(".editor-header .save-status")).toHaveClass(
    /status-personal/,
  );
  await context.setOffline(true);
  const response = await page.reload({ waitUntil: "domcontentloaded" });
  expect(response?.fromServiceWorker()).toBe(true);
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid button")
    .filter({ hasText: title })
    .first()
    .click();
  expect(await checkPoster()).toEqual(src);
  await page.screenshot({ path: attemptArtifact("solstice-offline.png") });
  await surface(page).hover();
  await expect(surface(page).locator(".solstice-level button")).toHaveCount(0);
  await surface(page).dblclick();
  await expect(surface(page).getByRole("status")).toContainText("macOS");
  await page.keyboard.press("Escape");
  await expect(surface(page).getByRole("status")).toHaveCount(0);
});

test("렌더링 실패는 한 번만 재시도하고 재진입 시 복구한다", async ({
  page,
}) => {
  // Simulate interrupted hardware only for this failure-state test.
  // Native submission, pixels and resource lifetime are tested in Electron.
  await page.addInitScript(() => {
    let calls = 0;
    window.workanythingSolstice = {
      async draw(id, width, view) {
        document.documentElement.dataset.attempts = String(++calls);
        if (!document.documentElement.dataset.recovered)
          throw new Error("interrupted");
        return { eye: view.slice(0, 3), gpuMs: 0 };
      },
      dispose() {},
    };
  });
  await insert(page);
  const alert = surface(page).getByRole("alert");
  await expect(alert).toContainText("렌더링이 중단");
  await page.waitForTimeout(900);
  await expect(page.locator("html")).toHaveAttribute("data-attempts", "2");
  await expect(surface(page).locator("canvas[data-live]")).toHaveCount(0);
  await page.evaluate(() => {
    document.documentElement.dataset.recovered = "yes";
  });
  await surface(page).dblclick();
  await expect(surface(page).locator("canvas[data-live]")).toHaveCount(1);
  await expect(alert).toHaveCount(0);
});
