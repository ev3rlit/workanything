import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 14000 });

export async function run({
  page,
  read,
  apply,
  shot,
  button,
  evidence,
  mark,
  reopen,
}) {
  const all = async () => (await read()).objects;
  const source = {
    ...tool("parameter", "진폭", 100, 4200, {
      value: 3,
      min: 0,
      max: 10,
      step: 0.1,
    }),
    width: 250,
    height: 130,
  };
  const metric = (title, x) => ({
    ...tool("metric", title, x, 4175),
    width: 290,
    height: 180,
  });
  const first = metric("초기 측정", 1560),
    second = metric("다른 위치", 2990);
  await apply(create([source, first, second]));
  const surface = () => page.locator(".canvas-surface").first();
  const world = () => page.locator(".canvas-world").first();
  const card = (o) => page.locator('[data-object-id="' + o.id + '"]').first();
  const value = (o) => card(o).locator(".signal-metric output");
  const camera = () =>
    world().evaluate((el) => {
      const m = new DOMMatrix(el.style.transform);
      return { x: m.e, y: m.f, zoom: m.a };
    });
  const route = async () =>
    (await all()).find((o) => o.data.channel && o.data.fromId === source.id);
  const reveal = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  await expect
    .poll(async () => {
      await reveal(source.id);
      return card(source).isVisible();
    })
    .toBe(true);
  const controls = (name) => button(page, name);
  const output = () => controls("출력 연결");
  await expect(output()).toBeVisible();
  const initial = await camera(),
    bounds = await surface().boundingBox();
  const edge = bounds.x + bounds.width - 2;
  const mid = bounds.y + bounds.height / 2;
  const left = async (o) => bounds.x + (await camera()).x + initial.zoom * o.x;
  assert.ok((await left(first)) > edge + 240);
  const dragToEdge = async (handle) => {
    const b = await handle.boundingBox();
    assert.ok(b);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge, mid, { steps: 10 });
    await expect(page.locator(".ade-wire-draft")).toHaveCount(1);
  };
  const waitForPan = async (start) => {
    await expect
      .poll(async () => start.x - (await camera()).x, {
        intervals: [45, 60, 90],
      })
      .toBeGreaterThan(125);
    const next = await camera();
    assert.equal(next.y, start.y);
    assert.equal(next.zoom, start.zoom);
    return next;
  };
  const arriveAt = async (o) => {
    await expect
      .poll(() => left(o), { intervals: [40, 70, 90] })
      .toBeLessThan(edge - 337);
    await page.mouse.move((await left(o)) + 35, mid);
    await expect(card(o)).toBeVisible();
    await expect(page.locator(".ade-wire-draft circle[r='8']")).toHaveCount(1);
    const stop = await camera();
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(true)),
            ),
          ),
        ),
    );
    assert.deepEqual(await camera(), stop);
    return stop;
  };
  await dragToEdge(output());
  const panned = await waitForPan(initial);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(camera).toEqual(initial);
  await expect(page.locator(".ade-wire-draft")).toHaveCount(0);
  assert.equal(await route(), undefined);
  await expect(card(source)).toHaveClass(/\bselected\b/);
  await dragToEdge(output());
  await waitForPan(initial);
  await page.mouse.move(edge - 200, mid + 210);
  await page.mouse.up();
  const picker = page.locator(".ade-wire-menu:popover-open");
  const onlyPicker = async () => {
    const original = page.locator(
      ".canvas-context-toolbar:has(.ade-drop-menu:popover-open)",
    );
    await expect(original).toHaveCount(1);
    await expect(original).toBeHidden();
    await expect(picker).toBeVisible();
    await expect(page.locator(".ade-wire-draft")).toHaveCount(1);
  };
  await onlyPicker();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect.poll(camera).toEqual(initial);
  assert.equal(await route(), undefined);
  mark(
    "edge pan and blank-area picker both canceled with Escape, exact original camera, selection, zoom and document retained",
  );
  await dragToEdge(output());
  await arriveAt(first);
  await page.mouse.up();
  await onlyPicker();
  await expect(button(picker, "초기 측정 · 값 → 숫자")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect.poll(camera).toEqual(initial);
  await expect(page.locator(".ade-wire-draft")).toHaveCount(0);
  await expect(output()).toBeVisible();
  assert.equal(await route(), undefined);
  mark(
    "canceling a multi-port choice removed only the proposed wire and restored the previous camera",
  );
  await dragToEdge(output());
  const reached = await arriveAt(first);
  await shot("reach-connection");
  await page.mouse.up();
  await onlyPicker();
  await expect(page.locator(".ade-wire-draft circle")).toHaveCount(1);
  await expect(picker.getByRole("button")).toHaveCount(2);
  await expect(button(picker, "초기 측정 · 값 → 숫자")).toBeFocused();
  const dropX = (await left(first)) + 35;
  const pickBounds = await picker.boundingBox();
  assert.ok(
    Math.abs(pickBounds.x - dropX) < 30 && Math.abs(pickBounds.y - mid) < 28,
  );
  await shot("reach-options");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await route())?.data.toId).toBe(first.id);
  await expect(card(first)).toHaveClass(/\bselected\b/);
  const wire = await route();
  await expect(value(first)).toHaveText("3");
  assert.deepEqual(await camera(), reached);
  const path = page
    .locator('[data-connector-id="' + wire.id + '"] path')
    .first();
  const choose = async () => {
    const point = await path.evaluate((p) => {
      const at = p
        .getPointAtLength(p.getTotalLength() - 90)
        .matrixTransform(p.getScreenCTM());
      return { x: at.x, y: at.y };
    });
    await page.mouse.click(point.x, point.y);
    await expect(controls("입력 옮기기")).toBeVisible();
  };
  await choose();
  assert.ok((await left(second)) > edge + 250);
  await dragToEdge(controls("입력 옮기기"));
  await waitForPan(reached);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(camera).toEqual(reached);
  assert.equal((await route()).data.toId, first.id);
  await expect(value(first)).toHaveText("3");
  await dragToEdge(controls("입력 옮기기"));
  const moved = await arriveAt(second);
  assert.equal((await route()).data.toId, first.id);
  await expect(page.locator(".ade-plug[data-dragging]")).toHaveCount(1);
  await shot("reach-rewire");
  await page.mouse.up();
  await expect.poll(async () => (await route())?.data.toId).toBe(second.id);
  await expect(value(second)).toHaveText("3");
  assert.equal((await route()).id, wire.id);
  assert.deepEqual(await camera(), moved);
  await controls("실행 취소").click();
  await expect.poll(async () => (await route())?.data.toId).toBe(first.id);
  await controls("다시 실행").click();
  await expect.poll(async () => (await route())?.data.toId).toBe(second.id);
  evidence.edgePan = {
    initial,
    panned,
    reached,
    moved,
    pickBounds,
    bounds,
    wire: wire.id,
    first: first.id,
    second: second.id,
  };
  mark(
    "dragged across two offscreen destinations without releasing the captured endpoint, stopped in the center, original route remained until drop, undo and redo kept its ID",
  );
  page = await reopen();
  await reveal(second.id);
  await expect(value(second)).toHaveText("3");
  assert.equal((await route()).id, wire.id);
  assert.equal((await route()).data.toId, second.id);
  mark("same telemetry and rerouted link after reopening .wa");
}
