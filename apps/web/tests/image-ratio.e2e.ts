import { expect, test, type Locator, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";
import {
  cropTools,
  openImageCrop,
  dragCropHandle,
  dragCropArea,
  cropStage,
} from "./imageCropControls";
test.use({ actionTimeout: 10000 });

async function imageFile(page: Page, width: number, height: number) {
  const png = await page.evaluate(
    ({ width, height }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#194fb0";
      ctx.fillRect(0, 0, width / 2, height);
      ctx.fillStyle = "#edab24";
      ctx.fillRect(width / 2, 0, width / 2, height);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    { width, height },
  );
  return {
    name: "ratio.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  };
}
async function ratio(object: Locator, expected: number) {
  await expect
    .poll(async () => {
      const box = await object.boundingBox();
      return box ? Math.abs(box.width / box.height - expected) : 100;
    })
    .toBeLessThan(0.01);
}

test("이미지 원본 비율·리사이즈·가상 자르기·undo·재열기", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "개인 작업 이 기기", exact: true })
    .click();
  await page
    .locator(".personal-home-section-heading")
    .getByRole("button", { name: "새 캔버스", exact: true })
    .click();
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "이미지", exact: true }).click();
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  await page
    .getByLabel("미디어 파일 첨부", { exact: true })
    .setInputFiles(await imageFile(page, 400, 200));
  const object = page.locator(".canvas-object.object-image");
  const original = object.locator("img[data-image-original]");
  await expect(original).toBeVisible();
  await ratio(object, 2);
  await expect(object).toHaveCSS("border-top-width", "0px");
  const source = await original.getAttribute("data-image-source");
  await object.screenshot({ path: artifactPath("image-original-ratio.png") });

  const before = (await object.boundingBox())!;
  const handle = (await object.locator(".resize-handle").boundingBox())!;
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handle.x + 75, handle.y + 10, { steps: 8 });
  await page.mouse.up();
  await ratio(object, 2);
  expect((await object.boundingBox())!.width).toBeGreaterThan(
    before.width + 40,
  );
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();

  const editor = await openImageCrop(page);
  await expect(editor.getByRole("spinbutton")).toHaveCount(0);
  await dragCropHandle(page, "e", { x: 0.5, y: 0.5 });
  await ratio(object, 2);
  const chosen = (await editor
    .getByRole("group", { name: "자르기 영역", exact: true })
    .boundingBox())!;
  await page.screenshot({ path: artifactPath("image-drag-crop-editor.png") });
  await cropTools(page)
    .getByRole("button", { name: "적용", exact: true })
    .click();
  await ratio(object, 1);
  const applied = (await object.boundingBox())!;
  for (const key of ["x", "y", "width", "height"] as const)
    expect(applied[key]).toBeCloseTo(chosen[key], 0);
  await expect(original).toHaveAttribute("data-image-source", source!);
  await object.screenshot({ path: artifactPath("image-virtual-crop.png") });
  const surface = page.getByRole("region", {
    name: "편집 캔버스",
    exact: true,
  });
  await object.click();
  await page
    .getByRole("toolbar", { name: "선택 오브젝트 도구" })
    .getByRole("button", { name: "이미지에서 자르기", exact: true })
    .click();
  await expect(editor).toBeVisible();
  await dragCropArea(page, { x: 0.8, y: 0.1 }, { x: 0.55, y: 0.8 });
  await dragCropArea(page, { x: 0.65, y: 0.45 }, { x: 0.75, y: 0.55 });
  const selection = editor.getByRole("group", {
    name: "자르기 영역",
    exact: true,
  });
  const left = await selection.evaluate((node) =>
    Number.parseFloat(node.style.left),
  );
  expect(left).toBeCloseTo(65, 0);
  await selection.press("ArrowLeft");
  expect(
    await selection.evaluate((node) => Number.parseFloat(node.style.left)),
  ).toBeLessThan(left);
  await dragCropHandle(page, "se", { x: 2, y: 2 });
  const stage = await cropStage(page),
    selectedBox = (await selection.boundingBox())!;
  expect(selectedBox.x + selectedBox.width).toBeLessThanOrEqual(
    stage.x + stage.width + 1,
  );
  await cropTools(page)
    .getByRole("button", { name: "취소", exact: true })
    .click();
  await ratio(object, 1);
  await openImageCrop(page);
  await dragCropHandle(page, "w", { x: 0.2, y: 0.5 });
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await ratio(object, 1);
  await surface.press("ControlOrMeta+z");
  await ratio(object, 2);
  await surface.press("ControlOrMeta+Shift+z");
  await ratio(object, 1);
  await page
    .getByRole("button", { name: "원본 전체 보기로 복원", exact: true })
    .click();
  await ratio(object, 2);

  await page
    .getByLabel("미디어 파일 첨부", { exact: true })
    .setInputFiles(await imageFile(page, 200, 400));
  await ratio(object, 0.5);
  await object.screenshot({ path: artifactPath("image-portrait-ratio.png") });
  await openImageCrop(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const collapse = page.getByRole("button", {
    name: "사이드바 접기",
    exact: true,
  });
  if (await collapse.isVisible()) await collapse.click();
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  const touchStage = await cropStage(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (x: number, y: number) => [
    {
      x: touchStage.x + touchStage.width * x,
      y: touchStage.y + touchStage.height * y,
    },
  ];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touch(0.1, 0.1),
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: touch(0.9, 0.9),
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(
      async () =>
        (await editor
          .getByRole("group", { name: "자르기 영역", exact: true })
          .boundingBox())!.width / touchStage.width,
    )
    .toBeCloseTo(0.8, 2);
  await page.screenshot({
    path: artifactPath("image-touch-crop-editor.png"),
  });
  await cropTools(page)
    .getByRole("button", { name: "취소", exact: true })
    .click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await surface.press("ControlOrMeta+z");
  await ratio(object, 2);
  await expect(original).toHaveAttribute("data-image-source", source!);
  await surface.press("ControlOrMeta+Shift+z");
  await ratio(object, 0.5);
  await expect(page.locator(".save-status")).toContainText("이 기기에 저장됨");
  const title = await page
    .getByTitle("캔버스 이름 변경", { exact: true })
    .innerText();
  await page.reload();
  await page
    .getByRole("button", { name: "개인 작업 이 기기", exact: true })
    .click();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: title, exact: true })
    .click();
  await ratio(page.locator(".canvas-object.object-image"), 0.5);
});
