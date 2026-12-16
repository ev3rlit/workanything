import { expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { tool, agent, request, answer, create } from "./ade-inputs.mjs";
export async function run(ctx) {
  const {
    add,
    focus,
    button,
    read,
    mark,
    apply,
    shot,
    saveTo,
    reopen,
    evidence,
  } = ctx;
  const initial = (await read()).objects;
  const table = initial.find((o) => o.kind === "table"),
    plan = initial.find((o) => o.kind === "markdown");
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE scores(hp INTEGER); INSERT INTO scores VALUES(100),(200),(600)",
  );
  const rows = db
    .prepare("SELECT hp FROM scores ORDER BY rowid")
    .all()
    .map((row) => [row.hp]);
  db.close();
  const database = {
    ...tool("workflow", "정원 · 조회 결과", 1500, 2000),
    kind: "database",
    data: {
      snapshot: {
        type: "database",
        query: "LOCAL-SQL-MARKER",
        columns: ["hp"],
        rows,
        truncated: false,
      },
    },
  };
  const art = tool("art", "빛나방", 3000, 2000, { concept: 2 });
  const dev = agent(
    "TS 개발자",
    "정화 성공과 패배 조건을 검증하는 main 함수를 작성하세요",
    4000,
    2000,
  );
  const analyst = agent(
    "통계 분석가",
    "공유된 hp 열의 개수, 평균과 최댓값을 계산합니다.",
    4900,
    2000,
  );
  const jobs = ["developer", "analyst", "character", "report"].map((type, i) =>
    tool("workflow", type, 3000 + i * 950, 3500),
  );
  const sheet = await add("workflow", "실행 흐름");
  await apply(create([art, database, dev, analyst, ...jobs]));
  const records = async (id) =>
    (await read()).objects.filter(
      (o) => o.data.ade?.kind === "workflow-run" && o.data.ade.sourceId === id,
    );
  const run = async (panel, item, repeat = false) => {
    const known = (await records(item.id)).map((r) => r.id);
    await button(panel, "입력 검토").click();
    await button(
      panel.locator(".ade-flow-actions"),
      repeat ? "다시 실행" : "실행",
    ).click();
    const latest = async () =>
      (await records(item.id)).find((o) => !known.includes(o.id));
    await expect
      .poll(async () => (await latest())?.id, { timeout: 30000 })
      .toBeTruthy();
    const entry = await latest(),
      packet = JSON.parse(entry.data.ade.payload.content);
    assert.equal(
      packet.result.status,
      "passed",
      JSON.stringify(packet.result.steps),
    );
    assert.ok(!entry.data.ade.payload.content.includes("LOCAL-SQL-MARKER"));
    return { ...packet, id: entry.id };
  };
  const wire = async (item, source, recipe, response) => {
    const panel = await focus(item.id);
    await panel.getByLabel("연결 흐름").selectOption(recipe);
    await panel.getByLabel("원본 입력").selectOption(source.id);
    if (response)
      await panel.getByLabel("검토한 응답").selectOption(response.id);
    await button(panel, "연결 만들기").click();
    await expect(button(panel, "입력 검토")).toBeEnabled();
    return panel;
  };
  const panel = await wire(sheet, table, "sheet");
  const first = await run(panel, sheet);
  assert.deepEqual(first.result.output.numbers.map(Math.round), [1320, 1078]);
  const marker = panel.getByRole("slider", { name: "그래프 탐색" });
  await marker.focus();
  await marker.press("End");
  await expect(panel.locator(".signal-tip")).toContainText("1,078");
  await marker.press("Home");
  await expect(panel.locator(".signal-tip")).toContainText("1,320");
  await marker.blur();
  await shot("workflow-plot");
  await expect(button(panel, "실행")).toHaveCount(1); // only the navigation tab remains
  await expect(button(panel, "다시 실행")).toBeVisible();
  assert.equal((await records(sheet.id)).length, 1);
  const repeat = await run(panel, sheet, true);
  assert.notEqual(first.id, repeat.id);
  assert.equal(first.reviewed.hash, repeat.reviewed.hash);
  await button(panel, "함수").click();
  await panel
    .getByRole("combobox", { name: "끝", exact: true })
    .selectOption(
      first.reviewed.program.nodes.find((n) => n.op === "formula").id,
    );
  await panel.getByLabel("함수 이름").fill("HP 확대");
  await button(panel, "함수로 저장").click();
  const fn = async () =>
    (await read()).objects.find((o) => o.title === "HP 확대");
  await expect.poll(async () => (await fn())?.id).toBeTruthy();
  const callable = await fn(),
    sub = await focus(callable.id);
  await sub.getByLabel("함수 입력").selectOption(database.id);
  const result = await run(sub, callable);
  assert.deepEqual(
    result.result.output.numbers.map(Math.round),
    [110, 220, 660],
  );
  evidence.programs = { sheet: first.reviewed.hash, fn: result.reviewed.hash };
  mark(
    "CSV → math → plot, identical inputs require explicit rerun, saved subgraph with different SQLite input",
  );
  const code =
    "function main(): boolean { const won = (hp:number, lights:number, echo:number)=>hp>0 && lights>=3 && echo===0; return won(1,3,0) && !won(0,3,0) && !won(12,2,0); }";
  const [build, stats, model, report] = jobs;
  const devRequest = await request(ctx, dev, [plan], [], "developer");
  const analystRequest = await request(ctx, analyst, [database], [], "analyst");
  assert.ok(!JSON.stringify(analystRequest.data).includes("LOCAL-SQL-MARKER"));
  const devReply = await answer(ctx, devRequest, { text: code });
  const analystReply = await answer(ctx, analystRequest, {
    text: "관측 3개 · 평균 HP 300 · 최댓값 600",
  });
  const tested = await run(
    await wire(build, plan, "developer", devReply),
    build,
  );
  assert.equal(tested.result.output.passed, true);
  evidence.programs.build = JSON.parse(tested.result.output.text);
  await shot("workflow-developer");
  const summary = await run(
    await wire(stats, database, "analyst", analystReply),
    stats,
  );
  const output = (await read()).objects.find(
    (o) => o.kind === "markdown" && o.data.sourceId === summary.id,
  );
  assert.match(output.text, /HP 300/);
  mark(
    "two distinct concurrent CLI requests, exact approved source versions, TS type check + true, analyst → report without SQL text",
  );
  const rendered = await run(await wire(model, art, "character"), model);
  const created = (await read()).objects.find(
    (o) => o.data.ade?.tool === "model" && o.data.ade.sourceId === rendered.id,
  );
  assert.equal(created.data.ade.design.concept, 2);
  evidence.programs.character = rendered.reviewed.hash;
  const viewer = await focus(created.id);
  await expect(
    viewer.locator(".ade-model-viewport canvas").last(),
  ).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await shot("workflow-rendered");
  mark(
    "concept 3 → procedural model → saved viewer object → real WebGL render",
  );
  const exportPanel = await wire(report, database, "report");
  const printed = await run(exportPanel, report);
  const save = await saveTo("report.md");
  await button(exportPanel, "MD 저장").click();
  const text = await readFile(await save(), "utf8");
  assert.equal(text, printed.result.output.text);
  assert.match(text, /평균 300/);
  assert.match(text, /중앙값 200/);
  await shot("workflow-report");
  await reopen();
  const stored = await focus(callable.id);
  await stored.getByLabel("함수 입력").selectOption(table.id);
  const after = await run(stored, callable);
  assert.deepEqual(after.result.output.numbers.map(Math.round), [1320, 1078]);
  assert.equal((await records(report.id)).length, 1);
  mark(
    "statistical report gated by verification, exported file byte comparison, reopen .wa and call function with first dataset",
  );
}
