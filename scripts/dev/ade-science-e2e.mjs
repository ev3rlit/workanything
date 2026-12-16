import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { create, tool } from "./ade-inputs.mjs";
import { connect } from "./ade-computing-e2e.mjs";
const expect = base.configure({ timeout: 18000 });

export async function run(ctx) {
  let { page } = ctx;
  const { read, apply, shot, button, saveTo, reopen, mark, evidence } = ctx;
  const all = async () => (await read()).objects;
  const config = async (item) =>
    (await all()).find((o) => o.id === item.id)?.data.ade;
  const input = {
    ...tool("metric", "실험 원본", 1640, 950),
    kind: "markdown",
    text: "team,seconds,remarks\nA,2,not-for-projection\nA,4,r\nB,6,s\nB,,t\nB,8,u\nC,90,v",
    data: {},
  };
  const hidden = {
    ...input,
    id: randomUUID(),
    title: "제외 자료",
    x: 2600,
    data: { private: true },
  };
  const lab = {
    ...tool("laboratory", "데이터 분석", 2120, 120),
    width: 656,
    height: 516,
  };
  const check = {
    ...tool("verification", "검사기", 2960, 942),
    width: 540,
    height: 490,
  };
  const a = {
    ...tool("parameter", "a", 1790, 188, {
      min: 0,
      max: 10,
      step: 1,
      value: 2,
    }),
    width: 244,
    height: 132,
  };
  const meter = {
    ...tool("metric", "결과", 2860, 190),
    width: 264,
    height: 210,
  };
  await apply(create([input, hidden, lab, check, a, meter]));
  const panel = (o = lab) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const go = async (o = lab, include = []) => {
    await expect(panel(o)).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open: true, include: include.map((o) => o.id) },
    );
    await expect(panel(o)).toHaveAttribute("data-zoom", "edit");
  };
  const field = (label) => panel().getByLabel(label, { exact: true });
  const mode = (m) => field("데이터 작업").selectOption(m);
  const click = (title) => button(panel(), title).click();
  const text = async (key, v) => {
    await field(key).fill(String(v));
    await field(key).press("Enter");
    await expect(field(key)).toHaveValue(String(v));
    await expect(field(key)).not.toHaveAttribute("data-editor-escape", "draft");
  };
  const reports = async () =>
    (await all()).filter(
      (o) =>
        o.data.ade?.kind === "data-report" && o.data.ade.sourceId === lab.id,
    );
  const save = async (status) => {
    const ids = (await reports()).map((o) => o.id);
    await click("보고서 저장");
    await expect
      .poll(async () => (await reports()).length)
      .toBe(ids.length + 1);
    const record = (await reports()).find((o) => !ids.includes(o.id));
    const d = record.data.ade;
    assert.equal(d.status, status);
    assert.ok(!JSON.stringify(d).includes("not-for-projection"));
    assert.equal(
      createHash("sha256").update(d.reportArchive.content).digest("hex"),
      d.reportArchive.digest,
    );
    await expect(field("저장한 분석")).toHaveValue(record.id);
    await click("저장한 입력 재현");
    await expect(panel().locator(".ade-data-report output")).toHaveText(
      status === "passed" ? "일치 · 통과" : "일치 · 검사 실패",
    );
    return record;
  };
  await go();
  await expect(
    field("분석 원본").locator("option").filter({ hasText: hidden.title }),
  ).toHaveCount(0);
  await field("분석 원본").selectOption(input.id);
  await expect(field("분석 열")).toHaveValue("seconds");
  await field("분류 열").selectOption("team");
  await text("변환식", "a*x+b");
  await text("b", 1);
  await text("입력 상한", 10);
  await connect(ctx, a, "value", lab, "a");
  await connect(ctx, lab, "mean", meter, "value");
  await go(lab, [a, meter]);
  const measured = () => panel(meter).getByLabel("현재 값");
  await expect(measured()).toHaveText("11");
  await mode("rows");
  await click("예외만");
  await expect(panel().locator("tbody tr")).toHaveCount(2);
  await expect(panel().locator("tbody tr").first()).toContainText("누락");
  await shot("science-exceptions");
  const bad = await save("failed");
  await mode("analyse");
  await field("누락값 처리").selectOption("omit");
  await mode("check");
  await text("기대 평균", 11);
  await text("허용 오차", 0.00001);
  await expect(panel().locator(".ade-study-scroll strong")).toHaveText("통과");
  await expect(
    panel().getByRole("table", { name: "분류별 통계" }).locator("tr"),
  ).toHaveCount(3);
  await shot("science-accepted");
  const good = await save("passed");
  const snapshot = JSON.parse(good.data.ade.reportArchive.content);
  assert.deepEqual(snapshot.input.columns, ["seconds", "team"]);
  const expected = [2, 4, 6, 8].map((v) => 2 * v + 1);
  const avg = expected.reduce((s, n) => s + n, 0) / expected.length;
  const sd = Math.sqrt(
    expected.reduce((s, n) => s + (n - avg) ** 2, 0) / expected.length,
  );
  assert.equal(snapshot.summary.stats.mean, avg);
  assert.ok(Math.abs(snapshot.summary.stats.sd - sd) < 1e-10);
  assert.deepEqual(
    snapshot.summary.groups.map((g) => [g.label, g.mean]),
    [
      ["A", 7],
      ["B", 15],
    ],
  );
  const saved = await saveTo("study.csv");
  await click("결과 CSV");
  const rows = await readFile(await saved(), "utf8");
  assert.ok(
    rows.includes("3,6,B,6,13") && !rows.includes("not-for-projection"),
  );
  evidence.verified = {
    avg,
    sd,
    summary: snapshot.summary,
    digest: snapshot.outputHash,
  };
  mark(
    "published CSV projection with private source and unrelated column excluded, per-row errors, grouping, external multiplier, independent population SD and SHA-256",
  );
  await mode("analyse");
  await panel(a).getByRole("slider").press("ArrowRight");
  await expect(measured()).toHaveText("16");
  await shot("science-bound");
  await apply([
    {
      type: "textInsert",
      id: input.id,
      index: input.text.length,
      text: "\nC,10,z",
    },
  ]);
  await expect(measured()).toHaveText("19");
  await mode("reports");
  await expect(panel().locator(".ade-outdated")).toBeVisible();
  await click("저장한 입력 재현");
  await expect(panel().locator(".ade-data-report output")).toHaveText(
    "일치 · 통과",
  );
  await shot("science-history");
  const tampered = structuredClone(good);
  tampered.id = randomUUID();
  tampered.text += "\n추가 편집";
  tampered.title = "변경된 보고서";
  tampered.data.ade.inHistory = false;
  tampered.x = 4300;
  tampered.y = 1440;
  await apply(create([tampered]));
  await go(check);
  const validate = async (item, status, pattern) => {
    const view = panel(check);
    const records = async () =>
      (await all()).filter(
        (o) =>
          o.data.ade?.kind === "verification-run" &&
          o.data.ade.sourceId === check.id,
      );
    const ids = (await records()).map((o) => o.id);
    await view
      .getByRole("combobox", { name: "검증 대상" })
      .selectOption(item.id);
    await view
      .getByRole("combobox", { name: "검사 방법" })
      .selectOption("reproduce");
    await button(view, "검사").click();
    await expect
      .poll(async () => (await records()).length)
      .toBe(ids.length + 1);
    const saved = (await records()).find((o) => !ids.includes(o.id));
    assert.equal(saved.data.ade.status, status);
    assert.match(saved.text, pattern);
    return saved;
  };
  await validate(good, "passed", /통계 일치/);
  await validate(bad, "failed", /오류 1행/);
  await validate(tampered, "failed", /불일치/);
  await shot("science-independent");
  mark(
    "live source changed mean to 19, old report flagged, frozen original replays 11; independent verifier passes original, reproduces deliberate data failure, rejects altered report",
  );
  page = await reopen();
  await go(lab, [a, meter]);
  await expect(measured()).toHaveText("19");
  await mode("reports");
  await field("저장한 분석").selectOption(good.id);
  await click("저장한 입력 재현");
  await expect(panel().locator(".ade-data-report output")).toHaveText(
    "일치 · 통과",
  );
  assert.equal((await config(good)).outputHash, snapshot.outputHash);
  mark(
    "restarted owner and Electron with current analysis, old input projection, saved conditions and output digest intact",
  );
}
