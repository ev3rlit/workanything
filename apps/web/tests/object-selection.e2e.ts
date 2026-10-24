import { expect, test, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";

async function add(page: Page, title: string) {
  const primary = page.getByRole("button", {
    name: `${title} 추가`,
    exact: true,
  });
  if (await primary.count()) await primary.click();
  else {
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page
      .locator(".object-menu")
      .getByRole("button", { name: title, exact: true })
      .click();
  }
  await page.keyboard.press("Escape");
}

async function deselect(page: Page) {
  await page
    .locator(".canvas-surface:visible")
    .click({ position: { x: 20, y: 300 } });
  await expect(page.locator(".canvas-object.selected:visible")).toHaveCount(0);
}

for (const example of [
  { title: "포스트잇", kind: "sticky", target: ".text-preview" },
  { title: "문서", kind: "markdown", target: ".cm-content" },
  { title: "터미널", kind: "terminal", target: ".live-terminal" },
  { title: "JSON 트리", kind: "json", target: ".data-object" },
]) {
  test(`제목 바 없이 ${example.title} 본문 클릭으로 선택`, async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await add(page, example.title);
    const object = page.getByTestId(`object-${example.kind}`),
      id = await object.getAttribute("data-object-id");
    await expect(object.locator(example.target)).toBeVisible();
    await deselect(page);
    const geometry = await object.getAttribute("style");
    await object.locator(example.target).click({ position: { x: 45, y: 45 } });
    await expect(object).toHaveClass(/selected/);
    await expect(page.getByLabel("오브젝트 이름", { exact: true })).toHaveValue(
      example.title,
    );
    await expect(page.locator(`[data-move-object-id="${id}"]`)).toBeVisible();
    expect(await object.getAttribute("style")).toBe(geometry);
    await expect(object.locator(".object-title")).toHaveCount(0);
    if (example.kind === "markdown") {
      await expect(object.locator(".cm-content")).toBeFocused();
      await page.keyboard.insertText("클릭 선택 뒤에도 문서 입력 유지");
      await expect(object).toContainText("문서 입력 유지");
    }
    await page.screenshot({
      path: artifactPath(`selection-${example.kind}.png`),
    });
  });
}

test("Mermaid 확대 읽기에서도 본문 클릭·버튼 조작으로 선택", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await add(page, "Mermaid");
  const object = page.getByTestId("object-mermaid"),
    read = object.getByRole("button", {
      name: "원래 크기로 읽기",
      exact: true,
    });
  await expect(object.locator(".mermaid-diagram svg")).toBeVisible();
  await deselect(page);
  await read.click();
  await expect(object).toHaveClass(/selected/);
  await expect(object.locator(".mermaid-reading")).toBeVisible();
  await deselect(page);
  await object.locator(".mermaid-view").click({ position: { x: 25, y: 25 } });
  await expect(object).toHaveClass(/selected/);
  await page.screenshot({ path: artifactPath("selection-mermaid.png") });
});

test("본문 Shift 클릭은 기존 다중 선택·선택 해제를 유지", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await add(page, "포스트잇");
  await page.getByLabel("X", { exact: true }).fill("80");
  await page.getByLabel("X", { exact: true }).press("Tab");
  await add(page, "사각형");
  await page.getByLabel("X", { exact: true }).fill("420");
  await page.getByLabel("X", { exact: true }).press("Tab");
  await deselect(page);
  const sticky = page.getByTestId("object-sticky"),
    shape = page.getByTestId("object-shape");
  await sticky.locator(".text-preview").click();
  await shape.locator(".shape-content").click({ modifiers: ["Shift"] });
  await expect(sticky).toHaveClass(/selected/);
  await expect(shape).toHaveClass(/selected/);
  await sticky.locator(".text-preview").click({ modifiers: ["Shift"] });
  await expect(sticky).not.toHaveClass(/selected/);
  await expect(shape).toHaveClass(/selected/);
});

test("독립 iframe 입력 표면의 클릭도 부모 오브젝트를 선택", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await add(page, "포스트잇");
  const object = page.getByTestId("object-sticky");
  // Model an isolated renderer's browser focus boundary, without granting it
  // same-origin access or replacing the React-managed document content.
  await object.locator(".object-body").evaluate((body) => {
    const frame = document.createElement("iframe");
    frame.title = "독립 입력 표면";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.onload = () => {
      frame.dataset.ready = "true";
    };
    frame.srcdoc = '<input aria-label="프레임 입력" placeholder="내용 입력">';
    frame.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;border:0";
    body.append(frame);
  });
  await expect(object.locator("iframe")).toHaveAttribute("data-ready", "true");
  await deselect(page);
  const input = object
    .frameLocator('iframe[title="독립 입력 표면"]')
    .getByRole("textbox");
  await input.click();
  await expect(object).toHaveClass(/selected/);
  await expect(input).toBeFocused();
  await input.fill("프레임 안의 입력 유지");
  await expect(input).toHaveValue("프레임 안의 입력 유지");
});

test("섹션 테두리로 선택하고 내부 오브젝트는 가리지 않음", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  await add(page, "섹션");
  const section = page.getByTestId("object-section");
  const clickBorder = async () => {
    const box = await section.boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height - 1);
  };
  await deselect(page);
  await clickBorder();
  await expect(section).toHaveClass(/selected/, { timeout: 2000 });
  await page.screenshot({ path: artifactPath("selection-section.png") });
  await add(page, "포스트잇");
  await clickBorder();
  await page.getByRole("button", { name: "맨 앞으로", exact: true }).click();
  const sticky = page.getByTestId("object-sticky");
  await sticky.locator(".text-preview").click();
  await expect(sticky).toHaveClass(/selected/);
  await expect(section).not.toHaveClass(/selected/);
});
