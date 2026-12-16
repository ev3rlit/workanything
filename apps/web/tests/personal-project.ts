import { expect, type Page } from "@playwright/test";

// Exercise the actual two-level navigation, including on a new browser load.
export async function openPersonalProject(page: Page) {
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "개인 작업 이 기기", exact: true })
    .click();
  await expect(page.locator(".personal-home")).toBeVisible();
}

export async function startPersonalCanvas(page: Page) {
  await page.goto("/");
  await openPersonalProject(page);
  await page
    .locator(".personal-home-section-heading")
    .getByRole("button", { name: "새 캔버스", exact: true })
    .click();
}
