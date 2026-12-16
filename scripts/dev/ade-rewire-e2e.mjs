import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 15000 });
export async function run({
  page,
  read,
  apply,
  button,
  shot,
  evidence,
  reopen,
  mark,
}) {
  const initial = await read();
  const node = (key) => initial.objects.find((o) => o.data.ade?.tool === key);
  const chart = node("metric"),
    param = node("parameter"),
    f = node("formula");
  const w = initial.objects.find(
    (o) => o.data.channel && o.data.toId === chart.id,
  );
  const line = {
    ...tool("formula", "거리 제곱", f.x, f.y + 250, {
      formula: "x^2",
      from: 0,
      to: 2,
      count: 201,
    }),
    width: f.width,
    height: f.height,
  };
  const other = {
    ...tool("metric", "새 그래프", chart.x, chart.y + 304),
    width: chart.width,
    height: 220,
  };
  await apply(create([line, other]));
  const card = (o) => page.locator('[data-object-id="' + o.id + '"]').first();
  const plot = (o) => card(o).locator(".signal-plot path").last();
  const meter = (o) => card(o).locator(".signal-metric");
  const route = async () => {
    const all = (await read()).objects.filter((o) => o.data.channel);
    assert.equal(all.length, 2);
    const wire = all.find((o) => o.id === w.id);
    assert(wire);
    return [
      wire.data.fromId,
      wire.data.toId,
      wire.data.channel.output,
      wire.data.channel.input,
    ];
  };
  const same = (source, target) =>
    expect.poll(route).toEqual([source.id, target.id, "samples", "series"]);
  const edge = () =>
    page.locator('[data-connector-id="' + w.id + '"] path').first();
  const choose = async () => {
    const p = await edge().evaluate((el) => {
      const at = el
        .getPointAtLength(el.getTotalLength() * 0.5)
        .matrixTransform(el.getScreenCTM());
      return { x: at.x, y: at.y };
    });
    await page.mouse.click(p.x, p.y);
    await expect(button(page, "출력 옮기기")).toBeVisible();
    await expect(
      page.getByRole("toolbar", { name: "채널 도구" }).getByRole("button"),
    ).toHaveCount(2);
  };
  const drag = async (kind, dest) => {
    const h = await button(page, kind + " 옮기기").boundingBox();
    const b = await card(dest).boundingBox();
    assert(h && b);
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5, {
      steps: 16,
    });
    await expect(page.locator("[data-rewire]")).toBeVisible();
  };
  await expect(plot(chart)).toBeVisible();
  await expect(meter(other)).toHaveAttribute("data-status", "unlinked");
  const before = await plot(chart).getAttribute("d");
  await choose();
  await drag("입력", other);
  await same(f, chart);
  await expect(meter(chart)).toHaveAttribute("data-status", "connected");
  await expect(meter(other)).toHaveAttribute("data-status", "unlinked");
  await shot("rewire-preview");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator("[data-rewire]")).toHaveCount(0);
  await same(f, chart);
  await drag("입력", param);
  await page.mouse.up();
  await expect(page.locator(".ade-wire-error")).toContainText("호환");
  await same(f, chart);
  await button(page, "오류 닫기").click();
  await drag("입력", other);
  await page.mouse.up();
  await same(f, other);
  await expect(meter(chart)).toHaveAttribute("data-status", "unlinked");
  await expect(plot(other)).toHaveAttribute("d", before);
  await button(page, "실행 취소").click();
  await same(f, chart);
  await expect(plot(chart)).toHaveAttribute("d", before);
  await button(page, "다시 실행").click();
  await same(f, other);
  mark(
    "pointer preview kept the old publisher alive, Escape and an incompatible drop changed nothing, one undo and redo restored the same ID and live data",
  );
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail: { id } }),
      ),
    w.id,
  );
  await button(page, "출력 옮기기").press("Enter");
  const menu = page.locator(".ade-wire-menu:popover-open");
  await expect(menu).toBeVisible();
  const substitute = menu.getByRole("button", { name: /거리 제곱/ });
  await expect(substitute).toBeFocused();
  await shot("rewire-keyboard");
  await page.keyboard.press("Enter");
  await same(line, other);
  await expect(card(other).locator(".signal-y")).toContainText("4");
  const points = Array.from(
    { length: 201 },
    (_, i) =>
      (i ? "L" : "M") +
      (i * 2).toFixed(2) +
      " " +
      (152 - 144 * (i / 200) ** 2).toFixed(2),
  ).join("");
  await expect(plot(other)).toHaveAttribute("d", points);
  await shot("rewire-result");
  evidence.rewire = {
    id: w.id,
    points: 201,
    original: [f.id, chart.id],
    replaced: [line.id, other.id],
  };
  mark(
    "keyboard endpoint selection replaced the source alone, all 201 points matched x squared, the former chart stayed disconnected",
  );
  page = await reopen();
  await same(line, other);
  await expect(plot(other)).toHaveAttribute("d", points);
  await expect(meter(chart)).toHaveAttribute("data-status", "unlinked");
  mark(
    "the edited link, both endpoints and derived data survived an actual .wa reopen",
  );
}
