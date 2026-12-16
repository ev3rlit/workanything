import { expect } from "@playwright/test";
import assert from "node:assert/strict";
export async function run({
  page,
  read,
  shot,
  button,
  mark,
  evidence,
  reopen,
}) {
  const list = async () => (await read()).objects;
  const defaults = await list();
  const ids = new Set(defaults.map((o) => o.id));
  const slider = defaults.find((o) => o.data.ade?.tool === "parameter");
  const outer = (id) => page.locator('[data-object-id="' + id + '"]').first();
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  const drag = async (item, inlet, point) => {
    await outer(item.id).click({ position: { x: 34, y: 23 } });
    const handle = button(page, inlet ? "입력 연결" : "출력 연결");
    const area = await handle.boundingBox();
    assert.ok(area);
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(...point, { steps: 14 });
    await page.mouse.up();
    await expect(menu()).toBeVisible();
    await expect
      .poll(async () => {
        const rect = await menu().boundingBox();
        return (
          !!rect &&
          rect.x >= 12 &&
          rect.y >= 12 &&
          rect.x + rect.width <= 1438 &&
          rect.y + rect.height <= 938 &&
          Math.abs(rect.x - point[0]) <= 1
        );
      })
      .toBe(true);
  };
  const additions = async () => (await list()).filter((o) => !ids.has(o.id));
  await drag(slider, false, [550, 685]);
  await expect(menu().getByRole("button")).toHaveCount(3);
  await shot("compose-drop");
  await page.keyboard.press("Escape");
  await expect(menu()).toHaveCount(0);
  assert.equal((await additions()).length, 0);
  await drag(slider, false, [550, 685]);
  await button(menu(), "함수 추가 · 값").click();
  await expect.poll(async () => (await additions()).length).toBe(2);
  const func = (await additions()).find((o) => o.kind === "ade"),
    wire = (await additions()).find((o) => o.kind === "connector");
  assert.equal(wire.data.fromId, slider.id);
  assert.equal(wire.data.toId, func.id);
  assert.equal(wire.data.channel.input, "a");
  assert.equal(func.data.ade.formula, "a*x");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await additions()).length).toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await additions()).length).toBe(2);
  mark(
    "blank drop offers only state bindings; Escape leaves the document untouched, new function and connection undo in one edit",
  );
  await drag(func, false, [900, 740]);
  await button(menu(), "메트릭 추가 · 함숫값").click();
  const output = async () =>
    (await additions()).find((o) => o.data.ade?.tool === "metric");
  await expect.poll(output).toBeTruthy();
  const metric = await output();
  await expect(outer(metric.id).locator(".signal-metric")).toHaveAttribute(
    "data-status",
    "connected",
  );
  const values = () => outer(metric.id).locator(".signal-y").textContent();
  await expect.poll(values).toContain("2.5");
  await shot("compose-created");
  await drag(func, true, [172, 765]);
  await expect(button(menu(), "매개변수 추가 · a")).toHaveCount(0);
  await expect(button(menu(), "함수 추가 · x")).toBeVisible();
  await button(menu(), "함수 추가 · x").click();
  await expect.poll(async () => (await additions()).length).toBe(6);
  const added = await additions();
  const inputs = added.filter((o) => o.data.toId === func.id);
  assert.equal(inputs.length, 2);
  const x = inputs.find((o) => o.data.channel.input === "x");
  assert.ok(
    x &&
      added.some(
        (o) => o.id === x.data.fromId && o.data.ade?.tool === "formula",
      ),
  );
  await expect(outer(metric.id).locator(".signal-metric")).toHaveAttribute(
    "data-status",
    "connected",
  );
  const paths = async () =>
    outer(metric.id).locator(".signal-plot path").last().getAttribute("d");
  await expect.poll(async () => (await paths()).match(/L/g).length).toBe(200);
  const samples = (await paths())
    .slice(1)
    .split("L")
    .map((p) => Number(p.split(" ")[1]));
  assert.equal(samples.length, 201);
  await expect
    .poll(async () => {
      const actual = (await paths())
        .slice(1)
        .split("L")
        .map((p) => Number(p.split(" ")[1]));
      return Math.max(
        ...actual.map((y, i) =>
          Math.abs(y - (80 - 72 * Math.sin((2 * Math.PI * i) / 100))),
        ),
      );
    })
    .toBeLessThan(0.08);
  evidence.inserted = added.map((o) => ({
    id: o.id,
    kind: o.kind,
    tool: o.data.ade?.tool,
    x: o.x,
    y: o.y,
    width: o.width,
    height: o.height,
    wire: o.data.channel,
  }));
  for (const a of added.filter((o) => o.kind === "ade")) {
    for (const b of [...defaults, ...added].filter(
      (o) => o.id !== a.id && o.kind === "ade",
    )) {
      assert.ok(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
      );
    }
  }
  await shot("compose-reverse");
  mark(
    "downstream graph and reverse source creation skip occupied inputs, avoid collisions and produce all 201 expected points",
  );
  page = await reopen();
  await expect(outer(metric.id).locator(".signal-metric")).toHaveAttribute(
    "data-status",
    "connected",
  );
  assert.equal((await additions()).length, 6);
  await expect(page.locator(".ade button:visible")).toHaveCount(0);
  mark(
    "three new objects and typed connections survive restart, no in-object controls in preview",
  );
}
