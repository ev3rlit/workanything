import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
export async function run({
  page,
  read,
  button,
  mark,
  evidence,
  focus,
  shot,
  reopen,
}) {
  const all = async () => (await read()).objects;
  const state = async (id) => (await all()).find((o) => o.id === id)?.data.ade;
  const game = (await all()).find((o) => o.data.ade?.tool === "game");
  const card = (id) => page.locator('[data-object-id="' + id + '"]').first();
  const jump = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const toolbar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  await jump(game.id);
  await button(toolbar(), "더 보기").click();
  await button(menu(), "편집기 연결").click();
  const findEditor = async () =>
    (await all()).find((o) => o.data.ade?.tool === "gameEditor");
  await expect.poll(async () => (await findEditor())?.id).toBeTruthy();
  const editor = await findEditor();
  await jump(game.id);
  await button(toolbar(), "빌드 · 플레이").click();
  const stage = card(game.id).getByRole("application");
  await expect(card(game.id).locator(".garden-console")).toHaveAttribute(
    "data-running",
    "true",
    { timeout: 28000 },
  );
  const settings = await focus(editor.id);
  await button(settings, "일시정지").click();
  await settings.getByLabel("편집 작업").selectOption("scene");
  await button(settings, "루미").click();
  await expect(stage).toHaveAttribute("data-focus", "keeper");
  const before = await card(editor.id).boundingBox();
  await shot("microscope-scene");
  await button(settings, "모델 열기").click();
  await expect.poll(async () => (await state(game.id)).modelId).toBeTruthy();
  const id = (await state(game.id)).modelId;
  const panel = () => card(id).locator(".ade").first();
  const mode = (key) => panel().getByLabel("3D 작업").selectOption(key);
  const render = () => panel().locator(".ade-model-viewport canvas").last();
  const ready = async () =>
    await expect(render()).toHaveAttribute("data-ready", "true", {
      timeout: 20000,
    });
  const pixels = async (el) =>
    createHash("sha256")
      .update(await el.evaluate((c) => c.toDataURL()))
      .digest("hex");
  await expect(panel()).toHaveAttribute("data-zoom", "edit");
  await ready();
  await expect(panel().getByRole("alert")).toHaveCount(0);
  await shot("model-workspace");
  await mode("mesh");
  await panel().getByLabel("메시", { exact: true }).selectOption("Hood");
  await panel().getByLabel("표시 방식").selectOption("uv");
  await expect(render()).toHaveAttribute("data-view", "uv");
  await shot("model-uv");
  await panel().getByLabel("삼각형 예산").fill("100");
  await panel().getByLabel("삼각형 예산").press("Tab");
  await expect(panel().getByLabel("메시 검사")).toHaveAttribute(
    "data-pass",
    "false",
  );
  await panel().getByLabel("삼각형 예산").fill("60000");
  await panel().getByLabel("삼각형 예산").press("Tab");
  await button(panel(), "머티리얼").click();
  await button(panel(), "셰이더").click();
  const beforePixels = await pixels(render());
  await panel().getByLabel("패턴").selectOption("dots");
  await expect(panel().getByLabel("사용 중인 GLSL")).toContainText("waUv.x");
  await expect
    .poll(async () => (await pixels(render())) !== beforePixels)
    .toBe(true);
  await shot("microscope-glsl");
  await button(panel(), "수학 공식").click();
  await expect(panel().getByRole("img", { name: "UV 마스크" })).toBeVisible();
  await shot("microscope-equation");
  await render().focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(settings).toHaveAttribute("data-zoom", "edit");
  await expect.poll(async () => card(editor.id).boundingBox()).toEqual(before);
  await expect(
    settings.getByRole("button", { name: "루미", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  mark(
    "game → scene → actor → model → mesh → material → compiled GLSL → plotted equation; Alt+Left restored selection, scene focus and exact viewport",
  );
  await focus(id);
  await ready();
  await mode("rig");
  await expect(panel().locator(".ade-model-scroll")).toContainText("관절 7");
  await shot("model-rig");
  await mode("camera");
  await render().press("ArrowRight");
  await expect(render()).toHaveAttribute("data-angle", "28.00");
  await button(panel(), "시점 저장").click();
  await expect.poll(async () => (await state(id)).camera.yaw).toBe(28);
  await button(panel(), "측면").click();
  await expect(render()).toHaveAttribute("data-angle", "90.00");
  await button(panel(), "시점 복원").click();
  await expect(render()).toHaveAttribute("data-angle", "28.00");
  await button(panel(), "현재 모습과 비교").click();
  await mode("geometry");
  const slider = panel().getByRole("slider", { name: "둘레 분할" });
  const count = Number(await panel().getByLabel("현재 삼각형").textContent());
  await slider.press("End");
  await expect
    .poll(async () =>
      Number(await panel().getByLabel("현재 삼각형").textContent()),
    )
    .toBeGreaterThan(count);
  await button(panel(), "전체 화면").click();
  await expect(panel()).toHaveAttribute("data-zoom", "full");
  const both = panel().locator("canvas");
  await expect(both).toHaveCount(2);
  await mode("light");
  await panel().getByRole("slider", { name: "광량" }).press("End");
  await both.last().press("ArrowLeft");
  for (const canvas of [both.first(), both.last()])
    await expect(canvas).toHaveAttribute("data-angle", "18.00");
  const compared = await Promise.all([
    pixels(both.first()),
    pixels(both.last()),
  ]);
  assert.notEqual(compared[0], compared[1]);
  evidence.compared = compared;
  await shot("model-light-compare");
  await button(panel(), "비교 닫기").click();
  await page.keyboard.press("Escape");
  await mode("model");
  await panel().locator("summary").filter({ hasText: "장면에 적용" }).click();
  await button(panel(), "모델 적용").click();
  await expect
    .poll(async () => (await state(game.id)).design?.shape?.sides)
    .toBe(64);
  assert.equal((await state(game.id)).design.finish.pattern, "dots");
  mark(
    "joint overlay and polygon budget; saved camera, same-angle split lighting and procedural changes, applied the chosen material and mesh to the game",
  );
  await panel().locator("summary").filter({ hasText: "연결 보기" }).click();
  await button(panel(), "네 보기 연결").click();
  const views = async () =>
    (await all()).filter(
      (o) => o.data.ade?.modelId === id && o.data.ade.viewer,
    );
  await expect.poll(async () => (await views()).length).toBe(4);
  const cards = await views();
  const links = async () =>
    (await all()).filter(
      (o) => o.data.channel?.contract === "wa.model/v1" && o.data.fromId === id,
    );
  assert.equal((await links()).length, 4);
  for (const obj of cards) {
    await expect(card(obj.id)).toBeInViewport({ ratio: 0.98 });
    await expect(card(obj.id).locator("canvas")).toHaveAttribute(
      "data-ready",
      "true",
    );
  }
  await shot("model-assembly");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await views()).length).toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await links()).length).toBe(4);
  const item = (key) => cards.find((o) => o.data.ade.viewer === key);
  const jumpView = async (key) => {
    const cardId = item(key).id;
    await jump(cardId);
    const block = card(cardId).locator(".ade");
    const canvas = block.locator("canvas");
    await expect(canvas).toHaveAttribute("data-ready", "true");
    await expect(block.locator("button,select,input")).toHaveCount(0);
    return canvas;
  };
  const front = await jumpView("front");
  await expect(front).toHaveAttribute("data-angle", "0.00");
  const prev = await pixels(front);
  await shot("model-views");
  for (const [key, yaw] of [
    ["side", "90.00"],
    ["material", "32.00"],
    ["animation", "-21.00"],
  ]) {
    const c = await jumpView(key);
    await expect(c).toHaveAttribute("data-angle", yaw);
    if (key === "animation") {
      const tick = await c.getAttribute("data-time");
      await expect.poll(async () => c.getAttribute("data-time")).not.toBe(tick);
    }
  }
  await focus(id);
  await mode("model");
  await button(panel(), "등불").click();
  await expect.poll(async () => (await state(id)).design.concept).toBe(1);
  const after = await jumpView("front");
  await expect.poll(async () => (await pixels(after)) !== prev).toBe(true);
  await shot("model-synced");
  evidence.views = cards.map((o) => ({
    id: o.id,
    view: o.data.ade.viewer,
    source: o.data.ade.modelId,
  }));
  evidence.front = { prev, next: await pixels(after) };
  page = await reopen();
  const back = await jumpView("front");
  await expect.poll(async () => await pixels(back)).toBe(evidence.front.next);
  await focus(id);
  await mode("camera");
  await expect(render()).toHaveAttribute("data-angle", "28.00");
  mark(
    "4 typed views created, undone and redone as one edit; linked animation advanced and the new front projection survived reopen pixel-for-pixel",
  );
}
