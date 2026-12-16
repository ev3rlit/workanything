import { expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";

export async function run(ctx) {
  const {
    page,
    output,
    read,
    apply,
    add,
    focus,
    shot,
    button,
    mark,
    evidence,
    reopen,
    saveTo,
    cli,
    owner,
    canvas,
    privateText,
  } = ctx;
  assert.ok(
    process.env.WA_ADE_MODEL_PORT,
    "WA_ADE_MODEL_PORT is required for real analysis",
  );
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE samples(hp INTEGER); INSERT INTO samples VALUES(4),(14),(28),(30)",
  );
  const rows = db
    .prepare("select hp from samples order by hp")
    .all()
    .map((row) => [row.hp]);
  db.close();
  const sample = {
    ...tool("workflow", "두 번째 표본", 1600, 1500),
    kind: "database",
    data: {
      snapshot: {
        type: "database",
        query: "PRIVATE-SQL",
        columns: ["hp"],
        rows,
        truncated: false,
      },
    },
  };
  const table = (await read()).objects.find((o) => o.kind === "table");
  const flow = await add("workflow", "실행 흐름");
  await apply(create([sample]));
  const panel = await focus(flow.id);
  await panel.getByLabel("연결 흐름").selectOption("assistant");
  await panel.getByLabel("원본 입력").selectOption(table.id);
  await panel.getByLabel("포함할 문구").fill("표준편차");
  await button(panel, "연결 만들기").click();
  await expect(button(panel, "분석 요청 준비")).toBeVisible();
  const link = panel.getByLabel("검토한 분석");
  const source = panel.getByLabel("실행 입력");
  const records = async () =>
    (await read()).objects.filter(
      (o) =>
        o.data.ade?.kind === "workflow-run" && o.data.ade.sourceId === flow.id,
    );
  const byId = async (id) => (await read()).objects.find((o) => o.id === id);
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  evidence.iterations = [];
  const analyze = async (dataset, count, mean, expectedMedian, index) => {
    await expect(source).toHaveValue(dataset.id);
    await button(panel, "분석 요청 준비").click();
    const active = page.locator('.ade[data-tool="agent"][data-zoom="edit"]');
    await expect(active).toBeVisible();
    await button(active, "역할 · 한도").click();
    const model = "qwen2.5-0.5b-instruct-q4_k_m.gguf";
    await active.getByLabel("모델 · 외부 도구").fill(model);
    await active
      .getByRole("textbox", { name: "목표", exact: true })
      .fill("Briefly interpret the given statistics. Do not infer causation.");
    await button(active, "입력 0").click();
    for (const right of ["읽기", "외부 전달"])
      await active.getByLabel("분석할 통계 " + right, { exact: true }).check();
    await button(active, "전달 내용 검토").click();
    await expect(active.locator(".agent-summary")).toBeVisible();
    const saved = await saveTo("stats-" + index + ".json");
    await button(active, "요청 파일").click();
    const file = await saved(),
      raw = await readFile(file, "utf8");
    const request = JSON.parse(raw);
    assert.equal(request.inputs.length, 1);
    assert.ok(
      !raw.includes(privateText) &&
        !raw.includes("PRIVATE-SQL") &&
        !raw.includes("keeper"),
    );
    const approved = request.inputs[0];
    assert.equal(approved.title, "분석할 통계");
    for (const text of [
      "평균 " + mean,
      "중앙값 " + expectedMedian,
      "n = " + count,
    ])
      assert.ok(approved.text.includes(text));
    assert.equal(approved.digest, digest(approved.text));
    const stats = await byId(approved.id);
    assert.equal(stats.data.ade.sourceVersions[0].objectId, dataset.id);
    await expect
      .poll(
        async () =>
          (await byId(request.agent)).data.ade.runs?.[request.id]?.state,
      )
      .toBe("waiting");
    const reply = await cli(
      "--timeout",
      "60",
      "ade",
      "local",
      "--request",
      file,
      "--port",
      process.env.WA_ADE_MODEL_PORT,
      "--max-tokens",
      "180",
    );
    assert.equal(reply.status, "complete");
    assert.ok(reply.text.trim());
    const target = path.join(output, "inference-" + index + ".json");
    await writeFile(target, JSON.stringify(reply));
    const attach = ["ade", "attach", "--input", target, "--canvas", canvas];
    const shown = await cli(...owner, ...attach);
    assert.equal(shown.applied, false);
    assert.equal(shown.review.text, reply.text);
    const accepted = await cli(...owner, ...attach, "--accept");
    await expect(button(active, "결과 열기")).toBeVisible();
    const receipt = (await byId(request.agent)).data.ade.runs[request.id];
    assert.equal(receipt.outputHash, digest(reply.text));
    if (index === 1) await button(page, "이전 위치").click();
    else await page.keyboard.press("Alt+ArrowLeft");
    await expect(panel).toHaveAttribute("data-zoom", "edit");
    await expect(source).toHaveValue(dataset.id);
    await link.selectOption(accepted.objectId);
    await button(panel, "입력 검토").click();
    await expect(panel.locator(".ade-flow-review")).toBeVisible();
    await button(panel.locator(".ade-flow-actions"), "실행").click();
    await expect.poll(async () => (await records()).length).toBe(index);
    const receiptFor = async (id) =>
      (await records())
        .map((o) => JSON.parse(o.data.ade.payload.content))
        .find((p) =>
          Object.values(p.reviewed.inputs).some((i) => i.sourceId === id),
        );
    const packet = await receiptFor(dataset.id);
    assert.equal(
      packet.result.status,
      "passed",
      JSON.stringify(packet.result.steps),
    );
    assert.equal(packet.result.steps.length, 7);
    assert.ok(packet.result.steps.every((s) => s.state === "passed"));
    assert.equal(packet.result.output.format, "md");
    assert.ok(
      packet.result.output.text.includes(reply.text) &&
        packet.result.output.text.includes(approved.text),
    );
    const downloaded = await saveTo("report-" + index + ".md");
    await button(panel, "MD 저장").click();
    const report = await readFile(await downloaded(), "utf8");
    assert.equal(report, packet.result.output.text);
    evidence.iterations.push({
      dataset: dataset.id,
      count,
      mean,
      expectedMedian,
      statistics: approved.digest,
      approvedInput: stats.data.ade.inputHash,
      model,
      answer: receipt.outputHash,
      modelText: reply.text,
      plan: packet.reviewed.hash,
      md: digest(report),
    });
    await shot("analysis-" + index);
    mark(
      "dataset " +
        index +
        " → computed summary only → approved real local model → checked response → validation → exported bytes",
    );
    return accepted.objectId;
  };
  const old = await analyze(table, 2, 1090, 1090, 1);
  await source.selectOption(sample.id);
  await expect(link).toHaveValue("");
  await expect(button(panel, "MD 저장")).toHaveCount(0);
  await link.selectOption(old);
  await button(panel, "입력 검토").click();
  await expect(panel.locator(".ade-error")).toContainText("같은 원본 버전");
  await shot("analysis-mismatch");
  assert.equal((await records()).length, 1);
  await button(panel, "오류 닫기").click();
  mark(
    "new binding cleared old artifact; a manually reselected old analysis was refused",
  );
  await analyze(
    sample,
    rows.length,
    rows.reduce((a, [x]) => a + x, 0) / rows.length,
    21,
    2,
  );
  assert.notEqual(evidence.iterations[0].plan, evidence.iterations[1].plan);
  await reopen();
  const stored = await records();
  assert.equal(stored.length, 2);
  for (const m of evidence.iterations) {
    const prior = stored.find((o) => o.data.ade.inputHash === m.plan);
    const result = await focus(prior.id);
    await expect(button(result, "MD 저장")).toBeVisible();
    const saved = await saveTo("reopened-" + m.count + ".md");
    await button(result, "MD 저장").click();
    assert.equal(digest(await readFile(await saved())), m.md);
  }
  mark(
    "both revisions retained independently after .wa close and reopen, restored MD digests match",
  );
}
