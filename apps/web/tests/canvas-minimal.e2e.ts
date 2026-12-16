import { openPersonalProject, startPersonalCanvas } from "./personal-project";
import { expect, test, type Page } from "@playwright/test";

const surface = (page: Page) =>
  page.getByRole("region", { name: "편집 캔버스", exact: true });
async function start(page: Page) {
  await startPersonalCanvas(page);
  await expect(surface(page)).toBeVisible();
}
async function view(page: Page, action: string) {
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page
    .getByRole("region", { name: "보기", exact: true })
    .getByRole("button", { name: action, exact: true })
    .click();
}
async function note(page: Page, text: string) {
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  const body = page.locator(".canvas-object [contenteditable=true]");
  await body.fill(text);
  await body.press("Escape");
  await expect(
    page.getByRole("toolbar", { name: "선택 오브젝트 도구" }),
  ).toBeVisible();
}

test("기본 화면·인라인 색상·개인 undo·저장 후 재열기", async ({ page }) => {
  await start(page);
  await expect(
    page.locator(".inspector:visible, .editor-sidebar:visible"),
  ).toHaveCount(0);
  await expect(
    page.locator(".flexlayout__tabset_tabbar_outer:visible"),
  ).toHaveCount(0);
  await note(page, "미니멀 편집기 저장 회귀");
  const object = page.locator(".canvas-object");
  await page.getByRole("button", { name: "색상", exact: true }).click();
  await page.getByRole("button", { name: "파랑 색상", exact: true }).click();
  await expect(object).toHaveCSS("background-color", "rgb(191, 219, 254)");
  await surface(page).press("ControlOrMeta+z");
  await expect(object).toHaveCSS("background-color", "rgb(255, 241, 168)");
  await expect(object).toContainText("미니멀 편집기 저장 회귀");
  await page.getByRole("button", { name: "문서함으로", exact: true }).click();
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "새 캔버스 2", exact: true })
    .click();
  await expect(page.locator(".canvas-object")).toContainText(
    "미니멀 편집기 저장 회귀",
  );
  await expect(
    page.locator(".inspector:visible, .editor-sidebar:visible"),
  ).toHaveCount(0);
});

test("새 패널 폭·패널 간 전환·배치 복원·문서 메뉴 접근", async ({ page }) => {
  await start(page);
  await view(page, "속성 패널");
  await expect(page.locator(".inspector:visible")).toBeVisible();
  expect(
    (await page.locator(".inspector:visible").boundingBox())!.width,
  ).toBeLessThan(340);
  await view(page, "레이어 패널");
  await expect(page.locator(".layers-panel:visible")).toBeVisible();
  await expect(page.locator(".inspector:visible")).toHaveCount(0);
  await page.getByRole("button", { name: "문서함으로", exact: true }).click();
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "새 캔버스 2", exact: true })
    .click();
  await expect(page.locator(".layers-panel:visible")).toBeVisible();
  await view(page, "캔버스에 집중");
  await expect(page.locator(".layers-panel:visible")).toHaveCount(0);
  await page.getByRole("button", { name: "문서 메뉴", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "가져오기/내보내기", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "내 에이전트 작업", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("여러 포스트잇의 색상 변경은 한 번에 되돌리고 본문을 유지한다", async ({
  page,
}) => {
  await start(page);
  await note(page, "첫 번째 메모");
  await note(page, "두 번째 메모");
  await surface(page).press("ControlOrMeta+a");
  await page.getByRole("button", { name: "색상", exact: true }).click();
  await page.getByRole("button", { name: "보라 색상", exact: true }).click();
  const notes = page.locator(".canvas-object.object-sticky");
  await expect(notes).toHaveCount(2);
  for (const object of await notes.all())
    await expect(object).toHaveCSS("background-color", "rgb(221, 214, 254)");
  await surface(page).press("ControlOrMeta+z");
  for (const object of await notes.all())
    await expect(object).toHaveCSS("background-color", "rgb(255, 241, 168)");
  await expect(notes).toContainText(["첫 번째 메모", "두 번째 메모"]);
});

test("분할·단일 영역 복귀·마지막 탭 닫기 후 재열기", async ({ page }) => {
  await start(page);
  await view(page, "2분할");
  await expect(surface(page)).toHaveCount(2);
  await view(page, "한 영역");
  await expect(
    page.locator('[data-testid="canvas-surface"]:visible'),
  ).toHaveCount(1);
  for (let index = 0; index < 2; index++) {
    await page.getByRole("button", { name: "보기", exact: true }).click();
    await page
      .getByRole("region", { name: "보기", exact: true })
      .getByText("탭·패널 배치", { exact: true })
      .click();
    await page
      .getByRole("button", { name: "활성 탭 닫기", exact: true })
      .click();
    // Advanced placement remains open until dismissed.
    await page.keyboard.press("Escape");
  }
  await expect(page.locator(".dock-empty-header")).toBeVisible();
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page
    .getByRole("combobox", { name: "캔버스 열기", exact: true })
    .selectOption({ label: "새 캔버스 2" });
  await expect(surface(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "문서함으로", exact: true }),
  ).toBeVisible();
});

test("모바일: 숨겨진 도구 없이 검색·추가·메뉴 Escape 복귀", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  const add = page.getByRole("button", {
    name: "오브젝트 더 보기",
    exact: true,
  });
  await expect(add).toBeVisible();
  await expect(
    page.getByRole("button", { name: "실행 취소", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "단축키", exact: true }),
  ).toBeVisible();
  await add.click();
  const search = page.getByRole("textbox", { name: "추가할 오브젝트 검색" });
  await expect(search).toBeFocused();
  await search.fill("없는 도구");
  await expect(
    page.getByText("일치하는 오브젝트가 없습니다.", { exact: true }),
  ).toBeVisible();
  await search.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await search.fill("문서");
  await page.getByRole("button", { name: "문서", exact: true }).click();
  await expect(page.locator(".canvas-object.object-markdown")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
