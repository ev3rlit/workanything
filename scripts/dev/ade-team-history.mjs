import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { tool } from "./ade-inputs.mjs";

export async function jump(page, obj, item) {
  const view = obj(page, item).locator('.ade[data-zoom="edit"]').first();
  // A different client created the object. The command receipt may precede
  // delivery to this tab, so replay the same read-only reveal on convergence.
  await expect
    .poll(
      async () => {
        if (await view.isVisible()) return true;
        await page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", {
                detail: { id, open: true },
              }),
            ),
          item.id,
        );
        return view.isVisible();
      },
      { timeout: 18000, intervals: [120, 220, 400, 800] },
    )
    .toBe(true);
  return view;
}
export async function teamHistory({
  expect,
  api,
  btn,
  obj,
  shot,
  ready,
  mark,
  owner,
  p,
  q,
  fn,
  parameter,
  knob,
  writeFormula,
  doc,
  path,
  read,
  request,
  evidence,
  hash,
  enter,
}) {
  const history = tool("history", "시간축", 1660, 1340),
    checker = tool("verification", "입력 검증", 2390, 1340);
  await api(
    path + "/commands",
    owner,
    request([history, checker].map((object) => ({ type: "create", object }))),
  );
  const records = async (kind) =>
    (await read()).objects.filter((o) => o.data.ade?.kind === kind);
  const values = async () => [
    (await doc(fn)).data.ade.formula,
    (await doc(parameter)).data.ade.value,
  ];
  await writeFormula(q, "x^2 - 1");
  await expect.poll(values).toEqual(["x^2 - 1", 3.3]);
  const historyView = await jump(p, obj, history);
  await historyView
    .getByRole("option", { name: fn.title, exact: true })
    .click();
  await historyView.getByLabel("시점 이름").fill("실험 직전");
  await historyView
    .getByRole("button", { name: "시점 저장", exact: true })
    .last()
    .click();
  await expect(historyView.locator(".ade-past")).toBeVisible();
  const point = (await records("checkpoint"))[0],
    archive = point.data.ade.payload;
  assert.equal(hash(archive.content), archive.digest);
  const snapshot = JSON.parse(archive.content);
  assert.equal(snapshot.length, 3);
  assert.equal(
    snapshot.find((o) => o.id === fn.id).data.ade.formula,
    "x^2 - 1",
  );
  assert.equal(snapshot.find((o) => o.id === parameter.id).data.ade.value, 3.3);
  const verify = await jump(p, obj, checker);
  await verify
    .getByRole("combobox", { name: "검증 대상", exact: true })
    .selectOption(fn.id);
  await verify
    .getByRole("combobox", { name: "검사 방법", exact: true })
    .selectOption("numeric");
  await verify.getByLabel("표본 수", { exact: true }).fill("3");
  await btn(verify, "검사").click();
  await expect
    .poll(async () => (await records("verification-run"))[0]?.data.ade.status)
    .toBe("failed");
  const failure = (await records("verification-run"))[0],
    payload = failure.data.ade.payload;
  assert.equal(hash(payload.content), payload.digest);
  const trace = JSON.parse(payload.content);
  assert.equal(
    trace.inputs.find((v) => v.id === fn.id).snapshot.data.formula,
    "x^2 - 1",
  );
  assert.equal(trace.vars.a, 3.3);
  assert.deepEqual(trace.verdict.details.failures, [
    { x: 0, left: -1, right: 0 },
  ]);
  await writeFormula(q, "a*x^2");
  await expect.poll(values).toEqual(["a*x^2", 3.3]);
  await enter(q, parameter);
  await knob(q).press("ArrowRight");
  await expect.poll(values).toEqual(["a*x^2", 3.35]);
  const view = await jump(p, obj, history);
  await btn(view, "시간축").click();
  const event = (title) =>
    view.locator(".ade-timeline button").filter({ hasText: title }).first();
  await event(failure.title).click();
  await expect(view).toContainText("반례 x = 0");
  await view.getByText("생성 조건", { exact: true }).click();
  await expect(view.locator("details pre")).toContainText(payload.digest);
  await shot(p, "team-counterexample");
  await event(point.title).click();
  await view.getByLabel("비교 대상").selectOption(fn.id);
  await btn(view, "충돌 제외 전체").click();
  await view.getByLabel("변경 이유").fill("반례 당시의 식만 복원");
  await shot(p, "team-history");
  await btn(view, "선택 복원").click();
  await expect.poll(values).toEqual(["x^2 - 1", 3.35]);
  await expect(knob(q)).toHaveValue("3.35");
  await ready(p);
  await btn(p, "실행 취소").click();
  await expect.poll(values).toEqual(["a*x^2", 3.35]);
  await btn(q, "실행 취소").click();
  await expect.poll(values).toEqual(["a*x^2", 3.3]);
  await event(point.title).click();
  await view.getByLabel("분기 이름").fill("반례 재현");
  await btn(view, "여기서 분기").click();
  await expect.poll(async () => (await records("branch")).length).toBe(1);
  const branch = (await records("branch"))[0],
    pairs = new Map(branch.data.ade.pairs);
  const copy = async (id) => doc({ id: pairs.get(id) });
  const wire = await copy(snapshot.find((o) => o.kind === "connector").id);
  assert.equal(wire.data.fromId, pairs.get(parameter.id));
  assert.equal(wire.data.toId, pairs.get(fn.id));
  assert.equal((await copy(fn.id)).data.ade.formula, "x^2 - 1");
  assert.equal((await copy(parameter.id)).data.ade.value, 3.3);
  await btn(view, "분기 취소").click();
  await expect
    .poll(async () => (await doc(branch)).data.ade.status)
    .toBe("cancelled");
  assert.equal(
    hash((await doc(failure)).data.ade.payload.content),
    payload.digest,
  );
  assert.equal(
    hash((await doc(point)).data.ade.payload.content),
    archive.digest,
  );
  evidence.timeline = {
    failure: failure.id,
    digest: payload.digest,
    snapshot: archive.digest,
    counterexample: trace.verdict.details.failures[0],
    branch: branch.id,
    unrelatedValue: 3.35,
  };
  await shot(p, "team-fork");
  mark(
    "earlier formula and input captured, three-sample failure retained, independent collaborator slider survived single-object restore, each user's undo, past branch remapped both channel endpoints",
  );
}
