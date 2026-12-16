import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { create, tool } from "./ade-inputs.mjs";

const expect = base.configure({ timeout: 16000 });
export async function run(ctx) {
  let { page } = ctx;
  const { read, button, apply, mark, shot, reopen, evidence } = ctx;
  const game = (await read()).objects.find((o) => o.data.ade?.tool === "game");
  const model = tool("model", "모델", 4600, 200);
  const notebook = tool("math", "노트북", 6900, 200, {
    mathView: "notebook",
    cells: [
      { id: "value", code: "return 7" },
      { id: "scaled", code: "return inputs.previous * 2" },
    ],
  });
  const plot = tool("math", "함수", 8400, 200, {
    mathView: "plot",
    formula: "x^2",
  });
  const view = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const toolbar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const level = async (o, name) => {
    await expect(view(o), o.title + " → " + name).toHaveAttribute(
      "data-zoom",
      name,
      { timeout: 4500 },
    );
    (evidence.levels ??= []).push([
      o.title,
      name,
      await view(o).evaluate(
        (el) =>
          el.closest(".canvas-world")?.style.transform ??
          el.getBoundingClientRect().width,
      ),
    ]);
  };
  const reveal = async (o, open = false) => {
    await expect(view(o)).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open },
    );
    await level(o, open ? "edit" : "preview");
  };
  const overview = async (o) => {
    await reveal(o);
    await page.mouse.move(720, 485);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 134);
    await page.keyboard.up("Control");
    await level(o, "overview");
    await expect(
      view(o).locator(
        "button:visible,input:visible,textarea:visible,select:visible",
      ),
    ).toHaveCount(0);
  };
  const enter = async (o) => {
    await page.locator(".canvas-surface").focus();
    await page.keyboard.press("Enter");
    await level(o, "edit");
    await expect
      .poll(async () =>
        view(o).evaluate(
          (el) => el.getBoundingClientRect().width / el.offsetWidth,
        ),
      )
      .toBeGreaterThan(0.8);
  };
  const full = async (o) => {
    await button(o === game ? toolbar() : view(o), "전체 화면").click();
    await level(o, "full");
  };
  const escape = async (o) => {
    await page.keyboard.press("Escape");
    await level(o, "edit");
    await page.keyboard.press("Escape");
    await level(o, "preview");
  };
  const inspect = async (canvas) => {
    const result = await canvas.evaluate((c) => {
      const rgba = c
        .getContext("2d")
        .getImageData(0, 0, c.width, c.height).data;
      const colors = new Set();
      for (let i = 0; i < rgba.length; i += 16)
        if (rgba[i + 3])
          colors.add((rgba[i] << 16) + (rgba[i + 1] << 8) + rgba[i + 2]);
      return { width: c.width, height: c.height, colors: colors.size };
    });
    assert.ok(
      result.colors > 40 && Math.max(result.width, result.height) <= 360,
      JSON.stringify(result),
    );
    return result;
  };
  await apply(create([model, notebook, plot]));
  const mesh = () => view(model).locator(".ade-model-viewport canvas").first();
  await reveal(model, true);
  await expect(mesh()).toHaveAttribute("data-rendering", "live");
  await expect(mesh()).toHaveAttribute("data-ready", "true");
  const before = await mesh().getAttribute("data-angle");
  await mesh().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(mesh()).not.toHaveAttribute("data-angle", before);
  await full(model);
  await shot("levels-model-full");
  await escape(model);
  await overview(model);
  await expect(mesh()).toHaveAttribute("data-rendering", "poster");
  evidence.mesh = await inspect(mesh());
  await shot("levels-model-poster");
  await enter(model);
  await expect(mesh()).toHaveAttribute("data-rendering", "live");
  await reveal(plot);
  await expect(mesh()).toHaveAttribute("data-rendering", "released");
  mark(
    "mesh keyboard orbit and full view, 360px bounded static frame with colors sampled after disposal, re-entry and release off screen",
  );
  await overview(plot);
  await enter(plot);
  const graph = () =>
    view(plot).getByRole("slider", { name: "함수 그래프", exact: true });
  await graph().focus();
  const x = await graph().getAttribute("aria-valuenow");
  await page.keyboard.press("ArrowRight");
  await expect(graph()).not.toHaveAttribute("aria-valuenow", x);
  await full(plot);
  await escape(plot);
  await expect(
    page.locator('.canvas-object.selected[data-object-id="' + plot.id + '"]'),
  ).toHaveCount(1);
  await page.locator(".canvas-surface").focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await level(plot, "overview");
  await reveal(notebook, true);
  await view(notebook)
    .getByLabel("코드 셀 2")
    .fill("return inputs.previous * 3");
  await page.keyboard.press("Control+Enter");
  await button(view(notebook), "전체 셀 실행").click();
  const output = () => view(notebook).getByLabel("셀 2 결과");
  await expect(output()).toHaveText("21", { timeout: 42000 });
  await full(notebook);
  await shot("levels-notebook-full");
  await escape(notebook);
  await overview(notebook);
  await expect(view(notebook).locator(".math-cell-summary")).toContainText(
    "21",
  );
  await expect(view(notebook).locator("pre")).toHaveCount(0);
  await shot("levels-notebook-summary");
  mark(
    "plot cursor keyboard operation and compiled TypeScript notebook, compact output-only summary and full-screen Escape hierarchy",
  );
  await reveal(game);
  await button(toolbar(), "빌드 · 플레이").click();
  const run = () => view(game).locator(".garden-console");
  const app = () => view(game).getByRole("application");
  const tick = async () => Number(await app().getAttribute("data-tick"));
  await expect(run()).toHaveAttribute("data-running", "true", {
    timeout: 36000,
  });
  await expect.poll(tick).toBeGreaterThan(8);
  await app().focus();
  await page.keyboard.press("p");
  await expect(run()).toHaveAttribute("data-running", "false");
  const paused = await tick();
  await full(game);
  await expect(view(game).locator("button,input,output,select")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await overview(game);
  const poster = () =>
    view(game).locator(".garden-render canvas[data-poster=true]");
  await expect(poster()).toHaveCount(1);
  evidence.scene = await inspect(poster());
  evidence.paused = paused;
  await expect(run()).toHaveAttribute("data-connected", "false");
  assert.equal(await tick(), paused);
  await shot("levels-scene-poster");
  await reveal(game);
  await expect(run()).toHaveAttribute("data-connected", "true");
  await expect(run()).toHaveAttribute("data-running", "false");
  assert.equal(await tick(), paused);
  assert.equal(await app().evaluate((el) => !!el.closest("[inert]")), true);
  await button(toolbar(), "재개").click();
  await level(game, "edit");
  await expect(app()).toBeFocused();
  await expect.poll(tick).toBeGreaterThan(paused);
  await expect(
    page.locator('.canvas-object.selected[data-object-id="' + game.id + '"]'),
  ).toHaveCount(1);
  await page.keyboard.press("p");
  await expect(run()).toHaveAttribute("data-running", "false");
  mark(
    "scene only in full view, real frame copied before WebGL release, stopped correctly and explicit resume at the retained tick",
  );
  page = await reopen();
  await reveal(notebook);
  await expect(output()).toHaveText("21");
  await reveal(game);
  await expect(run()).toHaveCount(0);
  mark(
    "restarted owner retained notebook outputs without auto-starting the scene",
  );
}
