import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
const expect = base.configure({ timeout: 12000 });

export async function run({
  page,
  read,
  button,
  shot,
  evidence,
  mark,
  reopen,
}) {
  const surface = () => page.getByTestId("canvas-surface");
  const rail = () =>
    page.getByRole("toolbar", { name: "캔버스 도구", exact: true });
  const direct = () =>
    page.getByRole("slider", { name: "주파수", exact: true });
  const graph = () => page.locator(".signal-plot path").last();
  const restore = () => button(page, "도구 표시");
  const press = (key) => page.keyboard.press(key);
  const toggle = () => press("ControlOrMeta+Backslash");
  const view = async (name) => {
    await button(page, "보기").click();
    const menu = page.getByRole("region", { name: "보기", exact: true });
    await button(menu, name).click();
  };
  const inspect = () =>
    surface().evaluate((node) => {
      const b = node.getBoundingClientRect();
      const style = getComputedStyle(node.querySelector(".canvas-world"));
      const world = new DOMMatrixReadOnly(style.transform);
      return {
        bounds: [b.x, b.y, b.width, b.height],
        win: [innerWidth, innerHeight],
        zoom: world.a,
        x: (b.width / 2 - world.e) / world.a,
        y: (b.height / 2 - world.f) / world.d,
        buttons: [...document.querySelectorAll("button")]
          .filter((b) => b.checkVisibility({ visibilityProperty: true }))
          .map((b) => b.ariaLabel || b.title || b.textContent.trim())
          .slice(0, 45),
      };
    });
  // The fixture wrote a real CLI command by this same owner. Let its undo
  // arrive before reopening into an empty per-session history.
  await expect(button(page, "실행 취소")).toBeEnabled();
  await expect(rail().locator(":scope>button:visible")).toHaveCount(5);
  page = await reopen();
  const initial = await read();
  const value = async () =>
    (await read()).objects.find((o) => o.data.ade?.tool === "parameter").data
      .ade.value;
  await expect(direct()).toHaveValue("1.25");
  await expect(graph()).toBeVisible();
  const initialPath = await graph().getAttribute("d");
  const normal = await inspect();
  evidence.quiet = { normal };
  console.log("normal", JSON.stringify(normal));
  await expect(rail().locator(":scope>button:visible")).toHaveCount(3);
  await expect(button(page, "포스트잇 추가")).toHaveCount(0);
  await shot("compact-tools");
  await button(page, "오브젝트 더 보기").click();
  const add = page.locator(".editor-menu-panel:popover-open");
  for (const name of ["포스트잇", "텍스트", "사각형", "펜 자유그리기"])
    await expect(button(add, name)).toBeVisible();
  await add.getByLabel("추가할 오브젝트 검색").fill("펜");
  await press("Enter");
  await expect(rail().getByLabel("펜 두께")).toBeVisible();
  await press("Escape");
  await expect(rail().locator(":scope>button:visible")).toHaveCount(3);
  await expect(rail().getByLabel("펜 두께")).toHaveCount(0);
  mark(
    "three idle tools, drawing and common objects in add, pen via keyboard search and Escape without any edit",
  );
  const unchanged = async () =>
    assert.deepEqual((await read()).objects, initial.objects);
  await unchanged();

  await view("레이어 패널");
  const layers = page.getByRole("listbox", { name: "캔버스 오브젝트" });
  await expect(layers).toBeVisible();
  const prior = await inspect();
  const before = await layers.boundingBox();
  const track = await direct().elementHandle();
  const panel = await layers.elementHandle();
  const mode = async () => {
    await expect(restore()).toBeVisible();
    await expect(surface()).toBeFocused();
    await expect(rail()).toBeHidden();
    await expect(layers).toBeHidden();
    await expect(button(page, "문서 메뉴")).toBeHidden();
    const after = await inspect();
    console.log("isolated", JSON.stringify(after));
    assert.deepEqual(after.bounds, [0, 0, ...after.win]);
    assert.deepEqual(after.buttons, ["도구 표시"]);
    assert.equal(after.zoom, prior.zoom);
    for (const axis of ["x", "y"])
      assert(Math.abs(after[axis] - prior[axis]) < 1, "centre " + axis);
    return after;
  };
  await view("도구 숨기기");
  const only = await mode();
  await expect(direct()).toBeVisible();
  await shot("canvas-only");
  await press("ControlOrMeta+k");
  const search = page.getByRole("dialog", { name: "명령 검색" });
  await expect(search).toBeVisible();
  await search.getByLabel("명령 검색어").fill("함수");
  await press("Escape");
  await expect(search).toBeHidden();
  await expect(restore()).toBeVisible();
  await expect(surface()).toBeFocused();
  await press("Escape");
  await expect(restore()).toHaveCount(0);
  await expect(layers).toBeVisible();
  assert.deepEqual(await layers.boundingBox(), before);
  assert(await panel.evaluate((el) => el.isConnected));
  assert(await track.evaluate((el) => el.isConnected));
  await expect(surface()).toBeFocused();
  const restored = await inspect();
  assert.deepEqual(restored, prior);
  await unchanged();
  Object.assign(evidence.quiet, {
    prior,
    only,
    restored,
    panelBefore: before,
    retained: true,
  });
  await shot("canvas-return");
  mark(
    "one return button, same centre, command menu and Escape in order; identical panel, canvas, slider DOM and document after return",
  );

  await toggle();
  await mode();
  const box = await direct().boundingBox();
  await page.mouse.click(box.x + box.width * 0.72, box.y + box.height / 2);
  await expect.poll(value).toBe(3);
  await expect.poll(() => graph().getAttribute("d")).not.toBe(initialPath);
  await shot("canvas-adjust");
  await restore().click();
  await expect(surface()).toBeFocused();
  await expect(layers).toBeVisible();
  await expect(rail().locator(":scope>button:visible")).toHaveCount(5);
  await button(page, "실행 취소").click();
  await expect.poll(value).toBe(1.25);
  await expect(graph()).toHaveAttribute("d", initialPath);
  await unchanged();
  mark(
    "keyboard and pointer toggle, actual slider and graph changed in isolation, one undo restored both; no view command in undo",
  );

  await surface().focus();
  await toggle();
  await expect(restore()).toBeVisible();
  page = await reopen();
  await expect(restore()).toHaveCount(0);
  await expect(rail()).toBeVisible();
  await expect(
    page.getByRole("listbox", { name: "캔버스 오브젝트" }),
  ).toBeVisible();
  await expect(direct()).toHaveValue("1.25");
  await expect
    .poll(async () => Math.abs((await inspect()).x - prior.x))
    .toBeLessThan(1);
  await unchanged();
  mark(
    "reopening the file while isolated restores the ordinary workspace and camera with the layer panel",
  );
}
