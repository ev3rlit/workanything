import { expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

export async function run(ctx) {
  const {
    read,
    button,
    output,
    page,
    mark,
    focus,
    shot,
    evidence,
    cli,
    saveTo,
    privateText,
    reopen,
  } = ctx;
  const ports = [
    process.env.WA_ADE_MODEL_PORT,
    process.env.WA_ADE_CODER_PORT,
    process.env.WA_ADE_VISION_PORT,
  ];
  assert.ok(
    ports.every(Boolean),
    "WA_ADE_MODEL_PORT, WA_ADE_CODER_PORT and WA_ADE_VISION_PORT must refer to local test models",
  );
  const names = ["속도", "품질", "비용"],
    models = [
      "qwen2.5-0.5b-instruct-q4_k_m.gguf",
      "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
      "SmolVLM-256M-Instruct-Q8_0.gguf",
    ];
  const digest = (text) => createHash("sha256").update(text).digest("hex");
  const all = async () => (await read()).objects;
  const original = await all(),
    actor = original.find((o) => o.data.ade?.tool === "agent"),
    table = original.find((o) => o.kind === "table");
  const receipts = async () =>
    Object.values(
      (await all()).find((o) => o.id === actor.id).data.ade.runs ?? {},
    ).sort((a, b) => a.comparison.index - b.comparison.index);
  const panel = await focus(actor.id);
  const btn = (name) => button(panel, name);
  await btn("역할 · 한도").click();
  await panel.getByLabel("비용 한도(USD)").fill("0.11");
  await panel
    .getByRole("textbox", { name: "목표", exact: true })
    .fill("Compare HP in the input. Give two concise lines of text.");
  await btn("입력 0").click();
  for (const grant of ["읽기", "외부 전달"])
    await panel.getByLabel(table.title + " " + grant, { exact: true }).check();
  await btn("전달 내용 검토").click();
  await btn("대안 비교").click();
  await panel.getByLabel("공통 포함 문구").fill("HP, 1200, 980");
  await btn("대안 추가").click();
  await btn("대안 4 삭제").click();
  for (const [i, model] of models.entries()) {
    await panel.getByLabel("모델 " + (i + 1), { exact: true }).fill(model);
    await panel
      .getByLabel("지침 " + (i + 1), { exact: true })
      .fill(
        [
          "Focus on speed and give the values.",
          "Focus on quality. Check which is greater.",
          "Use fewer words. Give the two HP values.",
        ][i],
      );
  }
  await shot("parallel-setup");
  const get = await saveTo("batch.json");
  await btn("병렬 요청 파일").click();
  const file = await get(),
    raw = await readFile(file, "utf8"),
    batch = JSON.parse(raw);
  assert.ok(!raw.includes(privateText));
  assert.deepEqual(
    batch.requests.map((r) => r.budget),
    [0.04, 0.04, 0.03],
  );
  assert.deepEqual(
    batch.requests.map((r) => r.comparison.name),
    names,
  );
  await expect.poll(async () => (await receipts()).length).toBe(3);
  for (const [index, r] of batch.requests.entries()) {
    const inspection = await cli(
      "ade",
      "inspect",
      "--request",
      file,
      "--arm",
      String(index + 1),
    );
    assert.deepEqual(inspection.request, r);
    assert.equal(inspection.requestHash, (await receipts())[index].hash);
    assert.deepEqual(
      inspection.request.inputs.map((i) => [i.id, i.write, i.execute]),
      [[table.id, false, false]],
    );
  }
  const args = [
    "--timeout",
    "60",
    "ade",
    "parallel",
    "--request",
    file,
    "--ports",
  ];
  await assert.rejects(cli(...args, ports[0]));
  const bad = join(output, "wrong.json");
  const changed = structuredClone(batch);
  changed.requests[0].inputs[0].write = true;
  await writeFile(bad, JSON.stringify(changed));
  await assert.rejects(
    cli("ade", "parallel", "--request", bad, "--ports", ports.join(",")),
  );
  mark(
    "three distinct read-only requests with exact source, total USD 0.11 split to cents, wrong count and altered grant refused",
  );
  const answer = await cli(...args, ports.join(","), "--max-tokens", "360");
  assert.equal(answer.results.length, 3);
  const results = answer.results;
  const complete = results.filter((r) => r.response.status === "complete");
  await writeFile(join(output, "inference-log.json"), JSON.stringify(answer));
  assert.ok(
    complete.length >= 2,
    JSON.stringify(results.map((r) => [r.response.status, r.usage])),
  );
  const started = results.map((r) => r.usage.startedAt),
    finished = results.map((r, i) => started[i] + r.usage.elapsedMs);
  assert.ok(
    Math.max(...started) < Math.min(...finished),
    "jobs did not overlap",
  );
  assert.ok(
    complete.every((r) => r.usage.outputTokens > 0 && r.response.text.trim()),
  );
  const input = panel.getByLabel("병렬 응답 파일");
  const swapped = structuredClone(answer);
  swapped.results.reverse();
  await writeFile(bad, JSON.stringify(swapped));
  await input.setInputFiles(bad);
  await expect(panel.locator(".ade-error")).toContainText("다른 요청");
  assert.ok((await receipts()).every((r) => r.state === "waiting"));
  await btn("오류 닫기").click();
  const responseFile = join(output, "results.json");
  await writeFile(responseFile, JSON.stringify({ ok: true, result: answer }));
  await input.setInputFiles(responseFile);
  await expect(btn("검토한 대안 연결")).toBeEnabled();
  await shot("parallel-review");
  await btn("검토한 대안 연결").click();
  await expect
    .poll(async () => (await receipts()).filter((r) => r.output).length)
    .toBe(3);
  const approved = await receipts();
  evidence.measurements = approved.map((run, i) => {
    const { response, usage } = results[i];
    assert.equal(run.outputHash, digest(response.text));
    return {
      condition: names[i],
      model: models[i],
      ...usage,
      outputHash: run.outputHash,
      state: run.state,
      cost: response.cost,
    };
  });
  mark(
    "three real concurrent loopback calls, elapsed time and token counts, switched responses refused with no partial write, approved batch connected",
  );
  const selected = approved.filter((r) => r.state === "complete").slice(0, 2);
  const rows = panel.locator(".agent-comparison-list details");
  const expected = [];
  for (const row of selected) {
    const details = rows.nth(row.comparison.index);
    const part = details.getByRole("checkbox").first();
    if (!(await part.isVisible())) await details.locator("summary").click();
    await part.check();
    const source = (await all()).find((o) => o.id === row.output);
    expected.push(source.text.split(/\r?\n/).filter((line) => line.trim())[0]);
  }
  await panel.getByLabel("조합 이름").fill("검토한 두 부분");
  await shot("parallel-parts");
  const draft = async () =>
    (await all()).find((o) => o.title === "검토한 두 부분");
  await btn("선택한 부분 조합").click();
  await expect
    .poll(async () => (await draft())?.text)
    .toBe(expected.join("\n\n"));
  const document = await draft();
  assert.equal(document.kind, "markdown");
  assert.deepEqual(
    document.data.adeComposition.origins.map((v) => v.id),
    selected.map((r) => r.output),
  );
  assert.equal(
    (await all()).filter(
      (o) => o.data.toId === document.id && o.data.relation === "derived",
    ).length,
    2,
  );
  await button(page, "실행 취소").click();
  await expect.poll(draft).toBeFalsy();
  assert.equal((await receipts()).length, 3);
  await button(page, "다시 실행").click();
  await expect
    .poll(async () => (await draft())?.text)
    .toBe(expected.join("\n\n"));
  const updated = await reopen();
  const recovered = await focus(actor.id);
  await button(recovered, "작업 3").click();
  await expect(recovered.locator(".agent-comparison-list details")).toHaveCount(
    3,
  );
  await expect(
    recovered.getByRole("progressbar", { name: "응답 처리 수" }),
  ).toHaveAttribute("value", "3");
  await shot("parallel-reopened");
  await button(recovered, "이어서 요청").click();
  await expect(recovered.locator(".ade-rights")).toBeVisible();
  await expect(button(recovered, "입력 0")).toBeVisible();
  await expect(button(recovered, "전달 내용 검토")).toBeDisabled();
  assert.deepEqual(
    (await all()).find((o) => o.id === table.id).data.table,
    table.data.table,
  );
  assert.ok(!updated.isClosed());
  assert.equal((await draft()).text, expected.join("\n\n"));
  mark(
    "two chosen excerpts with provenance, one undo and redo, all three results and sources recovered, follow-up starts with no inherited grant",
  );
}
