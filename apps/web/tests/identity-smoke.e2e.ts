import { expect, test } from "@playwright/test";
import { artifactPath } from "./artifacts";

test("기존 인증 회귀: 초대 없는 UI 가입·로그아웃·로그인", async ({ page }) => {
  const email = `identity-smoke-${Date.now()}@example.test`,
    password = "Test-passphrase-2026!";
  await page.goto("/");
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  await expect(
    page.getByLabel("초대 토큰 (선택)", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: artifactPath("identity-registration-form.png"),
    fullPage: true,
  });
  await page.getByLabel("이름", { exact: true }).fill("인증 UI 회귀");
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  const registering = page.waitForRequest(
    (request) =>
      request.url().endsWith("/api/register") && request.method() === "POST",
  );
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  expect((await registering).postDataJSON()).not.toHaveProperty("invite");
  await expect(
    page.getByRole("button", { name: "프로젝트 만들기", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "로그아웃", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "로그인", exact: true }),
  ).toBeVisible();
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "프로젝트 만들기", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "계정·서버 관리", exact: true }),
  ).toBeVisible();
});
