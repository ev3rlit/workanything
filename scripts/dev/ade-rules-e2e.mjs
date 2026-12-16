import { expect } from "@playwright/test";
import assert from "node:assert/strict";

export async function run({
  page,
  read,
  button,
  shot,
  mark,
  evidence,
  reopen,
}) {
  const list = async () => (await read()).objects;
  const slider = (await list()).find((o) => o.data.ade?.tool === "parameter");
  const card = (o) => page.locator('[data-object-id="' + o.id + '"]').first();
  const panel = (o) => card(o).locator(".ade").first();
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  const link = async () => {
    await card(slider).click({ position: { x: 34, y: 23 } });
    const start = await button(page, "출력 연결").boundingBox();
    await page.mouse.move(
      start.x + start.width / 2,
      start.y + start.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(545, 680, { steps: 16 });
    await page.mouse.up();
    await button(menu(), "규칙 추가 · 값").click();
  };
  await link();
  const rule = async () =>
    (await list()).find((o) => o.data.ade?.tool === "decision");
  await expect.poll(rule).toBeTruthy();
  const object = await rule();
  const show = async (o, open = true, others = []) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open, include: others.map((item) => item.id) },
    );
  const data = () => panel(object);
  const current = () => data().locator('[aria-label="현재 분기"]');
  await expect(current()).toContainText("높음");
  await expect(data().locator("button")).toHaveCount(0);
  await button(page, "실행 취소").click();
  await expect.poll(rule).toBeFalsy();
  await button(page, "다시 실행").click();
  await expect.poll(rule).toBeTruthy();
  await show(object);
  const lines = () => data().locator(".ade-rule-line");
  await lines().first().click();
  const write = async (name, value) => {
    const field = data().getByRole("spinbutton", { name, exact: true });
    await field.fill(String(value));
    await field.press("Enter");
  };
  await write("높음 출력값", 12);
  await expect(current()).toContainText("12");
  await write("기준값 1", 1.3);
  await expect(current()).toContainText("기본");
  await button(data(), "조건 추가").click();
  await data().getByLabel("변수 2", { exact: true }).selectOption("b");
  await expect(current()).toHaveCount(0);
  await expect(data()).toContainText("B 입력 대기");
  await data()
    .getByRole("combobox", { name: "B 입력", exact: true })
    .selectOption({ label: slider.title });
  await expect(current()).toContainText("기본");
  await button(data(), "조건 삭제 2").click();
  await data()
    .getByRole("combobox", { name: "B 입력", exact: true })
    .selectOption("");
  await button(data(), "분기 추가").click();
  await data().getByLabel("해당할 때", { exact: true }).selectOption("low");
  await expect(current()).toContainText("낮음");
  await button(data(), "우선순위 높이기").click();
  await expect(lines().first()).toContainText("낮음");
  await button(data(), "우선순위 낮추기").click();
  await button(data(), "전체 화면").click();
  await expect(data()).toHaveAttribute("data-zoom", "full");
  await shot("rules-editor");
  await button(data(), "전체 화면 나가기").click();
  await expect
    .poll(async () => (await rule()).data.ade.decision.rules.length)
    .toBe(2);
  const saved = (await rule()).data.ade;
  assert.equal(saved.values.high, 12);
  assert.equal(saved.decision.rules[0].all[0].value, 1.3);
  mark(
    "one-step create and undo, two ordered branches, missing input withheld output, second cable, editable numeric result and fullscreen",
  );
  const meter = async (name, output) => {
    await show(object, false);
    await button(
      page.getByRole("toolbar", { name: "오브젝트 도구" }),
      "데이터 연결",
    ).click();
    const choices = menu().locator("details").first();
    if (!(await choices.evaluate((d) => d.open)))
      await choices.locator("summary").click();
    await button(choices, name).click();
    const wire = async () =>
      (await list()).find(
        (o) => o.data.fromId === object.id && o.data.channel?.output === output,
      );
    await expect.poll(wire).toBeTruthy();
    return { id: (await wire()).data.toId };
  };
  const value = await meter("결과", "value"),
    event = await meter("상태 변경", "change");
  const reading = (o) => panel(o).getByLabel("현재 값", { exact: true });
  await show(slider, true, [object, value, event]);
  await expect(reading(value)).toContainText("-1");
  await expect(reading(event)).toHaveCount(0);
  const knob = panel(slider).getByRole("slider", {
    name: slider.title,
    exact: true,
  });
  await knob.press("ArrowRight");
  await expect(reading(value)).toContainText("12");
  await expect(reading(event)).toContainText("12");
  await knob.press("ArrowRight");
  await expect(knob).toHaveValue("1.35");
  await expect(panel(event).locator(".signal-plot")).toHaveCount(0);
  await shot("rules-live");
  await knob.press("Home");
  await expect(reading(value)).toHaveText("0");
  await expect(reading(event)).toHaveText("0");
  await expect(panel(event).locator(".signal-plot")).toHaveCount(1);
  await show(object, true, [slider, value, event]);
  const input = () =>
    data().getByRole("combobox", { name: "A 입력", exact: true });
  await input().selectOption("");
  await expect(reading(value)).toHaveCount(0);
  await expect(current()).toHaveCount(0);
  await input().selectOption({ label: slider.title });
  await expect(reading(value)).toHaveText("0");
  await shot("rules-default");
  evidence.decision = saved.decision;
  evidence.values = saved.values;
  mark(
    "independent state and event routes; 1.25 → 1.30 → 1.35 → 0.25 returned -1,12,12,0 with two changes, unlinked state cleared",
  );
  page = await reopen();
  await show(object, false, [slider, value, event]);
  await expect(reading(value)).toHaveText("0");
  await expect(reading(event)).toHaveCount(0);
  assert.deepEqual((await rule()).data.ade.decision, saved.decision);
  mark("reopen reconstructed state without replaying an event");
}
