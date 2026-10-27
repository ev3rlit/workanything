import { expect, test, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";
import { readFile } from "node:fs/promises";

async function command(page: Page, label: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(label);
  await dialog.getByRole("option", { name: new RegExp(`^${label}`) }).click();
}
const saved = (page: Page) => page.locator(".save-status:visible");
const editor = (page: Page) =>
  page.getByRole("dialog", { name: "디자인 시스템 편집", exact: true });
async function rawSource(page: Page) {
  const pending = page.waitForEvent("download");
  await editor(page)
    .getByRole("button", { name: "원문 저장", exact: true })
    .click();
  return readFile((await (await pending).path())!, "utf8");
}

test("YAML 디자인 시스템: 견본·컨텍스트 편집·원문·적용·undo·재열기", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  const canvasTitle = await page.locator(".canvas-title:visible").innerText();
  await command(page, "디자인 기준 만들기");
  const object = page.getByTestId("object-design-system");
  await expect(object).toHaveCount(1);
  await expect(page.getByTestId("object-markdown")).toHaveCount(0);
  await expect(page.getByTestId("object-ui-screen")).toHaveCount(0);
  await expect(object.getByLabel("색상 견본")).toBeVisible();
  await expect(object.getByLabel("아이콘 견본")).toBeVisible();
  await expect(object).not.toContainText("스타일과 사용 흐름");
  await expect(
    object.getByLabel("primary 색상 #236346", { exact: true }),
  ).toHaveCSS("background-color", "rgb(35, 99, 70)");
  await page
    .getByRole("toolbar", { name: "디자인 시스템 선택 도구" })
    .getByRole("button", { name: "테마 편집", exact: true })
    .click();
  await editor(page)
    .getByRole("textbox", { name: "토큰 color.primary", exact: true })
    .fill("#6c335d");
  await editor(page)
    .getByRole("textbox", { name: "토큰 color.primary", exact: true })
    .press("Tab");
  await expect(
    object.getByLabel("primary 색상 #6c335d", { exact: true }),
  ).toHaveCSS("background-color", "rgb(108, 51, 93)");
  await editor(page)
    .getByRole("tab", { name: "DESIGN.md", exact: true })
    .click();
  const source = editor(page).getByLabel("디자인 시스템 DESIGN.md 원문", {
    exact: true,
  });
  await expect(source).toContainText("tokens:");
  await expect(source).toContainText("#6c335d");
  await expect(source).not.toContainText("```workanything-design");
  const raw = await rawSource(page);
  await source.fill(
    raw + "\n\n## 후속 스타일\n주요 행동은 분명하게 보여 주세요.\n",
  );
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await editor(page).getByRole("tab", { name: "테마", exact: true }).click();
  await editor(page)
    .getByRole("textbox", { name: "토큰 color.primary", exact: true })
    .fill("#8b3158");
  await editor(page)
    .getByRole("textbox", { name: "토큰 color.primary", exact: true })
    .press("Tab");
  await expect(
    object.getByLabel("primary 색상 #8b3158", { exact: true }),
  ).toBeVisible();
  await editor(page)
    .getByRole("tab", { name: "DESIGN.md", exact: true })
    .click();
  expect(await rawSource(page)).toContain("후속 스타일");
  await editor(page)
    .getByRole("button", { name: "디자인 시스템 편집 닫기" })
    .click();
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(
    object.getByLabel("primary 색상 #6c335d", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect(
    object.getByLabel("primary 색상 #8b3158", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: artifactPath("design-system-canvas.png") });
  await command(page, "시안 만들기");
  const mockup = page.getByTestId("object-ui-screen");
  await expect(mockup).toHaveCount(1);
  await object.locator(".design-system-preview > header").click();
  await page
    .getByRole("toolbar", { name: "디자인 시스템 선택 도구" })
    .getByRole("button", { name: "목업에 적용", exact: true })
    .click();
  await editor(page)
    .getByRole("checkbox", { name: /^기준 적용 대상:/ })
    .check();
  await editor(page)
    .getByRole("button", { name: "변경 비교", exact: true })
    .click();
  await editor(page)
    .getByRole("button", { name: "검토한 1개 목업에 적용", exact: true })
    .click();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(mockup.frameLocator("iframe").locator("body")).toBeVisible();
  await expect(
    mockup
      .frameLocator("iframe")
      .getByRole("button", { name: "시작하기", exact: true }),
  ).toHaveCSS("background-color", "rgb(139, 49, 88)");
  await editor(page)
    .getByRole("button", { name: "디자인 시스템 편집 닫기" })
    .click();
  await page.screenshot({ path: artifactPath("design-system-applied.png") });
  await page.reload();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: canvasTitle, exact: true })
    .click();
  await expect(object).toHaveCount(1);
  await expect(
    object.getByLabel("primary 색상 #8b3158", { exact: true }),
  ).toBeVisible();
  await object.locator(".design-system-preview > header").click();
  await page
    .getByRole("toolbar", { name: "디자인 시스템 선택 도구" })
    .getByRole("button", { name: "DESIGN.md", exact: true })
    .click();
  expect(await rawSource(page)).toContain("후속 스타일");
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await editor(page).boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: artifactPath("design-system-source-mobile.png"),
  });
});

test("잘못된 YAML 원문을 보존하고 직접 복구한다", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await command(page, "디자인 기준 만들기");
  await page
    .getByRole("toolbar", { name: "디자인 시스템 선택 도구" })
    .getByRole("button", { name: "DESIGN.md", exact: true })
    .click();
  const source = editor(page).getByLabel("디자인 시스템 DESIGN.md 원문");
  const raw = await rawSource(page);
  await source.fill("---\nname: [broken\n---\n# 보존할 한글 본문\n");
  await expect(page.getByTestId("object-design-system")).toContainText(
    "디자인 정의를 확인하세요",
  );
  await expect(source).toContainText("보존할 한글 본문");
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await source.fill(raw);
  await expect(
    page.getByTestId("object-design-system").getByLabel("색상 견본"),
  ).toBeVisible();
});
