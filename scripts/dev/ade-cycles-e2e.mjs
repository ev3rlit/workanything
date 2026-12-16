import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { create, tool, wire } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 14000 });

export async function run({ page, read, apply, shot, button, evidence, mark }) {
  const stage = (label, x, y) => ({
    ...tool("formula", label, x, y, {
      formula: "a*x+b",
      from: 0,
      to: 1,
      count: 11,
    }),
    width: 240,
    height: 128,
  });
  const a = stage("시작값", 250, 4200);
  const b = stage("중간값", 594, 4200);
  const c = stage("결과값", 938, 4200);
  const d = stage("다음 계산", 938, 4440);
  const alt = stage("별도 계산", 250, 4440);
  const routes = [
    wire(a, "last", b, "a"),
    wire(b, "last", c, "a"),
    wire(c, "last", d, "a"),
  ];
  await apply(create([a, b, c, d, alt, ...routes]));
  const previous = (await read()).objects;
  const card = (o) => page.locator('[data-object-id="' + o.id + '"]').first();
  const select = async (o) => {
    await expect
      .poll(async () => {
        await page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", { detail: { id } }),
            ),
          o.id,
        );
        return card(o).isVisible();
      })
      .toBe(true);
    await expect(card(o)).toHaveClass(/\bselected\b/);
    await page
      .locator(".canvas-world")
      .first()
      .evaluate((el) =>
        Promise.allSettled(el.getAnimations().map((a) => a.finished)),
      );
    await expect(button(page, "출력 연결")).toBeVisible();
  };
  const path = (route) =>
    page.locator('[data-connector-id="' + route.id + '"] path').first();
  const choose = async (route) => {
    const p = await path(route).evaluate((el) => {
      const pt = el
        .getPointAtLength(el.getTotalLength() * 0.5)
        .matrixTransform(el.getScreenCTM());
      return { x: pt.x, y: pt.y };
    });
    await page.mouse.click(p.x, p.y);
    await expect(button(page, "입력 옮기기")).toBeVisible();
  };
  const move = async (name, target) => {
    const b = await button(page, name).boundingBox(),
      t = await card(target).boundingBox();
    assert.ok(b && t);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 9 });
    await expect(page.locator(".ade-wire-draft")).toBeVisible();
  };
  const noChange = async () => {
    await page.mouse.up();
    await expect(page.locator(".ade-wire-error")).toContainText("순환");
    await expect(page.locator(".ade-wire-menu:popover-open")).toHaveCount(0);
    assert.deepEqual((await read()).objects, previous);
    await button(page, "오류 닫기").click();
  };
  await select(b);
  await expect(path(routes[2])).toBeAttached();
  await move("출력 연결", a);
  await shot("cycle-draft");
  await expect(page.locator(".ade-wire-draft path")).toHaveAttribute(
    "stroke-dasharray",
    "5 5",
  );
  await expect(page.locator(".ade-wire-draft circle[r='8']")).toHaveCount(0);
  await noChange();
  await button(page, "출력 연결").press("Enter");
  const picker = page.locator(".ade-wire-menu:popover-open");
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("button", { name: /시작값.*→/ })).toHaveCount(
    0,
  );
  await expect(
    picker.getByRole("button", { name: /별도 계산.*→/ }).first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await move("입력 연결", d);
  await noChange();
  mark(
    "forward drag, reverse two-hop drag and the keyboard picker rejected back edges before a port was selected, server data unchanged",
  );
  await choose(routes[2]);
  await move("입력 옮기기", a);
  await expect(page.locator(".ade-wire-draft path")).toHaveAttribute(
    "stroke-dasharray",
    "5 5",
  );
  await shot("cycle-rewire");
  await noChange();
  await move("입력 옮기기", alt);
  await expect(page.locator(".ade-wire-draft circle[r='8']")).toHaveCount(1);
  await page.mouse.up();
  await expect(picker).toBeVisible();
  await expect(page.locator(".ade-wire-draft[data-rewire]")).toBeVisible();
  await expect(
    page.locator(".canvas-context-toolbar:has(.ade-drop-menu:popover-open)"),
  ).toBeHidden();
  await expect(picker.getByRole("button").first()).toBeFocused();
  await shot("cycle-recovery");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  assert.deepEqual((await read()).objects, previous);
  await move("입력 옮기기", alt);
  await page.mouse.up();
  await expect(picker.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Enter");
  const latest = async () =>
    (await read()).objects.find((o) => o.id === routes[2].id);
  await expect.poll(async () => (await latest()).data.toId).toBe(alt.id);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await latest()).data.toId).toBe(d.id);
  evidence.cycle = {
    inputs: routes.map((w) => w.data),
    nodes: 5,
    links: 3,
    restored: (await latest()).data,
  };
  mark(
    "same-ID rewire rejected a two-hop cycle, kept old delivery during a valid two-port wait, Escape left it unchanged, Enter and undo restored the original ID",
  );
}
