import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export async function run({
  page,
  read,
  add,
  button,
  mark,
  evidence,
  focus,
  shot,
  reopen,
}) {
  const game = (await read()).objects.find((o) => o.data.ade?.tool === "game");
  const model = await add("model", "3D · 애니메이션");
  const item = async (id) =>
    (await read()).objects.find((o) => o.id === id)?.data.ade;
  const graph = async () => (await item(model.id)).finish?.graph;
  const panel = () =>
    page.locator('[data-object-id="' + model.id + '"] .ade').first();
  const mode = (key) => panel().getByLabel("3D 작업").selectOption(key);
  const viewport = () => panel().locator(".ade-model-viewport canvas").last();
  const ready = () =>
    expect(viewport()).toHaveAttribute("data-ready", "true", {
      timeout: 18000,
    });
  const pixels = async () =>
    createHash("sha256")
      .update(await viewport().evaluate((c) => c.toDataURL()))
      .digest("hex");
  const addNode = (kind) => panel().getByLabel("노드 추가").selectOption(kind);
  const inspect = async (fn) => {
    const { w, h, red } = await panel()
      .getByLabel("출력 마스크")
      .evaluate((el) => ({
        w: el.width,
        h: el.height,
        red: [
          ...el.getContext("2d").getImageData(0, 0, el.width, el.height).data,
        ].filter((_, i) => i % 4 === 0),
      }));
    let error = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const value = fn((x + 0.5) / w, 1 - (y + 0.5) / h);
        error = Math.max(
          error,
          Math.abs(
            red[x + w * y] -
              Math.min(255, Math.max(0, Math.round(value * 255))),
          ),
        );
      }
    return error;
  };
  const band = (t) => Math.sin(2 * Math.PI * 7 * t);
  const preset = (u, v) => band(u) * band(v);
  const reversed = (u, v) => 1 - band(u) * band(v);
  const strip = (u, v) => 1 - band(u) * band(u);
  await button(panel(), "예제로 시작").click();
  await ready();
  await mode("shader");
  await panel().getByLabel("패턴", { exact: true }).selectOption("dots");
  await expect.poll(() => inspect(preset)).toBeLessThanOrEqual(1);
  await expect
    .poll(() =>
      panel()
        .locator(".ade-diagram")
        .evaluate((el) => [
          el.scrollWidth - el.clientWidth,
          el.scrollHeight - el.clientHeight,
        ]),
    )
    .toEqual([0, 0]);
  await shot("field-small");
  await button(panel(), "전체 화면").click();
  await expect(panel()).toHaveAttribute("data-zoom", "full");
  await expect
    .poll(async () => viewport().evaluate((c) => c.clientWidth))
    .toBeGreaterThan(800);
  await expect
    .poll(async () => viewport().evaluate((c) => c.width))
    .toBeGreaterThan(800);
  const before = await pixels();
  await addNode("invert");
  await expect.poll(() => inspect(reversed)).toBeLessThanOrEqual(1);
  await expect.poll(pixels).not.toBe(before);
  const invert = await pixels();
  const group = panel().getByRole("group", { name: "셰이더 그래프" });
  const op = (label) => group.getByRole("button", { name: label, exact: true });
  await expect(op("반전")).toHaveAttribute("aria-pressed", "true");
  await panel().locator("summary").filter({ hasText: "GLSL" }).click();
  await expect(panel().getByLabel("사용 중인 GLSL")).toContainText("waMask");
  await expect(panel().getByRole("alert")).toHaveCount(0);
  await shot("field-workspace");
  const connect = async (from, to, y) => {
    const at = group.locator('[data-output="' + from + '"]');
    await at.scrollIntoViewIfNeeded();
    const dest = op(to);
    const start = await at.boundingBox(),
      end = await dest.boundingBox();
    await page.mouse.move(
      start.x + start.width / 2,
      start.y + start.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(end.x + end.width * 0.33, end.y + y * end.height, {
      steps: 8,
    });
    await page.mouse.up();
  };
  await connect("x", "곱하기", 0.8);
  const inputs = async () =>
    (await graph()).nodes.find((v) => v.id === "bands").inputs;
  await expect.poll(inputs).toEqual(["x", "x"]);
  await expect.poll(() => inspect(strip)).toBeLessThanOrEqual(1);
  await expect.poll(pixels).not.toBe(invert);
  const linked = await pixels();
  await shot("field-linked");
  mark(
    "independent 112×112 sampling of three graphs, added invert, real pointer reroute, WebGL output changed at the same camera",
  );
  await connect("bands", "사인파 1", 0.5);
  await expect(panel().getByRole("alert")).toContainText("되돌릴 수 없습니다");
  assert.deepEqual(await inputs(), ["x", "x"]);
  await button(panel(), "오류 닫기").click();
  await op("곱하기").click();
  await panel().getByRole("combobox", { name: "입력 B" }).selectOption("y");
  await expect.poll(pixels).toBe(invert);
  await op("반전").click();
  await button(panel(), "노드 삭제").click();
  await expect.poll(() => inspect(preset)).toBeLessThanOrEqual(1);
  await expect.poll(pixels).toBe(before);
  await button(panel(), "전체 화면 나가기").click();
  await button(page, "실행 취소").click();
  await expect.poll(() => inspect(reversed)).toBeLessThanOrEqual(1);
  await expect.poll(async () => (await graph()).nodes.length).toBe(6);
  await mode("formula");
  await expect(panel().getByRole("img", { name: "UV 마스크" })).toBeVisible();
  await expect(panel().locator("pre").first()).toContainText("1.0 -");
  await mode("model");
  await panel().locator("summary").filter({ hasText: "장면에 적용" }).click();
  await button(panel(), "모델 적용").click();
  const stored = await graph();
  await expect
    .poll(async () => (await item(game.id)).design?.finish?.graph)
    .toEqual(stored);
  mark(
    "refused dependency loop, keyboard alternative, delete and undo, exact pixel return, linked material and graph to the runtime input",
  );
  evidence.graph = stored;
  evidence.pixels = { before, invert, linked };
  evidence.count = 112 * 112;
  page = await reopen();
  await focus(model.id);
  await ready();
  await mode("shader");
  assert.deepEqual(await graph(), stored);
  await expect.poll(() => inspect(reversed)).toBeLessThanOrEqual(1);
  await expect(panel().getByRole("alert")).toHaveCount(0);
  mark(
    "reopened .wa independently reconstructed the same field across every texel",
  );
}
