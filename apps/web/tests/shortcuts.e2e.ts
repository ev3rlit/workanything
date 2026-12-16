import { openPersonalProject, startPersonalCanvas } from "./personal-project";
import { expect, test, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";

const surface = (page: Page) => page.getByTestId("canvas-surface");
const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "단축키", exact: true });
async function start(page: Page) {
  await startPersonalCanvas(page);
  await expect(surface(page)).toBeVisible();
}
async function options(page: Page) {
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByText("화면 설정", { exact: true }).click();
  return page.getByRole("group", { name: "화면 설정", exact: true });
}

test("단축키 창은 설정 입력 없이 여백·닫기 초점·복귀를 유지한다", async ({
  page,
}) => {
  await start(page);
  const trigger = page.getByRole("button", { name: "단축키", exact: true });
  await trigger.click();
  await expect(dialog(page)).toBeVisible();
  await expect(
    dialog(page).getByRole("button", { name: "단축키 닫기" }),
  ).toBeFocused();
  await expect(
    dialog(page).locator("input,select,fieldset,footer,p"),
  ).toHaveCount(0);
  await expect(
    dialog(page).getByRole("heading", { name: "단축키", exact: true }),
  ).toHaveCount(1);
  await expect(dialog(page)).not.toContainText("방향키 이동량");
  await expect(dialog(page).locator("header")).toHaveCSS(
    "padding-left",
    "24px",
  );
  await expect(dialog(page).locator(".shortcut-content")).toHaveCSS(
    "padding-left",
    "24px",
  );
  await expect(dialog(page).locator("kbd")).not.toHaveCount(0);
  await expect(dialog(page)).toContainText("Esc × 2");
  const mac = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform),
  );
  await expect(dialog(page)).toContainText(mac ? "⌘" : "Ctrl");
  await page.screenshot({ path: artifactPath("shortcuts-desktop.png") });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("물음표는 캔버스에서 도움말을 열고 본문 입력은 유지한다", async ({
  page,
}) => {
  await start(page);
  await surface(page).press("?");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(surface(page)).toBeFocused();
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  const input = page.locator(".canvas-object.editing [contenteditable=true]");
  await input.fill("본문");
  await input.press("?");
  await expect(input).toContainText("?");
  await expect(dialog(page)).toHaveCount(0);
});

test("작은 화면은 제목과 닫기를 유지하며 목록만 스크롤한다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await start(page);
  await page.getByRole("button", { name: "단축키", exact: true }).click();
  const box = (await dialog(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(16);
  expect(box.x + box.width).toBeLessThanOrEqual(374);
  expect(box.y).toBeGreaterThanOrEqual(16);
  expect(box.y + box.height).toBeLessThanOrEqual(624);
  await expect(dialog(page).locator("header")).toHaveCSS(
    "padding-left",
    "16px",
  );
  await expect(dialog(page).locator(".shortcut-content")).toHaveCSS(
    "padding-left",
    "16px",
  );
  const overflow = await dialog(page)
    .locator(".shortcut-content")
    .evaluate((element) => ({
      scrolls: element.scrollHeight > element.clientHeight,
      sideways: element.scrollWidth > element.clientWidth,
    }));
  expect(overflow).toEqual({ scrolls: true, sideways: false });
  const close = dialog(page).getByRole("button", { name: "단축키 닫기" });
  const before = await close.boundingBox();
  await dialog(page)
    .getByRole("heading", { name: "HTML", exact: true })
    .scrollIntoViewIfNeeded();
  expect(await close.boundingBox()).toEqual(before);
  await page.screenshot({ path: artifactPath("shortcuts-mobile.png") });
  await close.click();
  await expect(dialog(page)).toHaveCount(0);
});

test("열린 단축키 창은 화면 폭을 바꿔도 모달과 화면 안 배치를 유지한다", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "단축키", exact: true }).click();
  for (const size of [
    { width: 390, height: 640 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await expect
      .poll(() => dialog(page).evaluate((element) => element.matches(":modal")))
      .toBe(true);
    const box = (await dialog(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
  }
});

test("화면 옵션은 보기 메뉴에서 바꾸고 기존 이동량과 개인 저장을 보존한다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const key = "workanything.device-preferences.v1";
    if (!localStorage.getItem(key))
      localStorage.setItem(key, JSON.stringify({ nudge: 3, largeNudge: 24 }));
  });
  await start(page);
  const menu = await options(page);
  await menu.getByRole("button", { name: "그리드 표시", exact: true }).click();
  await menu.getByRole("button", { name: "그리드 스냅", exact: true }).click();
  await menu.getByRole("button", { name: "고대비", exact: true }).click();
  await menu.getByRole("button", { name: "동작 줄이기", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-wa-contrast",
    "high",
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-wa-motion",
    "reduce",
  );
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("workanything.device-preferences.v1")!),
  );
  expect(stored).toMatchObject({
    grid: false,
    snap: false,
    highContrast: true,
    reduceMotion: true,
    nudge: 3,
    largeNudge: 24,
  });
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  await page.keyboard.press("Escape");
  const object = page.getByTestId("object-sticky");
  const before = await object.evaluate((element: HTMLElement) => ({
    x: parseFloat(element.style.left),
    y: parseFloat(element.style.top),
  }));
  await surface(page).press("ArrowRight");
  await surface(page).press("Shift+ArrowDown");
  const after = await object.evaluate((element: HTMLElement) => ({
    x: parseFloat(element.style.left),
    y: parseFloat(element.style.top),
  }));
  expect(after).toEqual({ x: before.x + 3, y: before.y + 24 });
  await page.reload();
  await openPersonalProject(page);
  await page
    .getByRole("region", { name: "내 캔버스", exact: true })
    .getByRole("button", { name: "새 캔버스 2", exact: true })
    .click();
  const restored = await options(page);
  await expect(
    restored.getByRole("button", { name: "그리드 표시", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(
    restored.getByRole("button", { name: "고대비", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
