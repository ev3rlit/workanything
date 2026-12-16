import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tool, create } from "./ade-inputs.mjs";

export async function run({
  page,
  read,
  apply,
  focus,
  add,
  shot,
  button,
  mark,
  evidence,
  reopen,
}) {
  const objects = async () => (await read()).objects;
  const before = await objects(),
    plan = before.find((o) => o.kind === "markdown"),
    table = before.find((o) => o.kind === "table");
  const formula = tool("formula", "등가속도", 4000, 60, { formula: "a*x^2/2" });
  const hidden = tool("model", "Hidden item 41", 4000, 620);
  hidden.data.private = true;
  await apply(create([formula, hidden]));
  const checker = await add("verification", "검증");
  const verify = page
    .locator('[data-object-id="' + checker.id + '"] .ade')
    .first();
  const records = async () =>
    (await objects()).filter((o) => o.data.ade?.kind === "verification-run");
  await verify
    .getByRole("combobox", { name: "검증 대상", exact: true })
    .selectOption(plan.id);
  await verify
    .getByRole("combobox", { name: "검사 방법", exact: true })
    .selectOption("coverage");
  for (const [i, text] of ["정원", "정원\n다른 이름"].entries()) {
    await verify.getByRole("textbox").fill(text);
    await button(verify, "검사").click();
    await expect.poll(async () => (await records()).length).toBe(i + 1);
  }
  const reports = await records(),
    failure = reports.find((o) => o.data.ade.status === "failed");
  const success = reports.find((o) => o.data.ade.status === "passed");
  const payload = JSON.parse(failure.data.ade.payload.content);
  assert.deepEqual(payload.verdict.details.missing, ["다른 이름"]);
  const original = createHash("sha256")
    .update(JSON.stringify(payload.inputs[0].snapshot))
    .digest("hex");
  assert.equal(original, failure.data.ade.sourceVersions[0].hash);
  evidence.before = original;
  const explorer = await add("intelligence", "프로젝트 탐색");
  const panel = () =>
    page.locator('[data-object-id="' + explorer.id + '"] .ade').first();
  const hits = () => panel().locator(".ade-hit");
  const query = async (name, id) => {
    await panel()
      .getByRole("combobox", { name: "탐색 기준" })
      .selectOption(name);
    await panel()
      .getByRole("combobox", { name: "기준 오브젝트" })
      .selectOption(id);
    await expect(panel().getByRole("progressbar")).toHaveCount(0);
  };
  await query("impact", table.id);
  await expect(
    panel().getByRole("combobox", { name: "기준 오브젝트" }),
  ).not.toContainText(hidden.title);
  await expect(hits().filter({ hasText: "전투 실험실" })).toHaveCount(1);
  await expect(hits().filter({ hasText: "달빛 정원" })).toHaveCount(1);
  await shot("explore-impact");
  evidence.paths = await hits().allTextContents();
  mark(
    "followed explicit and stored links in the production UI, excluded the private node",
  );
  const annotate = async (name, id, title, note) => {
    await query(name, id);
    await button(panel(), title + " 기록").click();
    await panel().getByRole("textbox", { name: title }).fill(note);
    await button(panel(), "기록").click();
    await expect(hits().filter({ hasText: note })).toHaveCount(1);
    const entry = (await objects()).find((o) => o.text === note);
    assert.equal(entry.data.ade.originalId, id);
    assert.equal(entry.data.ade.kind, name);
    assert.ok(entry.data.ade.actor);
    return entry;
  };
  await annotate(
    "reason",
    plan.id,
    "선택 이유",
    "화면을 가리지 않도록 측정값을 분리하기로 했다.",
  );
  await annotate(
    "assumption",
    formula.id,
    "수식의 가정",
    "시작 속도는 0이고 가속도 a는 일정하다.",
  );
  await query("similar", failure.id);
  await expect(hits()).toHaveCount(1);
  await expect(hits()).toContainText(success.title);
  await expect(hits()).toContainText("공통 입력");
  await query("gaps", plan.id);
  await expect(hits()).toHaveCount(2);
  await expect(hits().filter({ hasText: "누락 1" })).toHaveCount(1);
  const fail = hits().filter({ hasText: "누락 1" });
  await fail.locator("..").locator("summary").click();
  await expect(fail.locator("..").locator("details")).toContainText(
    original.slice(0, 9),
  );
  await shot("explore-gaps");
  await fail.click();
  await expect(
    page.locator('[data-object-id="' + failure.id + '"] .ade'),
  ).toHaveAttribute("data-zoom", "edit");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(panel()).toHaveAttribute("data-zoom", "edit");
  await expect(
    panel().getByRole("combobox", { name: "탐색 기준" }),
  ).toHaveValue("gaps");
  mark(
    "linked authored decisions and hypotheses, ranked experiments by shared input, requirement mismatch and exact archived version, Alt+Left returns to query",
  );
  await query("stale", plan.id);
  await expect(hits()).toHaveCount(0);
  await apply([{ type: "patch", id: plan.id, changes: { x: plan.x + 11 } }]);
  let revision,
    count = 0;
  evidence.revisions = [];
  await expect
    .poll(
      async () => {
        const current = await read();
        const x = current.objects.find((o) => o.id === plan.id).x;
        evidence.revisions.push({ revision: current.revision, x });
        if (x !== plan.x + 11) return false;
        if (revision === current.revision) count++;
        else count = 0;
        revision = current.revision;
        return count >= 3;
      },
      { timeout: 20000, intervals: [100, 200, 320, 320] },
    )
    .toBe(true);
  await expect(panel()).toContainText("변경된 원본을 찾지 못했습니다.");
  await apply([
    { type: "textInsert", id: plan.id, index: 0, text: "다른 이름\n" },
  ]);
  await expect(hits()).toHaveCount(3);
  await expect(panel().locator(".ade-hit .ade-outdated")).toHaveCount(3);
  await shot("explore-changed");
  evidence.stale = await hits().allTextContents();
  assert.equal(
    (await records()).find((o) => o.id === failure.id).data.ade.payload.digest,
    failure.data.ade.payload.digest,
  );
  page = await reopen();
  await focus(explorer.id);
  await query("stale", plan.id);
  await expect(hits()).toHaveCount(3);
  await apply([
    { type: "textDelete", id: plan.id, index: 0, length: "다른 이름\n".length },
  ]);
  await expect(panel()).toContainText("변경된 원본을 찾지 못했습니다.");
  await query("assumption", formula.id);
  await expect(hits()).toContainText("가속도 a는 일정하다.");
  mark(
    "geometry has no effect; changing, reopening and restoring the actual source invalidates then revalidates three immutable records",
  );
}
