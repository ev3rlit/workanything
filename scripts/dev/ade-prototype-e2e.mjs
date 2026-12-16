import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tool, create } from "./ade-inputs.mjs";
function screen(title, label, x, y, next) {
  const elements = {
    main: {
      tag: "main",
      className: "bg-white min-h-96 p-8 text-slate-900",
      children: next
        ? ["heading", "destination", "action"]
        : ["heading", "caption"],
    },
    heading: { tag: "h1", text: label, className: "text-3xl font-bold" },
    ...(next
      ? {
          destination: {
            tag: "input",
            bind: { value: "destination" },
            attrs: { placeholder: "방문할 도시" },
            className: "my-6 block w-full border p-3 rounded-xl",
          },
          action: {
            tag: "button",
            className: "rounded-full py-3 px-6 text-white bg-blue-600",
            text: "일정 생성",
            on: { click: [{ type: "navigate", target: next }] },
          },
        }
      : {
          caption: {
            tag: "p",
            className: "mt-4 text-blue-600",
            text: "여행 준비 완료",
          },
        }),
  };
  return {
    ...tool("planning", title, x, y),
    width: 390,
    height: 376,
    kind: "ui-design",
    data: {
      uiDesign: {
        format: "workanything.ui-design.v1",
        root: "main",
        elements,
        initialState: {},
      },
    },
  };
}
export async function run(ctx) {
  const { add, focus, read, apply, button, shot, mark, reopen, evidence } = ctx;
  const expect = base.configure({ timeout: 20000 });
  let page = ctx.page;
  const old = (await read()).objects;
  const code = {
    ...old.find((o) => o.kind === "code"),
    id: randomUUID(),
    text: "function main(){ return true; }",
    title: "journey.ts",
    x: 4520,
    y: 880,
  };
  const detail = screen("완료 화면", "일정이 등록됐어요", 4170, 340),
    start = screen("일정 만들기", "어디로 갈까요?", 3720, 340, detail.id);
  const intro = {
    ...old.find((o) => o.kind === "markdown"),
    id: randomUUID(),
    x: 4100,
    y: 900,
    title: "사용성 실험",
    text: "# 1. 도시 입력에서 일정 생성까지",
  };
  await apply(create([detail, start, code, intro]));
  const checker = await add("verification", "검증");
  const verify = () =>
    page.locator('[data-object-id="' + checker.id + '"] .ade').first();
  const runs = async (kind) =>
    (await read()).objects
      .filter((o) => o.data.ade?.kind === kind)
      .sort((a, b) => b.data.ade.at - a.data.ade.at);
  async function check(o, method, status) {
    const count = (await runs("verification-run")).length;
    await verify().getByLabel("검증 대상").selectOption(o.id);
    await verify().getByLabel("검사 방법").selectOption(method);
    await button(verify(), "검사").click();
    await expect
      .poll(async () => (await runs("verification-run")).length)
      .toBe(count + 1);
    const active = (await runs("verification-run"))[0];
    assert.equal(active.data.ade.status, status, active.text);
    return active;
  }
  const unit = await check(code, "unit", "passed");
  const product = await add("planning", "기획 · 제품");
  const ui = () =>
    page.locator('[data-object-id="' + product.id + '"] .ade').first();
  const b = (label) => button(ui(), label);
  const field = (s) => ui().getByLabel(s, { exact: true });
  const view = (mode) => field("기획 작업").selectOption(mode);
  await field("새 요구사항").fill("도시 입력으로 새 일정 만들기");
  await b("요구사항 추가").click();
  const entry = async (label, text) => {
    await field(label).fill(text);
    await b(label + " 적용").click();
  };
  await entry("인수 조건", "일정 생성 후 완료 화면으로 이동한다.");
  await ui().getByText("코드 검사", { exact: true }).click();
  await entry("코드 조건", "return true\n!return false");
  await ui().getByText("코드 검사", { exact: true }).click();
  await expect(ui().locator(".product-gaps")).toContainText("코드");
  for (const [kind, o] of [
    ["screens", start],
    ["code", code],
  ]) {
    await field("연결 유형").selectOption(kind);
    await field("근거 연결").selectOption(o.id);
  }
  await view("decisions");
  await field("결정").fill("도시만으로 일정 생성 허용");
  await field("결정 근거").fill(
    "여행 날짜를 정하지 않은 상태에서도 사용할 수 있다.",
  );
  await b("기록").click();
  await expect
    .poll(async () => (await runs("product-decision")).length)
    .toBe(1);
  const decision = (await runs("product-decision"))[0];
  await view("requirements");
  await expect(ui().locator(".product-gaps")).toContainText("연결·검사 일치");
  await b("관련 자료 한눈에 보기").click();
  const highlighted = async () =>
    page
      .locator("[data-ade-related=true]")
      .evaluateAll((nodes) =>
        nodes.map((el) => el.getAttribute("data-object-id")),
      );
  await expect
    .poll(highlighted)
    .toEqual(expect.arrayContaining([start.id, code.id, unit.id, decision.id]));
  assert.ok(!(await highlighted()).includes(detail.id));
  await page.waitForTimeout(330);
  await shot("plan-trace");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect
    .poll(async () => (await ui().boundingBox()).width)
    .toBeGreaterThan(400);
  mark(
    "screen, real TS source, latest QuickJS unit test and decision highlighted without selecting unrelated screens",
  );
  await view("test");
  await b("모의 테스트").click();
  const frame = () => ui().frameLocator(".ui-design-frame");
  const secret = "draft-" + randomUUID();
  await frame().getByPlaceholder("방문할 도시").fill(secret);
  await frame().getByRole("button", { name: "일정 생성" }).click();
  await expect(frame().getByText("여행 준비 완료")).toBeVisible();
  await shot("plan-prototype");
  await b("테스트 마침").click();
  await field("테스트 관찰").fill("도시 입력 후 완료 화면에 도달했다.");
  await field("사용자 판정").selectOption("passed");
  await b("테스트 기록").click();
  await expect.poll(async () => (await runs("prototype-study")).length).toBe(1);
  const study = (await runs("prototype-study"))[0];
  assert.ok(
    study.data.ade.observations.some(
      (e) =>
        e.action === "navigate" &&
        e.screen === start.id &&
        e.target === detail.id,
    ),
  );
  assert.ok(!JSON.stringify(await read()).includes(secret));
  assert.equal(study.data.ade.sourceVersions.length, 3);
  evidence.test = {
    duration: study.data.ade.duration,
    actions: study.data.ade.observations,
    inputStored: false,
  };
  await view("present");
  for (const label of ["사용성 실험", "일정 만들기"])
    await field(label).check();
  await b("선택한 자료 발표 2").click();
  const stage = page.locator(".presentation-stage");
  await expect(stage).toBeVisible();
  if (await stage.locator(".ui-design-viewer").count())
    await button(stage, "다음 슬라이드").click();
  await expect(stage.locator('iframe[title*="사용성 실험"]')).toBeVisible();
  await shot("plan-slide");
  const prev = button(stage, "이전 슬라이드");
  if (await prev.isEnabled()) await prev.click();
  else await button(stage, "다음 슬라이드").click();
  await expect(
    stage.getByRole("toolbar", { name: "시안 발표와 테스트" }),
  ).toBeVisible();
  await button(stage, "시안 테스트").click();
  const present = () => stage.frameLocator(".ui-design-frame");
  await present().getByRole("button", { name: "일정 생성" }).click();
  await expect(present().getByText("여행 준비 완료")).toBeVisible();
  await shot("plan-slide-try");
  await button(stage, "발표 종료").click();
  await expect(stage).toHaveCount(0);
  assert.equal((await runs("prototype-study")).length, 1);
  mark(
    "prototype frame navigation captured without form content, mixed markdown and UI design deck, practice mode isolated from the saved user test",
  );
  await focus(checker.id);
  const passed = await check(product, "trace", "passed");
  const checked = passed.data.ade.sourceVersions.map((v) => v.objectId);
  for (const source of [code, start, unit, decision, study])
    assert.ok(checked.includes(source.id), source.title);
  await apply([
    { type: "textInsert", id: code.id, index: 0, text: "// return false\n" },
  ]);
  await focus(product.id);
  await view("requirements");
  await expect(ui().locator(".product-gaps")).toContainText("제외할 코드 존재");
  await expect(ui().locator(".product-gaps")).toContainText(
    "테스트 뒤 원본 변경",
  );
  await ui().locator(".product-gaps").scrollIntoViewIfNeeded();
  await shot("plan-difference");
  await focus(checker.id);
  const failed = await check(product, "trace", "failed");
  const detailPayload = JSON.parse(failed.data.ade.payload.content);
  assert.ok(
    detailPayload.verdict.details[0].issues.some((i) => i.kind === "outdated"),
  );
  assert.ok(
    detailPayload.verdict.details[0].issues.some(
      (i) => i.kind === "difference",
    ),
  );
  evidence.trace = {
    passes: passed.data.ade.measurements,
    failures: failed.data.ade.measurements,
    issues: detailPayload.verdict.details[0].issues,
  };
  page = await reopen();
  await focus(product.id);
  await view("test");
  await expect(ui()).toContainText("도시 입력 후 완료 화면");
  assert.ok(!JSON.stringify(await read()).includes(secret));
  mark(
    "independent verification passed, then failed after source change for both obsolete tests and forbidden code, reopened the observed session",
  );
}
