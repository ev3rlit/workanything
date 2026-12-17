import { expect, test } from "@playwright/test";
import { packageHarbor } from "../../../packages/harbor-plugin/build.mjs";
import { openPersonalProject, startPersonalCanvas } from "./personal-project";
import { attemptArtifact } from "./artifacts";

test("천문항 II 개인 확장 설치와 카메라, 황혼 입력 허용과 철회", async ({
  page,
}) => {
  test.setTimeout(120000);
  const pkg = await packageHarbor();
  expect(pkg.permissions).toEqual(["document.read"]);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startPersonalCanvas(page);
  await expect(button("오브젝트 더 보기")).toBeVisible();
  const title = await page.locator(".editor-header .canvas-title").innerText();
  if (!(await button("개인 확장").isVisible()))
    await button("프로젝트 패널 열기/닫기").click();
  await button("개인 확장").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("확장 패키지 파일").setInputFiles({
    name: "harbor.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(pkg)),
  });
  await expect
    .poll(() =>
      dialog
        .getByLabel("확장 manifest JSON")
        .evaluate((el) =>
          (el as HTMLTextAreaElement).value.includes("org.workanything.harbor"),
        ),
    )
    .toBe(true);
  await button("확장 등록").click();
  await expect(dialog).toContainText(pkg.id);
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  if (await button("개인 확장").isVisible())
    await button("프로젝트 패널 열기/닫기").click();
  await button("오브젝트 더 보기").click();
  await page.getByLabel("추가할 오브젝트 검색").fill(pkg.title);
  await button(pkg.title).click();
  const card = page.getByTestId("object-plugin:" + pkg.id);
  const frame = card.frameLocator("iframe").frameLocator("#renderer");
  const canvas = frame.locator("canvas[data-live]");
  const pixels = () =>
    canvas.evaluate((el: HTMLCanvasElement) => {
      const small = document.createElement("canvas");
      small.width = 12;
      small.height = 8;
      const ctx = small.getContext("2d")!;
      ctx.drawImage(el, 0, 0, 12, 8);
      return Array.from(ctx.getImageData(0, 0, 12, 8).data);
    });
  await expect(canvas).toHaveAttribute("data-dusk", "0.35", { timeout: 30000 });
  await expect
    .poll(() =>
      frame.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth),
    )
    .toBeGreaterThan(0);
  expect(new Set(await pixels()).size).toBeGreaterThan(20);
  await card.dblclick();
  await canvas.click();
  await expect(canvas).toHaveAttribute("width", "1600");
  const original = await pixels();
  await page.keyboard.press("2");
  await expect.poll(pixels).not.toEqual(original);
  await page.keyboard.press("Escape");
  await card.click();
  const plug = page.locator('.ade-plug[data-side="in"]:visible').first();
  const box = (await plug.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 290, box.y + 50, { steps: 14 });
  await page.mouse.up();
  await button("매개변수 추가 · 황혼").click();
  const slider = page.getByRole("slider", { name: "황혼", exact: true });
  await slider.press("End");
  await expect(slider).toHaveValue("1");
  await expect(canvas).toHaveAttribute("data-dusk", "0.35");
  const change = async (name: RegExp) => {
    await card.click();
    await button("데이터 연결").click();
    await page
      .locator(".ade-wire-menu:popover-open")
      .getByRole("button", { name })
      .click();
    await page.keyboard.press("Escape");
  };
  await change(/value → dusk · 데이터 전달 허용/);
  await expect(canvas).toHaveAttribute("data-dusk", "1");
  await page.screenshot({ path: attemptArtifact("harbor-plugin.png") });
  await change(/value → dusk · 허용 취소/);
  await expect(canvas).toHaveAttribute("data-dusk", "0.35");
  await change(/value → dusk · 데이터 전달 허용/);
  await expect(canvas).toHaveAttribute("data-dusk", "1");
  await expect(page.locator(".editor-header .save-status")).toHaveClass(
    /status-personal/,
  );
  await expect
    .poll(
      () => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
      { timeout: 35000 },
    )
    .toBe(true);
  await page.context().setOffline(true);
  try {
    const response = await page.reload({ waitUntil: "domcontentloaded" });
    expect(response?.fromServiceWorker()).toBe(true);
    await openPersonalProject(page);
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: title, exact: true })
      .click();
    await expect(slider).toHaveValue("1");
    // Only the connection was saved. The new session needs a fresh grant.
    await expect(canvas).toHaveAttribute("data-dusk", "0.35");
    await change(/value → dusk · 데이터 전달 허용/);
    await expect(canvas).toHaveAttribute("data-dusk", "1");
    if (!(await button("개인 확장").isVisible()))
      await button("프로젝트 패널 열기/닫기").click();
    await button("개인 확장").click();
    await button("비활성화 " + pkg.packageVersion).click();
    await expect(card.getByLabel("보존한 확장 데이터")).toContainText(
      "overlook",
    );
    await expect(card.locator("iframe")).toHaveCount(0);
    await button("활성화 " + pkg.packageVersion).click();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(canvas).toHaveAttribute("data-dusk", "0.35");
  } finally {
    await page.context().setOffline(false);
  }
});
