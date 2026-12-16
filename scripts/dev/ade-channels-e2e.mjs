import { expect } from "@playwright/test";
import assert from "node:assert/strict";
export async function run({
  page,
  read,
  apply,
  shot,
  button,
  mark,
  evidence,
  reopen,
  app,
}) {
  const initial = await read();
  const entity = (key) => initial.objects.find((o) => o.data.ade?.tool === key);
  const parameter = entity("parameter"),
    metric = entity("metric"),
    formula = entity("formula");
  const object = (id) => page.locator('[data-object-id="' + id + '"]').first();
  const scalar = () => object(parameter.id),
    chart = () => object(metric.id),
    fn = () => object(formula.id);
  const connections = async () =>
    (await read()).objects.filter((o) => o.data.channel);
  const current = async () =>
    (await read()).objects.find((o) => o.id === parameter.id).data.ade.value;
  const path = () => chart().locator(".signal-plot path").last();
  const graph = async () => await path().getAttribute("d");
  const click = async (item) => item.click({ position: { x: 35, y: 26 } });
  const edit = async (item) => item.dblclick({ position: { x: 35, y: 26 } });
  const leave = async () => page.keyboard.press("Escape");
  const focusCanvas = async () => page.locator(".canvas-surface").focus();
  await expect(path()).toBeVisible({ timeout: 20000 });
  await expect(fn().locator(".katex")).toBeVisible();
  const baseline = await graph();
  assert.equal(baseline.match(/L/g).length, 200);
  await expect(chart().locator(".signal-metric")).toHaveAttribute(
    "data-status",
    "connected",
  );
  assert.equal((await connections()).length, 2);
  evidence.previewButtons = await page.locator(".ade button:visible").count();
  assert.equal(evidence.previewButtons, 0);
  await shot("channels-canvas");
  await click(scalar());
  await page.keyboard.press("Enter");
  const knob = scalar().getByRole("slider", { name: "주파수" });
  await expect(knob).toBeEnabled();
  await knob.press("ArrowRight");
  await expect.poll(current).toBe(1.3);
  await expect.poll(graph).not.toBe(baseline);
  const box = await knob.boundingBox();
  await page.mouse.move(box.x + box.width * 0.28, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height / 2, {
    steps: 13,
  });
  await expect(scalar().getByLabel("직접 입력")).toHaveValue("3");
  const pathValues = (await graph())
    .slice(1)
    .split("L")
    .map((p) => Number(p.split(" ")[1]));
  for (let i = 0; i < pathValues.length; i++)
    assert.ok(
      Math.abs(
        pathValues[i] - (80 - 72 * Math.sin((2 * Math.PI * 3 * i) / 100)),
      ) < 0.08,
      "incorrect sample " + i,
    );
  await shot("channels-drag");
  assert.equal(await current(), 1.3);
  await page.mouse.up();
  await expect.poll(current).toBeGreaterThan(2.7);
  const last = await current();
  await leave();
  await button(page, "실행 취소").click();
  await expect.poll(current).toBe(1.3);
  await button(page, "다시 실행").click();
  await expect.poll(current).toBe(last);
  evidence.inputs = { start: 1.25, key: 1.3, drag: last };
  mark(
    "no preview buttons; Enter and arrow edit; preview during drag did not persist; one undo and redo",
  );
  const inspect = async () => {
    const wire = (await connections()).find((w) => w.data.toId === metric.id);
    const line = page
      .locator('[data-connector-id="' + wire.id + '"] path')
      .first();
    const point = await line.evaluate((el) => {
      const pos = el
        .getPointAtLength(el.getTotalLength() * 0.5)
        .matrixTransform(el.getScreenCTM());
      return { x: pos.x, y: pos.y };
    });
    await page.mouse.click(point.x, point.y);
    await button(page, "연결 해제").first().click();
    await expect.poll(async () => (await connections()).length).toBe(1);
    await expect(chart().locator(".signal-metric")).toHaveAttribute(
      "data-status",
      "unlinked",
    );
  };
  await inspect();
  await click(fn());
  const handle = button(page, "출력 연결");
  const from = await handle.boundingBox(),
    to = await chart().boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 12, to.y + to.height / 2, { steps: 8 });
  await expect(page.locator(".ade-wire-draft")).toBeVisible();
  await shot("channels-wire");
  await page.mouse.up();
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  await menu()
    .getByRole("button", { name: /함숫값/ })
    .first()
    .click();
  await expect(path()).toBeVisible();
  await expect.poll(async () => (await connections()).length).toBe(2);
  mark(
    "removed a live wire, stale data disappeared, drag to compatible receiver, choose one of multiple ports",
  );
  await inspect();
  await click(chart());
  await button(page, "입력 연결").press("Enter");
  await menu()
    .getByRole("button", { name: /함숫값/ })
    .first()
    .press("Enter");
  await expect(path()).toBeVisible();
  await edit(chart());
  await chart().getByLabel("그래프 탐색").press("ArrowRight");
  await expect(chart().locator(".signal-tip")).toBeVisible();
  await shot("channels-keyboard");
  await leave();
  await apply([
    {
      type: "patch",
      id: parameter.id,
      changes: { data: { ade: { ...parameter.data.ade, value: 2 } } },
    },
  ]);
  await expect(fn().locator(".signal-arg")).toContainText("2", {
    timeout: 20000,
  });
  await expect
    .poll(async () => {
      const d = await graph();
      return Number(d.split("L")[25].split(" ")[1]);
    })
    .toBeCloseTo(80, 1);
  mark(
    "keyboard connection and crosshair, live CLI update f(0.25)=sin(pi)=0 matches the graph midline",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await focusCanvas();
  await edit(scalar());
  await scalar().getByRole("slider", { name: "주파수" }).press("ArrowRight");
  await expect.poll(current).toBe(2.05);
  await leave();
  page = await reopen();
  await expect(path()).toBeVisible({ timeout: 20000 });
  await expect(fn().locator(".signal-arg")).toContainText("2.05");
  const saved = await connections();
  assert.equal(saved.length, 2);
  for (const w of saved)
    assert.deepEqual(Object.keys(w.data.channel).sort(), [
      "contract",
      "input",
      "mode",
      "namespace",
      "output",
    ]);
  assert.ok(
    !JSON.stringify(
      (await read()).objects.filter((o) => o.kind === "ade"),
    ).includes("packet"),
  );
  evidence.links = saved.map((o) => o.data.channel);
  await shot("channels-reopen");
  mark(
    "reduced motion; reopen with only port contracts and source settings persisted, graph recomputed",
  );
}
