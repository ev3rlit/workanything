import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect as base } from "@playwright/test";
import { createHash } from "node:crypto";
import { tool, create } from "./ade-inputs.mjs";

export async function run(ctx) {
  const {
    app,
    owner,
    canvas,
    add,
    apply,
    shot,
    read,
    cli,
    output,
    saveTo,
    button,
    focus,
    mark,
    evidence,
    reopen,
  } = ctx;
  const expect = base.configure({ timeout: 16000 });
  const lean = process.env.WA_ADE_LEAN;
  if (!lean || !path.isAbsolute(lean))
    throw Error(
      "WA_ADE_LEAN에 실제 Lean 4 실행 파일의 절대 경로를 지정하세요.",
    );
  let page = ctx.page;
  const math = await add("math", "수학 · 연구");
  const panel = () =>
    page.locator('[data-object-id="' + math.id + '"] .ade').first();
  const control = (label) => button(panel(), label);
  const view = (key) => panel().getByLabel("수학 작업").selectOption(key);
  const results = async (kind = "lean-check") =>
    (await read()).objects
      .filter((o) => o.data.ade?.kind === kind)
      .sort((a, b) => b.data.ade.at - a.data.ade.at);
  const parameter = {
    ...tool("parameter", "a", math.x - 315, math.y, { value: 2 }),
    width: 230,
    height: 125,
  };
  await apply(create([parameter]));
  await cli(
    ...owner,
    "ade",
    "connect",
    "--canvas",
    canvas,
    "--source",
    parameter.id,
    "--target",
    math.id,
    "--output",
    "value",
    "--input",
    "a",
    "--mode",
    "state",
    "--contract",
    "wa.number/v1",
    "--revision",
    (await read()).revision,
  );
  await expect(
    panel().getByRole("slider", { name: "a", exact: true }),
  ).toBeDisabled();
  await view("lean");
  const claim = () => panel().getByLabel("산술 명제", { exact: true });
  const tactic = () => panel().getByLabel("증명 방법", { exact: true });
  await expect(claim()).toHaveValue(/^2\*x\^2/);
  await app.evaluate(({ dialog }, file) => {
    const open = dialog.showOpenDialog,
      ask = dialog.showMessageBox;
    let visits = 0;
    dialog.showOpenDialog = async (w, p) =>
      p.title === "Lean 4 실행 파일 선택"
        ? { canceled: false, filePaths: [file] }
        : open(w, p);
    dialog.showMessageBox = async (w, p) =>
      p.message === "이 기기에서 명제를 검사할까요?"
        ? { response: visits++ ? 1 : 0 }
        : ask(w, p);
  }, lean);
  await control("Lean 검사").click();
  await expect(control("Lean 검사")).toBeEnabled();
  assert.equal((await results()).length, 0);
  evidence.lean = [];
  async function check(status, run = () => control("Lean 검사").click()) {
    const n = (await results()).length;
    await run();
    await expect.poll(async () => (await results()).length).toBe(n + 1);
    const item = (await results())[0],
      meta = item.data.ade;
    const raw = JSON.parse(meta.payload.content);
    assert.equal(meta.sourceVersions.length, 3);
    assert.equal(meta.status, status);
    assert.equal(
      meta.sourceHash,
      createHash("sha256").update(raw.source).digest("hex"),
    );
    assert.ok(!JSON.stringify(meta).includes(lean));
    assert.ok(!JSON.stringify(meta).includes(ctx.privateText));
    await expect(panel().locator("output[data-lean]")).toHaveAttribute(
      "data-lean",
      status,
    );
    evidence.lean.push({ id: item.id, origin: meta.origin, ...raw });
    return item;
  }
  const success = await check("proved");
  await shot("research-proof");
  await claim().fill("x + 1 = x");
  await control("산술 명제 적용").click();
  await tactic().selectOption("omega");
  const bad = await check("failed");
  assert.ok(evidence.lean.at(-1).messages.some((m) => m.severity === "error"));
  await shot("research-proof-error");
  await tactic().selectOption("sorry");
  const incomplete = await check("incomplete");
  assert.ok(
    evidence.lean.at(-1).messages.some((m) => m.data.includes("sorryAx")),
  );
  await shot("research-incomplete");
  mark(
    "native cancellation, device-approved Lean kernel, connected coefficient, failed proof with errors and exit-zero sorry distinguished",
  );
  await control("계수로 명제 복원").click();
  await expect(claim()).toHaveValue(/^2\*x\^2/);
  await tactic().selectOption("grind");
  await panel().locator("summary").filter({ hasText: "CLI 검사" }).click();
  const saved = await saveTo("lean.json");
  await control("검사 요청 저장").click();
  const file = await saved();
  const result = await cli("ade", "prove", "--lean", lean, "--request", file);
  const temp = path.join(output, "returned.json");
  await writeFile(
    temp,
    JSON.stringify({ ...result, sourceHash: "0".repeat(64) }),
  );
  const upload = () => panel().getByLabel("Lean 결과 파일").setInputFiles(temp);
  await upload();
  await expect(panel().getByRole("alert")).toContainText("해시");
  assert.equal((await results()).length, 3);
  const edited = JSON.parse(await readFile(file, "utf8"));
  await writeFile(temp, JSON.stringify({ ...edited, claim: "x=x\n#eval 0" }));
  await assert.rejects(cli("ade", "prove", "--lean", lean, "--request", temp));
  await writeFile(temp, JSON.stringify({ ok: true, result }));
  const imported = await check("proved", upload);
  assert.equal(imported.data.ade.origin, "file");
  assert.equal(imported.data.ade.sourceHash, success.data.ade.sourceHash);
  mark(
    "CLI request and report matched native hash, changed hash refused, source directives refused",
  );
  await view("proof");
  const diagram = () => panel().getByRole("group", { name: "증명 의존 관계" });
  await expect(diagram().getByRole("button")).toHaveCount(4);
  await panel().getByLabel("Lean 근거").selectOption(success.id);
  await expect(panel().getByText("정리 원문 일치")).toBeVisible();
  await expect(panel().locator(".ade-outdated")).toHaveCount(0);
  await shot("research-proof-links");
  await button(diagram(), "함수").click();
  await panel().getByLabel("전제 연결").selectOption("argument");
  await expect(panel().getByRole("alert")).toContainText("순환");
  await control("오류 닫기").click();
  await button(diagram(), "함수").press("ArrowRight");
  await expect(button(diagram(), "변수 범위")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await control("후속 항목 추가").click();
  await panel().getByLabel("항목 이름").fill("범위 확장");
  await control("항목 이름 적용").click();
  await expect(button(diagram(), "범위 확장")).toBeVisible();
  await button(diagram(), "논증").click();
  await expect(panel().getByLabel("Lean 근거")).toHaveValue(success.id);
  mark(
    "proof graph: typed premises, exact Lean theorem match, cycle refusal, keyboard selection, new conjecture",
  );
  const verifier = await add("verification", "검증");
  const checker = page
    .locator('[data-object-id="' + verifier.id + '"] .ade')
    .first();
  for (const [index, item] of [success, bad, incomplete].entries()) {
    await checker.getByLabel("검증 대상").selectOption(item.id);
    await expect(checker.getByLabel("검사 방법")).toHaveValue("lean");
    await button(checker, "검사").click();
    await expect
      .poll(async () => (await results("verification-run")).length)
      .toBe(index + 1);
    assert.equal(
      (await results("verification-run"))[0].data.ade.status,
      ["passed", "failed", "pending"][index],
    );
  }
  await shot("research-verify-lean");
  mark(
    "independent verification rechecks report source, hash and diagnostics for all three states",
  );
  page = await reopen();
  await focus(math.id);
  await expect(button(diagram(), "범위 확장")).toBeVisible();
  await expect(panel().getByLabel("Lean 근거")).toHaveValue(success.id);
  await view("lean");
  await expect(panel().getByLabel("증명 기록")).toHaveValue(imported.id);
  await panel().getByLabel("증명 기록").selectOption(bad.id);
  await expect(panel().locator("[data-lean=failed]")).toBeVisible();
  assert.equal((await results()).length, 4);
  mark(
    "all diagnostics reopened from the .wa file without approval reuse or implicit execution",
  );
}
