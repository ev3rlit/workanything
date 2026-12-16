import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
export async function run(ctx) {
  const {
    add,
    apply,
    read,
    button,
    mark,
    cli,
    owner,
    canvas,
    shot,
    reopen,
    focus,
    evidence,
  } = ctx;
  const expect = base.configure({ timeout: 15000 });
  let page = ctx.page;
  const plan = await add("planning", "기획 · 제품");
  const ui = () =>
    page.locator('[data-object-id="' + plan.id + '"] .ade').first();
  const field = (s) => ui().getByLabel(s, { exact: true });
  const b = (s) => button(ui(), s);
  const view = (s) => field("기획 작업").selectOption(s);
  const model = async () =>
    (await read()).objects.find((o) => o.id === plan.id).data.ade;
  const rows = async () => (await model()).requirements ?? [];
  const records = async (kind) =>
    (await read()).objects.filter(
      (o) => o.data.ade?.kind === kind && o.data.ade.sourceId === plan.id,
    );
  async function write(label, value) {
    await field(label).fill(value);
    await b(label + " 적용").click();
    await expect(ui().getByRole("alert")).toHaveCount(0);
  }
  async function addTask(title, days) {
    const n = (await rows()).length;
    await field("새 요구사항").fill(title);
    await field("새 요구사항").press("Enter");
    await expect.poll(async () => (await rows()).length).toBe(n + 1);
    await expect(field("요구사항 제목")).toHaveValue(title);
    await field("소요 일수").fill(String(days));
    await field("소요 일수").press("Enter");
    await expect.poll(async () => (await rows())[n].effort).toBe(days);
    return (await rows())[n];
  }
  const first = await addTask("모임 만들기", 3);
  await write("사용자 여정", "주최자가 모임 시간과 장소를 정한다.");
  await write("인수 조건", "공유 전에 누락된 항목이 없어야 한다.");
  await write("담당자", "Jin");
  await field("우선순위").selectOption("high");
  await shot("plan-requirement");
  const second = await addTask("초대 링크", 2);
  await field("선행 작업 추가").selectOption(first.id);
  await addTask("참가자 목록", 4);
  await ui()
    .locator(".product-outline>section")
    .first()
    .getByText("모임 만들기", { exact: true })
    .click();
  await field("선행 작업 추가").selectOption(second.id);
  await expect(ui().getByRole("alert")).toContainText("순환");
  assert.deepEqual((await rows())[0].depends, []);
  await b("오류 닫기").click();
  await view("prd");
  await write("제품 목표", "모임 준비에서 초대까지 걸리는 시간을 줄인다.");
  await expect(ui().getByText(/공유 전에 누락된/)).toBeVisible();
  await view("journey");
  await expect(
    ui().getByRole("group", { name: "사용자 여정" }).getByRole("button"),
  ).toHaveCount(3);
  await b("모임 만들기").click();
  await expect(ui()).toContainText("주최자가 모임 시간");
  await shot("plan-journey");
  await view("decisions");
  await field("결정").fill("가입 전에도 링크 미리보기 허용");
  await field("결정 근거").fill(
    "초대받은 사람이 모임 장소를 먼저 확인해야 한다.",
  );
  await b("기록").click();
  await expect
    .poll(async () => (await records("product-decision")).length)
    .toBe(1);
  assert.equal(
    (await records("product-decision"))[0].data.ade.requirement,
    first.id,
  );
  await view("board");
  const card = b("초대 링크");
  await card.press("ArrowRight");
  await expect.poll(async () => (await rows())[1].lane).toBe("working");
  const target = ui().locator('.product-board section[aria-label="검토"]');
  await card.dragTo(target);
  await expect.poll(async () => (await rows())[1].lane).toBe("review");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await rows())[1].lane).toBe("working");
  await shot("plan-kanban");
  mark(
    "PRD and journey, prerequisites and cycle refusal, decision attached to the right task, keyboard and drag Kanban with one-step undo",
  );
  for (const [mode, name, list] of [
    ["mind", "마인드맵", ["모임", "개설", "추천"]],
    ["flow", "서비스 흐름", ["링크 열기", "날짜 선택", "참가"]],
    ["architecture", "아키텍처", ["웹", "예약 API", "모임 저장소"]],
  ]) {
    await view(mode);
    for (const [i, title] of list.entries()) {
      await field("새 관계 항목").fill(title);
      if (mode === "architecture")
        await field("새 항목 유형").selectOption(
          ["client", "service", "storage"][i],
        );
      await b("항목 추가").click();
      await expect(field("관계 항목 이름")).toHaveValue(title);
    }
    await field("관계 요구사항").selectOption(first.id);
    await expect(
      ui().getByRole("group", { name }).getByRole("button"),
    ).toHaveCount(3);
    await expect
      .poll(async () => (await model())[mode][2].requirement)
      .toBe(first.id);
    await shot("plan-" + mode);
  }
  await view("schedule");
  const set = async (label, value) => {
    await field(label).fill(String(value));
    await field(label).press("Enter");
  };
  await set("시작일", "2026-12-11");
  await set("일 단가", 50000);
  await set("고정비", 1200);
  await expect(field("비용")).toHaveText("451,200원");
  await expect(field("작업일")).toHaveText("5일");
  await expect(ui().locator(".product-gantt")).toContainText("2026-12-17");
  await b("조건 저장").click();
  await expect
    .poll(async () => (await records("product-estimate")).length)
    .toBe(1);
  const input = {
    ...tool("parameter", "인원", plan.x - 306, plan.y, {
      min: 1,
      max: 12,
      step: 1,
      value: 1,
    }),
    width: 230,
    height: 134,
  };
  const metric = {
    ...tool("metric", "예정 작업일", plan.x + plan.width + 74, plan.y),
    width: 214,
    height: 156,
  };
  await apply(create([input, metric]));
  async function connect(from, to, output, target) {
    const endpoints = (doc) =>
      [from, to].map((id) => doc.objects.find((o) => o.id === id));
    const expected = endpoints(await read());
    assert.ok(expected.every(Boolean));
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await read();
      assert.deepEqual(endpoints(current), expected);
      assert.ok(
        !current.objects.some(
          (o) => o.data.toId === to && o.data.channel?.input === target,
        ),
      );
      try {
        return await cli(
          ...owner,
          "ade",
          "connect",
          "--canvas",
          canvas,
          "--source",
          from,
          "--output",
          output,
          "--target",
          to,
          "--input",
          target,
          "--contract",
          "wa.number/v1",
          "--mode",
          "state",
          "--revision",
          current.revision,
        );
      } catch (error) {
        if (attempt === 3 || !error.stdout?.includes("REVISION_CONFLICT"))
          throw error;
        evidence.recheckedRevision = (evidence.recheckedRevision ?? 0) + 1;
      }
    }
  }
  await connect(input.id, plan.id, "value", "people");
  await connect(plan.id, metric.id, "days", "value");
  await expect(field("인원")).toBeDisabled();
  await expect(field("작업일")).toHaveText("9일");
  await expect(ui().getByText("+4일", { exact: true })).toBeVisible();
  const output = () =>
    page.locator(
      '[data-object-id="' + metric.id + '"] output[aria-label="현재 값"]',
    );
  await expect(output()).toContainText("9");
  await b("조건 저장").click();
  await expect
    .poll(async () => (await records("product-estimate")).length)
    .toBe(2);
  const baseline = (await records("product-estimate")).find(
    (o) => o.data.ade.estimate.config.people === 2,
  );
  await field("비교 기준").selectOption(baseline.id);
  await shot("plan-schedule");
  await set("예비 %", 50);
  await expect(field("투입량")).toHaveText("14인일");
  await expect(output()).toContainText("14");
  await expect(field("비용")).toHaveText("701,200원");
  evidence.estimates = (await records("product-estimate")).map(
    (o) => o.data.ade.estimate,
  );
  assert.deepEqual(evidence.estimates.map((e) => e.days).sort(), [5, 9]);
  mark(
    "three connected graphs, Gantt weekends, independent effort and cost, channel-driven capacity, saved baseline, linked metric after buffer",
  );
  page = await reopen();
  await focus(plan.id);
  await expect(field("작업일")).toHaveText("14일");
  await expect(output()).toContainText("14");
  await expect(ui().locator(".product-gantt button")).toHaveCount(3);
  await view("decisions");
  await field("요구사항 선택").selectOption(first.id);
  await expect(ui()).toContainText("가입 전에도");
  await view("prd");
  await b("문서로 펼치기").click();
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.title === "PRD · 기획 · 제품")
          ?.text,
    )
    .toContain("참가자 목록");
  mark(
    "reopened .wa estimates, decision and channel, emitted a real markdown PRD document",
  );
}
