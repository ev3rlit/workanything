import { startPersonalCanvas } from "./personal-project";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { artifactPath } from "./artifacts";

const surface = (page: Page) => page.getByTestId("canvas-surface");
async function start(page: Page) {
  await startPersonalCanvas(page);
  await expect(surface(page)).toBeVisible();
}
async function add(page: Page, title: string, kind: string) {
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
      .getByRole("textbox", { name: "추가할 오브젝트 검색" })
      .fill(title);
    await page
      .getByRole("region", { name: "오브젝트 더 보기", exact: true })
      .getByRole("button", { name: title, exact: true })
      .click();
  }
  await surface(page).press("Escape");
  await surface(page).press("Escape");
  return page.getByTestId(`object-${kind}`).last();
}
const position = (object: Locator) =>
  object.evaluate((element: HTMLElement) => ({
    x: Number.parseFloat(element.style.left),
    y: Number.parseFloat(element.style.top),
  }));
async function drag(page: Page, object: Locator, dx: number, dy: number) {
  const box = (await object.boundingBox())!;
  await page.mouse.move(box.x + 24, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 24 + dx, box.y + 40 + dy, { steps: 5 });
  await page.mouse.up();
}

test("축소 보기 포스트잇은 이동·선택·편집하고 확대하면 본문을 되찾는다", async ({
  page,
}) => {
  await start(page);
  const note = await add(page, "포스트잇", "sticky");
  const body = note.locator(":scope > .object-body");
  const zoom = async (deltaY: number) => {
    const bounds = (await note.boundingBox())!;
    await surface(page).evaluate(
      (el, center) => {
        el.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            ...center,
          }),
        );
      },
      {
        deltaY,
        clientX: bounds.x + bounds.width / 2,
        clientY: bounds.y + bounds.height / 2,
      },
    );
  };

  await expect(body).toBeVisible();
  const original = await position(note);
  await zoom(1000);
  await expect(page.locator(".zoom-value")).toHaveText("15%");
  await expect(note).toHaveAttribute("data-detail", "compact");
  await expect(body).toHaveCount(0);

  const compact = (await note.boundingBox())!;
  const x = compact.x + compact.width / 2;
  const y = compact.y + compact.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 45, y + 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => position(note)).not.toEqual(original);
  await expect(body).toBeVisible();
  await surface(page).press("ControlOrMeta+z");
  await expect.poll(() => position(note)).toEqual(original);

  await surface(page).press("Escape");
  await expect(note).toHaveAttribute("data-detail", "compact");
  await note.dblclick();
  const editor = note.locator(".cm-content");
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("축소 보기에서 작성한 본문");
  await expect(editor).toContainText("축소 보기에서 작성한 본문");

  await surface(page).press("Escape");
  await expect(body).toHaveAttribute("inert", "");
  await surface(page).press("Escape");
  await expect(note).toHaveAttribute("data-detail", "compact");
  await zoom(-Math.log(1 / 0.15) / 0.008);
  await expect(page.locator(".zoom-value")).toHaveText("100%");
  await expect(body).toContainText("축소 보기에서 작성한 본문");
});

for (const example of [
  { title: "포스트잇", kind: "sticky" },
  { title: "텍스트", kind: "text" },
  { title: "사각형", kind: "shape" },
  { title: "문서", kind: "markdown" },
  { title: "코드", kind: "code" },
  { title: "터미널", kind: "terminal" },
  { title: "JSON 트리", kind: "json" },
]) {
  test(`${example.title}: 본문 클릭·드래그·undo·더블 클릭 조작·Escape 복귀`, async ({
    page,
  }) => {
    await start(page);
    const object = await add(page, example.title, example.kind);
    const before = await position(object);
    await object.click({ position: { x: 24, y: 40 } });
    await expect(object).toHaveClass(/selected/);
    await expect(object.locator(":scope > .object-body")).toHaveAttribute(
      "inert",
      "",
    );
    await expect(page.locator(".object-move-handle")).toHaveCount(0);
    await drag(page, object, 2, 1);
    expect(await position(object)).toEqual(before);
    await drag(page, object, 80, 48);
    expect((await position(object)).x - before.x).toBeGreaterThan(40);
    expect((await position(object)).y - before.y).toBeGreaterThan(20);
    await surface(page).press("ControlOrMeta+z");
    await expect.poll(() => position(object)).toEqual(before);
    await object.dblclick({ position: { x: 50, y: 90 } });
    await expect(object.locator(":scope > .object-body")).not.toHaveAttribute(
      "inert",
      "",
    );
    if (
      ["sticky", "text", "shape", "markdown", "code"].includes(example.kind)
    ) {
      const editor = object.locator(".cm-content");
      await expect(editor).toBeFocused();
      await page.keyboard.insertText("더블 클릭으로 편집");
      await expect(editor).toContainText("더블 클릭으로 편집");
    }
    await page.keyboard.press("Escape");
    await expect(object.locator(":scope > .object-body")).toHaveAttribute(
      "inert",
      "",
    );
    expect(await position(object)).toEqual(before);
    await surface(page).press("Enter");
    await expect(object.locator(":scope > .object-body")).not.toHaveAttribute(
      "inert",
      "",
    );
    await page.keyboard.press("Escape");
    await drag(page, object, 48, 32);
    expect(await position(object)).not.toEqual(before);
  });
}

test("다중 이동은 한 번에 undo하고 Escape·pointercancel은 드래그를 버린다", async ({
  page,
}) => {
  await start(page);
  const a = await add(page, "포스트잇", "sticky");
  await drag(page, a, -220, -100);
  const b = await add(page, "사각형", "shape");
  await a.click({ position: { x: 24, y: 40 } });
  await b.click({ position: { x: 24, y: 40 }, modifiers: ["Shift"] });
  await expect(page.locator(".canvas-object.selected")).toHaveCount(2);
  const before = [await position(a), await position(b)];
  await drag(page, a, 96, 64);
  const moved = [await position(a), await position(b)];
  expect(moved[0].x - before[0].x).toBe(moved[1].x - before[1].x);
  expect(moved[0].x).not.toBe(before[0].x);
  await surface(page).press("ControlOrMeta+z");
  await expect
    .poll(async () => [await position(a), await position(b)])
    .toEqual(before);
  for (const cancel of ["Escape", "pointercancel"]) {
    const box = (await a.boundingBox())!;
    await page.mouse.move(box.x + 24, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 100, box.y + 100, { steps: 5 });
    if (cancel === "Escape") await page.keyboard.press("Escape");
    else await surface(page).dispatchEvent("pointercancel", { pointerId: 1 });
    await page.mouse.up();
    await expect.poll(() => position(a)).toEqual(before[0]);
  }
});

test("잠근 오브젝트는 본문 드래그·더블 클릭으로 변경하지 않는다", async ({
  page,
}) => {
  await start(page);
  const object = await add(page, "포스트잇", "sticky");
  await object.click();
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByRole("button", { name: "속성 패널", exact: true }).click();
  await page.locator(".inspector-placement > summary").click();
  await page.getByRole("button", { name: "잠그기", exact: true }).click();
  const before = await position(object);
  await drag(page, object, 80, 48);
  await object.dblclick();
  expect(await position(object)).toEqual(before);
  await expect(object).not.toHaveClass(/editing/);
  await expect(object.locator(":scope > .object-body")).toHaveAttribute(
    "inert",
    "",
  );
});

test("HTML은 본문으로 이동하고 실행한 화면만 더블 클릭으로 조작한다", async ({
  page,
}) => {
  await start(page);
  const object = await add(page, "HTML 화면", "html");
  await object.dblclick({ position: { x: 25, y: 40 } });
  const live = "iframe:not(.html-object-auto-preview)";
  await expect(object.locator(live)).toHaveCount(0);
  await page
    .getByRole("toolbar", { name: "오브젝트 도구", exact: true })
    .getByRole("button", { name: "HTML 실행", exact: true })
    .click();
  await expect(page.locator(".inspector:visible")).toHaveCount(0);
  const inner = object.frameLocator(live).frameLocator("#renderer");
  await expect(
    inner.getByRole("button", { name: "눌러 보세요" }),
  ).toBeVisible();
  const before = await position(object);
  await drag(page, object, 56, 40);
  expect(await position(object)).not.toEqual(before);
  await expect(object.locator(".html-object-surface")).toHaveAttribute(
    "data-html-input",
    "inactive",
  );
  await object.dblclick({ position: { x: 45, y: 80 } });
  await expect(object.locator(".html-object-surface")).toHaveAttribute(
    "data-html-input",
    "active",
  );
  const moved = await position(object);
  await inner.getByRole("button", { name: "눌러 보세요" }).click();
  await expect(
    inner.getByRole("button", { name: "클릭했습니다" }),
  ).toBeVisible();
  expect(await position(object)).toEqual(moved);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(object.locator(".html-object-surface")).toHaveAttribute(
    "data-html-input",
    "inactive",
  );
  await drag(page, object, -48, -32);
  expect(await position(object)).not.toEqual(moved);
  await expect(
    inner.getByRole("button", { name: "클릭했습니다" }),
  ).toBeVisible();
  await page.screenshot({ path: artifactPath("html-body-drag.png") });
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByRole("button", { name: "속성 패널", exact: true }).click();
  await page.locator(".inspector-placement > summary").click();
  await page.getByRole("button", { name: "잠그기", exact: true }).click();
  await object.dblclick({ position: { x: 45, y: 80 } });
  await expect(object.locator(".html-object-surface")).toHaveAttribute(
    "data-html-input",
    "inactive",
  );
});

test("UI 시안은 프레임 본문으로 이동하고 요소 선택은 별도 진입한다", async ({
  page,
}) => {
  await start(page);
  const object = await add(page, "UI 시안", "ui-design");
  await expect(object.locator("iframe")).toBeVisible();
  const before = await position(object);
  await drag(page, object, 64, 40);
  expect(await position(object)).not.toEqual(before);
  await object.dblclick({ position: { x: 45, y: 80 } });
  await expect(
    page.getByRole("button", { name: "요소 선택 중", exact: true }),
  ).toBeVisible();
  await expect(object.locator(":scope > .object-body")).not.toHaveAttribute(
    "inert",
    "",
  );
  await page.getByRole("button", { name: "요소 선택 중", exact: true }).click();
  await expect(object.locator(":scope > .object-body")).toHaveAttribute(
    "inert",
    "",
  );
  await page.getByRole("button", { name: "요소 선택", exact: true }).click();
  await expect(object.locator(":scope > .object-body")).not.toHaveAttribute(
    "inert",
    "",
  );
});

test("섹션 테두리는 핸들 없이 이동하며 내부 작업물을 가리지 않는다", async ({
  page,
}) => {
  await start(page);
  const section = await add(page, "섹션", "section");
  const box = (await section.boundingBox())!;
  const before = await position(section);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height + 47, {
    steps: 5,
  });
  await page.mouse.up();
  expect(await position(section)).not.toEqual(before);
  const note = await add(page, "포스트잇", "sticky");
  await note.click();
  await expect(note).toHaveClass(/selected/);
  await expect(section).not.toHaveClass(/selected/);
});
