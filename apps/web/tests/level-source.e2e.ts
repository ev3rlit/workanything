import { expect, test, type Locator } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { attemptArtifact } from "./artifacts";
import { readFile } from "node:fs/promises";

const sample = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 18;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(el, 0, 0, 32, 18);
    const data = ctx.getImageData(0, 0, 32, 18).data;
    return [0, 1, 2].map((k) => {
      let sum = 0;
      for (let i = k; i < data.length; i += 4) sum += data[i];
      return Math.round(sum / (32 * 18));
    });
  });
test("천문항 · 에이전트가 고친 원문을 편집기 없이 가져와 오프라인 실행·복원한다", async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 150)));
  await page.goto("/");
  await openPersonalProject(page);
  await expect
    .poll(
      () => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
      { timeout: 35000 },
    )
    .toBe(true);
  await page.context().setOffline(true);
  await button("템플릿…").click();
  await button("레벨 조명 캔버스 만들기").click();
  const levels = page.locator('.canvas-surface:visible [data-ade="solstice"]');
  const view = levels.first(),
    other = levels.nth(1).locator("canvas[data-live]");
  const canvas = view.locator("canvas[data-live]");
  await expect(other).toBeVisible({ timeout: 35000 });
  await expect(canvas).toBeVisible();
  const day = await sample(canvas),
    peer = await sample(other);
  await view.click();
  await expect(button("레벨 소스")).toHaveCount(0);
  const more = () =>
    page
      .getByRole("toolbar", { name: "오브젝트 도구" })
      .getByRole("button", { name: "더 보기", exact: true })
      .click();
  const exportFiles = async () => {
    await more();
    const download = page.waitForEvent("download");
    await button("소스 내려받기").click();
    return JSON.parse(await readFile(await (await download).path(), "utf8"));
  };
  const importFiles = async (source: unknown) => {
    await more();
    const picker = page.waitForEvent("filechooser");
    await button("소스 가져오기").click();
    await (
      await picker
    ).setFiles({
      name: "harbor.source.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(source)),
    });
  };
  const saved = await exportFiles();
  expect(saved.files["renderer.ts"]).toContain("createHarbor");
  expect(saved.files["grade.ts"]).toContain("gl_FragColor");
  saved.files["settings.json"] = "{";
  await importFiles(saved);
  await expect(page.getByRole("alert")).toContainText("settings.json");
  await expect(canvas).toBeVisible();
  saved.files["settings.json"] = JSON.stringify({
    exposure: 0.75,
    saturation: 1.12,
    bloom: 0.23,
    tint: [1, 0.6, 0.4],
  });
  saved.files["scene.ts"] = "export function colorGrade( {";
  await importFiles(saved);
  await expect(page.getByRole("alert")).toContainText("scene.ts");
  await expect(canvas).toBeVisible();
  saved.files["scene.ts"] = `import settings from "./settings.json";

export function colorGrade() {
  if (window.parent === window) throw Error("sandbox");
  return {
    exposure: settings.exposure.toFixed(2),
    saturation: "1.25",
    bloom: "0.22",
    tint: "vec3(0.01, 0.25, 1.0)",
  };
}`;
  await importFiles(saved);
  await expect(view.getByRole("status")).toContainText("수정된 소스");
  await expect(canvas).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("레벨 실행").click();
  await expect
    .poll(async () => (await sample(canvas))[0], { timeout: 30000 })
    .toBeLessThan(day[0] * 0.55);
  expect(await sample(other)).toEqual(peer);
  await page.screenshot({ path: attemptArtifact("level-agent-applied.png") });
  await page.getByRole("slider", { name: "황혼" }).press("End");
  await expect(other).toHaveAttribute("data-dusk", "1");
  await expect(canvas).toHaveAttribute("data-dusk", "0.35");
  await view.click();
  await button("데이터 연결").click();
  await page
    .locator(".ade-wire-menu:popover-open")
    .getByRole("button", { name: /value → dusk · 데이터 전달 허용/ })
    .click();
  await page.keyboard.press("Escape");
  await expect(canvas).toHaveAttribute("data-dusk", "1");
  await expect(page.locator(".editor-header .save-status")).toHaveClass(
    /status-personal/,
  );
  const response = await page.reload({ waitUntil: "domcontentloaded" });
  expect(response?.fromServiceWorker()).toBe(true);
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid .personal-document-name")
    .getByText("레벨 조명", { exact: true })
    .click();
  await expect(view.getByRole("status")).toContainText("수정된 소스");
  await expect(canvas).toHaveCount(0);
  await view.click();
  expect(await exportFiles()).toEqual(saved);
  await button("레벨 실행").click();
  await expect(canvas).toHaveAttribute("data-dusk", "0.35", { timeout: 30000 });
  await button("레벨 정지").click();
  await expect(canvas).toHaveCount(0);
  await button("레벨 실행").click();
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await more();
  await button("기본 소스로 되돌리기").click();
  await expect(canvas).toHaveAttribute("data-dusk", "1", { timeout: 30000 });
  await button("실행 취소").click();
  await expect(canvas).toHaveCount(0);
  await expect(view.getByRole("status")).toContainText("수정된 소스");
  await levels.nth(1).click();
  await importFiles(saved);
  await expect(other).toHaveCount(0);
  await button("레벨 실행").click();
  await expect(other).toHaveAttribute("data-dusk", "0.35", { timeout: 30000 });
  expect((await sample(other))[0]).toBeLessThan(peer[0] * 0.55);
  await expect(canvas).toHaveCount(0);
  await page.context().setOffline(false);
  expect(errors).toEqual([]);
});
