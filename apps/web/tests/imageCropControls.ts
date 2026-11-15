import { expect, type Page } from "@playwright/test";

export async function openImageCrop(page: Page) {
  await page
    .locator(".image-review-panel:visible")
    .getByRole("button", { name: "이미지에서 자르기", exact: true })
    .click();
  const editor = page.getByRole("region", {
    name: "이미지 자르기",
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expect
    .poll(() =>
      editor
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(() =>
      editor.evaluate((node) => Boolean(node.closest(".canvas-object"))),
    )
    .toBe(true);
  return editor;
}
export async function cropStage(page: Page) {
  const stage = page
    .getByRole("region", { name: "이미지 자르기", exact: true })
    .locator(".image-crop-stage");
  await expect(stage).toBeVisible();
  return (await stage.boundingBox())!;
}
export async function dragCropHandle(
  page: Page,
  handle: string,
  end: { x: number; y: number },
) {
  const stage = await cropStage(page);
  const box = (await page
    .locator(`.image-crop-handle[data-crop-handle="${handle}"]`)
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    stage.x + stage.width * end.x,
    stage.y + stage.height * end.y,
    { steps: 8 },
  );
  await page.mouse.up();
}
export async function dragCropArea(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const stage = await cropStage(page);
  await page.mouse.move(
    stage.x + stage.width * from.x,
    stage.y + stage.height * from.y,
  );
  await page.mouse.down();
  await page.mouse.move(
    stage.x + stage.width * to.x,
    stage.y + stage.height * to.y,
    { steps: 8 },
  );
  await page.mouse.up();
}

export const cropTools = (page: Page) =>
  page.getByRole("toolbar", { name: "이미지 자르기 도구", exact: true });
