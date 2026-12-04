import { test, expect } from "@playwright/test";

test("개인 프로젝트에서 VFX 입력과 배치 이동을 분리하고 다른 캔버스에서 등록 화면을 꺼낸다", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".local-project-home .project-file-open").first().click();
  const newCanvas = () =>
    page
      .locator(".personal-home-section-heading")
      .getByRole("button", { name: "새 캔버스", exact: true })
      .click();
  await newCanvas();
  const library = page.getByRole("region", { name: "웹 화면 목록" });
  const openLibrary = async () => {
    await expect(page.getByTestId("canvas-surface")).toBeVisible();
    if (!(await library.isVisible()))
      await page.getByRole("button", { name: "웹 화면", exact: true }).click();
  };
  await openLibrary();
  await library
    .getByRole("button", { name: "VFX · 입자 소용돌이", exact: true })
    .click();
  const object = page.locator('[data-web-screen="builtin-vfx"]');
  const demo = object
    .frameLocator(".ws-surface > iframe")
    .frameLocator("#renderer");
  const count = demo.getByRole("slider", { name: /입자 수/ });
  await count.focus();
  await count.press("End");
  await expect(count).toHaveValue("240");
  await expect(demo.locator("#count-value")).toHaveText("240");
  await count.press("Escape");
  await expect(page.getByTestId("canvas-surface")).toBeFocused();
  const pos = () => object.evaluate((el) => (el as HTMLElement).style.left);
  const before = await pos();
  const grip = object.getByRole("button", { name: /이동$/ });
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 60,
    box.y + box.height / 2 + 32,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect.poll(pos).not.toBe(before);
  await expect(count).toHaveValue("240");
  await object.getByRole("button", { name: "화면 고정" }).click();
  await expect(object.getByRole("button", { name: "화면 고정" })).toBeEnabled();
  await object.getByRole("button", { name: "연결 닫기" }).click();
  await expect(object.locator("iframe")).toHaveCount(0);
  await expect(
    object.getByRole("img", {
      name: "VFX · 입자 소용돌이 고정 화면",
      exact: true,
    }),
  ).toBeVisible();
  await library.getByRole("button", { name: "새 화면 연결" }).click();
  await library.getByLabel("화면 이름").fill("내 VFX");
  await library
    .getByLabel("이 기기의 URL")
    .fill("http://localhost:45917/vfx.html");
  await library.getByRole("button", { name: "연결 저장" }).click();
  const urlObject = page.locator(
    '[data-web-screen]:not([data-web-screen="builtin-vfx"])',
  );
  const id = await urlObject.getAttribute("data-web-screen");
  await page
    .getByRole("button", { name: "문서함으로", exact: true })
    .first()
    .click();
  await newCanvas();
  await openLibrary();
  await library.getByRole("button", { name: "내 VFX", exact: true }).click();
  await expect(urlObject).toHaveAttribute("data-web-screen", id!);
  await expect(page.locator('[data-web-screen="builtin-vfx"]')).toHaveCount(0);
});
