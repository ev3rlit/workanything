import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
import { connect } from "./ade-computing-e2e.mjs";

const expect = base.configure({ timeout: 22000 });
export async function run(ctx) {
  const { apply, read, button, shot, mark, evidence } = ctx;
  const { page } = ctx;
  const all = async () => (await read()).objects;
  const table = (await all()).find((o) => o.kind === "table");
  const entry = (await all()).find((o) => o.kind === "code");
  const game = {
    ...tool("game", "적용값 확인", 3440, 160, {
      entryId: entry.id,
      sourceId: table.id,
      engine: "three",
      seed: 981,
    }),
    width: 720,
    height: 405,
  };
  const results = ["적용 속도", "적용 중력", "적용 생성률"].map((name, i) => ({
    ...tool("metric", name, 4192, 70 + 192 * i),
    width: 238,
    height: 154,
  }));
  const gravity = {
    ...tool("parameter", "중력", 3140, 245, {
      min: 0,
      max: 45,
      step: 0.01,
      value: 9.81,
      unit: "m/s²",
    }),
    width: 244,
    height: 132,
  };
  const spawn = {
    ...tool("parameter", "생성률", 3140, 418, {
      min: 0.1,
      max: 2,
      step: 0.01,
      value: 0.75,
    }),
    width: 244,
    height: 132,
  };
  await apply(create([game, gravity, spawn, ...results]));
  const card = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const view = () => card(game);
  const play = () => view().locator(".garden-console");
  const stage = () => view().getByRole("application");
  const select = async (include = []) => {
    await expect(view()).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: game.id, include: include.map((o) => o.id) },
    );
    await expect(bar()).toBeVisible();
  };
  const bar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const dragSpeed = async () => {
    await select([gravity, spawn, ...results]);
    let before;
    await expect
      .poll(async () => {
        const box = await view().boundingBox();
        const settled =
          before?.x === box.x &&
          before.width === box.width &&
          box.x >= 0 &&
          box.width > 600;
        before = box;
        return settled;
      })
      .toBe(true);
    const pin = await button(page, "입력 연결").boundingBox();
    const anchor = await card(gravity).boundingBox();
    await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
    await page.mouse.down();
    await page.mouse.move(anchor.x + anchor.width, anchor.y - 98, {
      steps: 10,
    });
    await page.mouse.up();
    const menu = page.locator(".ade-wire-menu:popover-open");
    const add = button(menu, "매개변수 추가 · 이동 속도");
    await expect(add).toHaveAttribute("title", "0.1 ~ 8 m/s");
    await add.click();
  };
  await dragSpeed();
  const findSpeed = async () =>
    (await all()).find(
      (o) => o.data.ade?.tool === "parameter" && o.title === "이동 속도",
    );
  await expect.poll(findSpeed).toBeTruthy();
  const speed = await findSpeed();
  const { min, max, value, step, unit } = speed.data.ade;
  assert.deepEqual(
    { min, max, value, step, unit },
    { min: 0.1, max: 8, value: 3.2, step: 0.05, unit: "m/s" },
  );
  const wire = async () =>
    (await all()).find(
      (o) => o.data.channel?.input === "speed" && o.data.toId === game.id,
    );
  await expect.poll(wire).toBeTruthy();
  await button(page, "실행 취소").click();
  await expect.poll(findSpeed).toBeFalsy();
  await expect.poll(wire).toBeFalsy();
  await button(page, "다시 실행").click();
  await expect.poll(wire).toBeTruthy();
  await connect(ctx, gravity, "value", game, "gravity");
  await connect(ctx, spawn, "value", game, "spawnRate");
  for (const [i, port] of [
    "currentSpeed",
    "currentGravity",
    "currentSpawnRate",
  ].entries())
    await connect(ctx, game, port, results[i], "value");
  const around = [speed, gravity, spawn, ...results];
  await select(around);
  await expect(play()).toHaveCount(0);
  await button(bar(), "빌드 · 플레이").click();
  await expect(play()).toHaveAttribute("data-running", "true", {
    timeout: 40000,
  });
  const reading = (i) =>
    card(results[i]).getByLabel("현재 값", { exact: true });
  const slider = (o) => card(o).getByRole("slider");
  const actual = async (values) => {
    for (const [index, n] of values.entries())
      await expect(reading(index)).toHaveText(
        new RegExp("^" + String(n).replace(".", "\\.") + "(?:\\s|$)"),
      );
  };
  await actual([3.2, 9.81, 0.75]);
  await stage().focus();
  await page.keyboard.press("p");
  await expect(play()).toHaveAttribute("data-running", "false");
  await slider(speed).press("ArrowRight");
  await slider(gravity).press("ArrowLeft");
  await slider(spawn).press("ArrowRight");
  await actual([3.25, 9.8, 0.76]);
  await expect(view().locator("button,input,output")).toHaveCount(0);
  assert.equal((await view().innerText()).trim(), "");
  await shot("probe-values");
  mark(
    "inlet created an aligned slider with receiver name, unit, range, tick and initial value; single undo/redo; three external controls reached the live runtime and independent readings without HUD",
  );
  await slider(gravity).press("End");
  await expect(reading(0)).toHaveCount(0);
  await expect(play()).toHaveAttribute("data-running", "false");
  await select(around);
  await expect(
    page.getByRole("alert").filter({ hasText: "중력" }),
  ).toBeVisible();
  await shot("probe-refused");
  await slider(gravity).press("Home");
  await actual([3.25, 0, 0.76]);
  await expect(play()).toHaveAttribute("data-running", "false");
  const connection = await wire();
  const line = page
    .locator('[data-connector-id="' + connection.id + '"] path')
    .first();
  const point = await line.evaluate((el) => {
    const pos = el
      .getPointAtLength(el.getTotalLength() * 0.38)
      .matrixTransform(el.getScreenCTM());
    return { x: pos.x, y: pos.y };
  });
  await page.mouse.click(point.x, point.y);
  await button(page, "연결 해제").first().click();
  await expect.poll(wire).toBeFalsy();
  await actual([3.2, 0, 0.76]);
  await button(page, "실행 취소").click();
  await actual([3.25, 0, 0.76]);
  await select(around);
  await button(bar(), "재개").click();
  await expect(play()).toHaveAttribute("data-running", "true");
  await expect
    .poll(async () => Number(await stage().getAttribute("data-tick")))
    .toBeGreaterThan(6);
  await stage().focus();
  await page.keyboard.press("p");
  await button(bar(), "더 보기").click();
  await button(page.locator(".ade-wire-menu:popover-open"), "기록").click();
  const tape = async () =>
    (await all()).find((o) => o.data.ade?.kind === "replay")?.data.ade.tape;
  await expect.poll(tape).toBeTruthy();
  const saved = await tape(),
    changed = saved.events.find(
      (e) => e.rules?.gravity === 0 && e.balance?.keeper.speed === 3.25,
    );
  assert.equal(changed.rules.spawnRate, 0.76);
  assert.deepEqual(
    (await all()).find((o) => o.id === table.id),
    table,
  );
  assert.deepEqual(
    (await all()).find((o) => o.id === entry.id),
    entry,
  );
  assert.equal(
    (await all()).find((o) => o.id === game.id).data.ade.parameters,
    undefined,
  );
  evidence.channel = {
    min,
    max,
    value,
    step,
    unit,
    initial: saved.settings.rules,
    applied: changed,
  };
  mark(
    "range refused without auto-resume, meter cleared, unlink restored source value, undo reattached, the saved replay contains actual settings while CSV and TypeScript remain unchanged",
  );
}
