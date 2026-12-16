import { test, expect, type Page, type Locator } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { attemptArtifact } from "./artifacts";

const canvas = (p: Page) => p.getByTestId("canvas-surface");
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const slider = (p: Page) => p.getByRole("slider", { name: "주파수" });
const parameter = (p: Page) => p.locator('[data-ade="parameter"]').first();
const cables = (p: Page) => p.locator("g[data-channel]");
const opacity = async (l: Locator) =>
  l.evaluate((e) => Number(getComputedStyle(e).opacity));
async function template(p: Page, name = "오브젝트 연결") {
  await p.goto("/");
  await openPersonalProject(p);
  if (!name) await button(p, "새 캔버스").first().click();
  else {
    await button(p, "템플릿…").click();
    await button(p, name + "로 시작").click();
  }
  await expect(canvas(p)).toBeVisible();
}
async function drag(p: Page, item: Locator, dx: number, dy: number) {
  const b = (await item.boundingBox())!;
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 10 });
  await p.mouse.up();
}
test.use({ viewport: { width: 1440, height: 900 } });
test("직접 조작과 연결선 · 콘텐츠, 호버, 선택, 보기 기억", async ({
  page: p,
}) => {
  await template(p);
  await expect(slider(p)).toBeVisible();
  await p.mouse.move(580, 162);
  const a = p.locator(
      'g[data-channel-from="' +
        (await parameter(p).getAttribute("data-object-id")) +
        '"]',
    ),
    b = p.locator(
      'g[data-channel-to="' +
        (await p
          .locator('[data-ade="metric"]')
          .getAttribute("data-object-id")) +
        '"]',
    );
  await expect(cables(p)).toHaveCount(2);
  await p.screenshot({
    path: attemptArtifact("quiet-rest.png"),
  });
  await expect(parameter(p)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect.poll(() => opacity(a)).toBeLessThan(0.75);
  expect(await opacity(a)).toBeGreaterThan(0.1);
  await slider(p).hover();
  await expect(button(p, "출력 연결")).toBeVisible();
  await expect.poll(() => opacity(a)).toBe(1);
  await expect.poll(() => opacity(b)).toBeLessThan(0.75);
  await p.screenshot({
    path: attemptArtifact("quiet-hover.png"),
  });
  await button(p, "보기").click();
  await button(p, "관련 연결선만 보기").click();
  await p.mouse.move(650, 176);
  await expect.poll(() => opacity(a)).toBe(0);
  await expect(a).toHaveCSS("pointer-events", "none");
  const before = await slider(p).inputValue();
  await drag(p, slider(p), 44, 0);
  expect(await slider(p).inputValue()).not.toBe(before);
  await expect.poll(() => opacity(a)).toBe(1);
  await expect.poll(() => opacity(b)).toBe(0);
  await canvas(p).click({ position: { x: 660, y: 98 } });
  await expect.poll(() => opacity(a)).toBe(0);
  await p.screenshot({
    path: attemptArtifact("quiet-minimal.png"),
  });
  await p.reload();
  await openPersonalProject(p);
  await p
    .locator(".personal-recent-grid")
    .getByRole("button", { name: /오브젝트 연결/ })
    .click();
  await expect(slider(p)).toBeVisible();
  await p.mouse.move(870, 150);
  await expect(canvas(p)).toHaveAttribute("data-wires", "related");
  await expect.poll(() => opacity(a)).toBe(0);
  await parameter(p).click({ position: { x: 8, y: 12 } });
  await p.mouse.move(800, 160);
  await expect.poll(() => opacity(a)).toBe(1);
  await expect.poll(() => opacity(b)).toBe(0);
  await button(p, "보기").click();
  await expect(button(p, "관련 연결선만 보기")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(p, "관련 연결선만 보기").click();
  await expect.poll(() => opacity(b)).toBeGreaterThan(0.1);
});
test("이동 핸들, 보조키, 실행 취소는 매개변수를 변경하지 않는다", async ({
  page: p,
}) => {
  await template(p);
  const node = parameter(p);
  await slider(p).hover();
  const before = await slider(p).inputValue();
  const y = (await node.boundingBox())!.y;
  const handle = node.getByRole("button", { name: "주파수 이동" });
  await expect(handle).toBeVisible();
  await drag(p, handle, 0, 92);
  expect((await node.boundingBox())!.y - y).toBeGreaterThan(80);
  await p.keyboard.press("Control+z");
  await expect.poll(async () => (await node.boundingBox())!.y).toBe(y);
  await p.keyboard.down("Meta");
  await drag(p, slider(p), 42, -86);
  await p.keyboard.up("Meta");
  expect((await node.boundingBox())!.y - y).toBeLessThan(-70);
  await expect(slider(p)).toHaveValue(before);
  await p.keyboard.press("Control+z");
  await expect.poll(async () => (await node.boundingBox())!.y).toBe(y);
  await drag(p, slider(p), 54, 0);
  await expect(slider(p)).not.toHaveValue(before);
  expect((await node.boundingBox())!.y).toBe(y);
});
test("선택하기 전에 출력에서 직접 새 메트릭 생성", async ({ page: p }) => {
  await template(p);
  await slider(p).hover();
  await expect(p.locator(".canvas-object.selected")).toHaveCount(0);
  const plug = button(p, "출력 연결");
  await expect(plug).toBeVisible();
  await drag(p, plug, 35, 255);
  await expect(p.locator(".ade-drop-menu:popover-open")).toBeVisible({
    timeout: 2800,
  });
  await p
    .locator(".ade-drop-menu:popover-open")
    .getByRole("button", { name: /메트릭/ })
    .first()
    .click();
  await expect(cables(p)).toHaveCount(3);
  await expect(p.locator(".signal-metric")).toHaveCount(2);
  await p.keyboard.press("Escape");
  await canvas(p).focus();
  await p.keyboard.press("Control+z");
  await expect(cables(p)).toHaveCount(2);
});
test("조절기를 사용한 직후에도 Space는 값 대신 캔버스를 이동한다", async ({
  page: p,
}) => {
  await template(p);
  const first = slider(p);
  await first.click({ position: { x: 34, y: 10 } });
  await expect(first).toBeFocused();
  const value = await first.inputValue();
  const entries = p.locator(".canvas-world");
  const read = () =>
    entries.evaluate((el) =>
      new DOMMatrix(getComputedStyle(el).transform)
        .toFloat64Array()
        .slice(12, 14)
        .join(","),
    );
  const before = (await read()).split(",").map(Number);
  await p.keyboard.down("Space");
  await drag(p, first, 63, 22);
  await p.keyboard.up("Space");
  await expect(first).toHaveValue(value, { timeout: 1800 });
  const moved = (await read()).split(",").map(Number);
  expect(moved[0] - before[0]).toBeCloseTo(63, 0);
  expect(moved[1] - before[1]).toBeCloseTo(22, 0);
  await drag(p, first, -35, 0);
  await expect(first).not.toHaveValue(value);
});
test("이동 중 Esc·창 전환은 위치를 되돌리고 다음 조작은 정상 동작한다", async ({
  page: p,
}) => {
  await template(p);
  const node = parameter(p),
    range = slider(p);
  const before = await node.boundingBox();
  const value = await range.inputValue();
  for (const action of ["escape", "blur"]) {
    await range.hover();
    const handle = node.getByRole("button", { name: "주파수 이동" });
    const b = (await handle.boundingBox())!;
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down();
    await p.mouse.move(b.x + 98, b.y + 90, { steps: 7 });
    await expect.poll(() => node.boundingBox()).not.toEqual(before);
    if (action === "escape") await p.keyboard.press("Escape");
    else await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    await p.mouse.up();
    await expect
      .poll(() => node.boundingBox(), { timeout: 1850 })
      .toEqual(before);
    await expect(range).toHaveValue(value);
  }
  await drag(p, range, 68, 0);
  await expect(range).not.toHaveValue(value);
});
