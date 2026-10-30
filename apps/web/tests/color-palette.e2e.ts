import { expect, test, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";

const palette = (page: Page) =>
  page.locator(".editor-menu-panel:popover-open .color-palette");
const surface = (page: Page) => page.getByTestId("canvas-surface");
async function note(page: Page, text: string) {
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  await page
    .locator(".canvas-object.editing [contenteditable=true]")
    .fill(text);
  await page.keyboard.press("Escape");
}
async function start(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await note(page, "색상 선택 검토");
}
async function open(page: Page) {
  await page.getByRole("button", { name: "색상", exact: true }).click();
  await expect(palette(page)).toBeVisible();
}

test("색상은 문구 없는 원형 그리드이며 현재 색을 체크로 구분한다", async ({
  page,
}) => {
  await start(page);
  await expect(
    page.getByRole("button", { name: "색상", exact: true }),
  ).toHaveText("");
  await open(page);
  await expect(palette(page)).toHaveText("");
  await expect(palette(page).getByRole("button")).toHaveCount(6);
  await expect(
    palette(page).getByRole("button", { name: "노랑 색상", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const circles = await palette(page)
    .locator(".color-palette-swatch")
    .evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          radius: getComputedStyle(element).borderRadius,
        };
      }),
    );
  expect(circles).toHaveLength(7);
  for (const circle of circles) {
    expect(circle.width).toBe(circle.height);
    expect(circle.radius).toBe("50%");
  }
  await palette(page)
    .getByRole("button", { name: "보라 색상", exact: true })
    .click();
  await expect(page.getByTestId("object-sticky")).toHaveCSS(
    "background-color",
    "rgb(221, 214, 254)",
  );
  await expect(palette(page)).toHaveCount(0);
  await open(page);
  await expect(palette(page).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(
    palette(page).getByRole("button", { name: "보라 색상", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: artifactPath("round-color-palette.png") });
});

test("무지개 원형의 기본 색상 입력은 상세 패널 없이 적용하고 한 번에 undo한다", async ({
  page,
}) => {
  await start(page);
  await open(page);
  const custom = palette(page).getByLabel("직접 색상 지정", { exact: true });
  await expect(custom).toHaveAttribute("type", "color");
  await custom.fill("#2f7e68");
  await expect(page.getByTestId("object-sticky")).toHaveCSS(
    "background-color",
    "rgb(47, 126, 104)",
  );
  await expect(
    palette(page).locator('.color-palette-custom[data-selected="true"]'),
  ).toHaveCount(1);
  await expect(page.locator(".inspector:visible")).toHaveCount(0);
  await custom.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await surface(page).press("ControlOrMeta+z");
  await expect(page.getByTestId("object-sticky")).toHaveCSS(
    "background-color",
    "rgb(255, 241, 168)",
  );
  await expect(page.getByTestId("object-sticky")).toContainText(
    "색상 선택 검토",
  );
});

test("여러 색의 선택에도 텍스트를 덧붙이지 않고 직접 지정과 undo를 함께 적용한다", async ({
  page,
}) => {
  await start(page);
  await note(page, "두 번째 메모");
  await open(page);
  await palette(page)
    .getByRole("button", { name: "파랑 색상", exact: true })
    .click();
  await surface(page).press("ControlOrMeta+a");
  await open(page);
  await expect(palette(page)).toHaveAccessibleName("색상 선택 · 여러 색");
  await expect(palette(page)).toHaveText("");
  await expect(palette(page).locator('[aria-pressed="true"]')).toHaveCount(0);
  await palette(page)
    .getByLabel("직접 색상 지정", { exact: true })
    .fill("#8067a5");
  const notes = page.getByTestId("object-sticky");
  for (const item of await notes.all())
    await expect(item).toHaveCSS("background-color", "rgb(128, 103, 165)");
  await palette(page)
    .getByLabel("직접 색상 지정", { exact: true })
    .press("Escape");
  await surface(page).press("ControlOrMeta+z");
  await expect(notes.nth(0)).toHaveCSS(
    "background-color",
    "rgb(255, 241, 168)",
  );
  await expect(notes.nth(1)).toHaveCSS(
    "background-color",
    "rgb(191, 219, 254)",
  );
});

test("모바일 원형 팔레트는 화면 안에 있고 44px 입력 영역을 제공한다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await open(page);
  await expect
    .poll(async () => {
      const rect = (await palette(page).boundingBox())!;
      return rect.x >= 0 && rect.x + rect.width <= 390;
    })
    .toBe(true);
  for (const item of await palette(page).locator("button,input").all()) {
    const rect = (await item.boundingBox())!;
    expect(rect.width).toBeGreaterThanOrEqual(44);
    expect(rect.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({
    path: artifactPath("round-color-palette-mobile.png"),
  });
});
