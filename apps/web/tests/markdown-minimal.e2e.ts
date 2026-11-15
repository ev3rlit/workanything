import { expect, test, type Page } from "@playwright/test";

const tools = (page: Page) =>
  page.getByRole("toolbar", { name: "문서 서식", exact: true });
const menu = (page: Page) => page.locator(".wa-markdown-slash [role=listbox]");
const input = (page: Page) =>
  page.locator('.object-markdown .cm-content[aria-label="문서 본문"]');

async function start(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "개인 작업 이 기기", exact: true })
    .click();
  await page
    .locator(".project-home-actions")
    .getByRole("button", { name: "새 캔버스", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "편집 캔버스", exact: true }),
  ).toBeVisible();
  const collapse = page.getByRole("button", {
    name: "사이드바 접기",
    exact: true,
  });
  if (await collapse.isVisible()) await collapse.click();
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "문서", exact: true }).click();
  if (page.viewportSize()!.width < 640)
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await page
    .locator(".object-markdown")
    .dblclick({ position: { x: 70, y: 60 } });
  await input(page).focus();
  await input(page).press("ControlOrMeta+a");
  await input(page).press("Backspace");
}

async function raw(page: Page) {
  await input(page).press("ControlOrMeta+a");
  await tools(page).getByRole("button", { name: "Markdown Raw 모드" }).click();
  return (await input(page).locator(".cm-line").allTextContents()).join("\n");
}

test("본문 중심 문서: 슬래시 검색·키보드·선택 서식·undo·저장 재열기", async ({
  page,
}, info) => {
  await start(page);
  await expect(tools(page)).toHaveCount(0);
  await page.keyboard.insertText("/heading");
  await expect(menu(page).getByRole("option")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("slash-menu.png") });
  await input(page).press("ArrowDown");
  await input(page).press("Enter");
  await page.keyboard.insertText("미니멀 문서");
  await input(page).press("Enter");
  await page.keyboard.insertText("필요한 순간에만 도구를 표시합니다.");
  await expect(tools(page)).toHaveCount(0);
  await input(page).press("ControlOrMeta+a");
  await expect(tools(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath("selection-tools.png") });
  await tools(page).getByRole("button", { name: "굵게", exact: true }).click();
  await input(page).press("ControlOrMeta+z");
  await input(page).press("ControlOrMeta+End");
  await input(page).press("Enter");
  await page.keyboard.insertText("/체크");
  await expect(
    menu(page).getByRole("option", { name: "체크 목록", exact: true }),
  ).toBeVisible();
  await input(page).press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(input(page)).toBeFocused();
  expect(await raw(page)).toBe(
    "## 미니멀 문서\n필요한 순간에만 도구를 표시합니다.\n/체크",
  );
  await tools(page).getByRole("button", { name: "Markdown Raw 모드" }).click();
  await input(page).press("ControlOrMeta+End");
  await input(page).press("Home");
  await input(page).press("Shift+End");
  await input(page).press("Backspace");
  await input(page).press("Escape");
  await expect(tools(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("idle-document.png") });
  await page
    .locator(".object-markdown")
    .screenshot({ path: info.outputPath("idle-object.png") });
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await page.reload();
  await page
    .getByRole("button", { name: "개인 작업 이 기기", exact: true })
    .click();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "새 캔버스 2", exact: true })
    .click();
  await expect(page.locator(".object-markdown")).toContainText("미니멀 문서");
  await expect(tools(page)).toHaveCount(0);
});

test("슬래시 삽입은 한 번에 undo, 원문 전환은 본문 보존", async ({ page }) => {
  await start(page);
  await page.keyboard.insertText("앞 문단\n\n/task");
  await expect(menu(page)).toBeVisible();
  await input(page).press("Enter");
  await page.keyboard.insertText("확인할 항목");
  expect(await raw(page)).toBe("앞 문단\n\n- [ ] 확인할 항목");
  await tools(page).getByRole("button", { name: "Markdown Raw 모드" }).click();
  await input(page).press("ControlOrMeta+a");
  await page.keyboard.insertText("/quote");
  await expect(menu(page)).toBeVisible();
  await input(page).press("Enter");
  await input(page).press("ControlOrMeta+z");
  expect(await raw(page)).toBe("/quote");
  await tools(page).getByRole("button", { name: "Markdown Raw 모드" }).click();
  await input(page).press("ControlOrMeta+a");
  await page.keyboard.insertText("보존할 본문\n\n/raw");
  await expect(menu(page)).toBeVisible();
  await input(page).press("Enter");
  await expect(
    page.locator('.object-markdown [data-markdown-mode="raw"]'),
  ).toBeVisible();
  expect(
    (await input(page).locator(".cm-line").allTextContents()).join("\n"),
  ).toBe("보존할 본문\n\n");
  await expect(
    tools(page).getByRole("button", { name: "Markdown Raw 모드" }),
  ).toBeVisible();
});

test("URL·코드의 슬래시는 일반 입력, 작은 화면에서도 메뉴 사용", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.keyboard.insertText("https://example.com/path\n\n```js\n/heading");
  await expect(menu(page)).toHaveCount(0);
  await input(page).press("ControlOrMeta+a");
  await page.keyboard.insertText("/code");
  await expect(
    menu(page).getByRole("option", { name: "코드 블록" }),
  ).toBeVisible();
  const bounds = (await menu(page).boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("narrow-slash-menu.png") });
  await menu(page).getByRole("option", { name: "코드 블록" }).click();
  await page.keyboard.insertText("const value = 1;");
  expect(await raw(page)).toBe("```\nconst value = 1;\n```");
});
