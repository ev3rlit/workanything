import { expect, test, type Page } from "@playwright/test";

const surface = (page: Page) =>
  page.getByRole("region", { name: "편집 캔버스", exact: true });
async function start(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await expect(surface(page)).toBeVisible();
}
async function note(page: Page, text: string) {
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  const editor = page.locator(".canvas-object [contenteditable=true]");
  await editor.fill(text);
  await editor.press("Escape");
}
async function add(page: Page, name: string) {
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("textbox", { name: "추가할 오브젝트 검색" }).fill(name);
  await page
    .getByRole("region", { name: "오브젝트 더 보기", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
}

test("가로 바 없는 캔버스·왼쪽 도구·작은 줌과 헤더 발표", async ({ page }) => {
  await start(page);
  const area = (await surface(page).boundingBox())!;
  const workspace = (await page.getByTestId("canvas-workspace").boundingBox())!;
  expect(Math.abs(area.y - workspace.y)).toBeLessThan(2);
  expect(Math.abs(area.height - workspace.height)).toBeLessThan(2);
  const toolbar = (await page
    .getByRole("toolbar", { name: "캔버스 도구" })
    .boundingBox())!;
  expect(toolbar.width).toBeLessThan(60);
  expect(toolbar.height).toBeGreaterThan(toolbar.width * 3);
  const zoom = (await page.locator(".zoom-controls").boundingBox())!;
  expect(zoom.width).toBeLessThan(240);
  expect(zoom.height).toBeLessThan(60);
  await expect(
    page.locator(".editor-header").getByRole("button", { name: "발표 시작" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "발표 시작" })).toHaveText("");
  await add(page, "섹션");
  const view = await page.locator(".canvas-world").getAttribute("style");
  await page.getByRole("button", { name: "발표 시작" }).click();
  await expect(page.getByRole("region", { name: "프레임 발표" })).toBeVisible();
  await page.getByRole("button", { name: "발표 종료", exact: true }).click();
  await expect(page.getByRole("region", { name: "프레임 발표" })).toHaveCount(
    0,
  );
  await expect(page.locator(".canvas-world")).toHaveAttribute("style", view!);
  await expect(
    page.getByRole("button", { name: "발표 시작", exact: true }),
  ).toBeFocused();
});

test("간결한 포스트잇 속성·실제 서식·배치·잠금·캔버스 편집", async ({
  page,
}) => {
  await start(page);
  await note(page, "같은 문서의 한글 메모");
  await page.getByRole("button", { name: "상세 속성 열기" }).click();
  const inspector = page.locator(".inspector:visible");
  await expect(
    inspector.getByRole("heading", { name: "포스트잇", exact: true }),
  ).toBeVisible();
  await expect(
    inspector.getByRole("spinbutton", { name: "X", exact: true }),
  ).not.toBeVisible();
  await expect(inspector.locator("[contenteditable=true]")).not.toBeVisible();
  await expect(
    inspector.getByText("컴포넌트와 슬롯", { exact: true }),
  ).not.toBeVisible();
  await expect(
    inspector.getByText("이 문서의 개인 시안 초안", { exact: true }),
  ).toHaveCount(0);
  const size = inspector.getByRole("spinbutton", {
    name: "글자 크기",
    exact: true,
  });
  await size.fill("24");
  await size.press("Tab");
  await expect(page.locator(".canvas-object .design-text")).toHaveCSS(
    "font-size",
    "24px",
  );
  await expect(page.locator(".canvas-object .design-text")).toHaveCSS(
    "padding-left",
    "18px",
  );
  await expect(page.locator(".canvas-object .design-text")).toHaveCSS(
    "padding-top",
    "14px",
  );
  await inspector
    .getByRole("button", { name: "글자 가운데 정렬", exact: true })
    .click();
  await expect(page.locator(".canvas-object .design-text")).toHaveCSS(
    "text-align",
    "center",
  );
  await inspector.locator(".inspector-placement > summary").click();
  await expect(
    inspector.getByRole("spinbutton", { name: "너비", exact: true }),
  ).toHaveValue("220");
  await inspector.getByRole("button", { name: "잠그기", exact: true }).click();
  await expect(size).toBeDisabled();
  await expect(inspector.getByLabel("오브젝트 이름")).toBeDisabled();
  await inspector
    .locator(".panel-heading")
    .getByRole("button", { name: "잠금 해제", exact: true })
    .click();
  await expect(size).toBeEnabled();
  await inspector
    .getByRole("button", { name: "캔버스에서 편집", exact: true })
    .click();
  const body = page.locator(".canvas-object [contenteditable=true]");
  await expect(body).toBeFocused();
  await body.fill("서식과 본문을 함께 보존");
  await body.press("Escape");
  await expect(page.locator(".canvas-object")).toContainText(
    "서식과 본문을 함께 보존",
  );
  await expect(page.locator(".canvas-object .design-text")).toHaveCSS(
    "font-size",
    "24px",
  );
});

test("다중 속성은 혼합값을 알리고 공통 색상을 함께 적용한다", async ({
  page,
}) => {
  await start(page);
  await note(page, "A");
  await note(page, "B");
  await page.getByRole("button", { name: "색상", exact: true }).click();
  await page.getByRole("button", { name: "파랑 색상", exact: true }).click();
  await surface(page).press("ControlOrMeta+a");
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  const inspector = page.locator(".inspector:visible");
  await expect(
    inspector.getByRole("group", {
      name: "공통 색상 선택 · 여러 색",
      exact: true,
    }),
  ).toBeVisible();
  await expect(inspector.getByLabel("오브젝트 이름")).toHaveCount(0);
  await inspector
    .getByRole("button", { name: "공통 초록 색상", exact: true })
    .click();
  for (const item of await page.locator(".canvas-object.object-sticky").all())
    await expect(item).toHaveCSS("background-color", "rgb(187, 247, 208)");
  await surface(page).press("ControlOrMeta+z");
  await expect(
    inspector.getByRole("group", {
      name: "공통 색상 선택 · 여러 색",
      exact: true,
    }),
  ).toBeVisible();
});

test("좁은 화면에서도 메뉴·발표·선택 도구가 툴바와 겹치지 않는다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  const rail = (await page
    .getByRole("toolbar", { name: "캔버스 도구" })
    .boundingBox())!;
  const first = (await page
    .getByRole("button", { name: "선택", exact: true })
    .boundingBox())!;
  expect(first.x).toBeGreaterThanOrEqual(rail.x);
  expect(first.x + first.width).toBeLessThanOrEqual(rail.x + rail.width + 1);
  await note(page, "모바일 메모");
  const move = (await page.getByTestId("object-sticky").boundingBox())!;
  const area = (await surface(page).boundingBox())!;
  await page.mouse.move(move.x + 8, move.y + 8);
  await page.mouse.down();
  await page.mouse.move(area.x + 22, area.y + 120, { steps: 5 });
  await page.mouse.up();
  const context = page.getByRole("toolbar", { name: "선택 오브젝트 도구" });
  await expect(context).toBeVisible();
  const bounds = (await context.boundingBox())!;
  const overlapX = Math.max(
    0,
    Math.min(rail.x + rail.width, bounds.x + bounds.width) -
      Math.max(rail.x, bounds.x),
  );
  const overlapY = Math.max(
    0,
    Math.min(rail.y + rail.height, bounds.y + bounds.height) -
      Math.max(rail.y, bounds.y),
  );
  expect(overlapX * overlapY).toBe(0);
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByRole("button", { name: "발표 구성", exact: true }).click();
  const panel = page.locator(".presentation-panel:popover-open");
  await expect(panel).toBeVisible();
  const popup = (await panel.boundingBox())!;
  expect(popup.x).toBeGreaterThanOrEqual(0);
  expect(popup.x + popup.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
