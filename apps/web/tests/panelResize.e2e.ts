import { test, expect } from "@playwright/test";

test("화면 크기·배율 변경 뒤 데스크톱 패널 선택을 복원한다", async ({
  page,
}) => {
  await page.goto("/");
  const left = page.getByRole("button", {
    name: "프로젝트 패널 열기/닫기",
    exact: true,
  });
  const right = page.getByRole("button", {
    name: "속성 패널 열기/닫기",
    exact: true,
  });
  await expect(left).toBeVisible();
  await expect(left).toHaveAttribute("aria-expanded", "true");
  await expect(right).toHaveAttribute("aria-expanded", "true");
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(left).toHaveAttribute("aria-expanded", "false");
  await expect(right).toHaveAttribute("aria-expanded", "false");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(left).toHaveAttribute("aria-expanded", "true");
  await expect(right).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".editor-sidebar")).toBeVisible();
  await expect(page.locator(".inspector")).toBeVisible();
  await left.click();
  await page.setViewportSize({ width: 900, height: 800 });
  await right.click();
  await page.setViewportSize({ width: 850, height: 800 });
  await expect(right).toHaveAttribute("aria-expanded", "true");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(left).toHaveAttribute("aria-expanded", "false");
  await expect(right).toHaveAttribute("aria-expanded", "true");
  const cdp = await page.context().newCDPSession(page);
  for (const deviceScaleFactor of [2, 1, 1.5]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor,
      mobile: false,
    });
    await expect(left).toHaveAttribute("aria-expanded", "false");
    await expect(right).toHaveAttribute("aria-expanded", "true");
  }
  await cdp.detach();
});
