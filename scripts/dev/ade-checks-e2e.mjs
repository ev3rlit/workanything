import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { tool, create } from "./ade-inputs.mjs";

export async function run({
  page,
  read,
  apply,
  focus,
  add,
  shot,
  saveTo,
  privateText,
  button,
  mark,
  evidence,
  reopen,
}) {
  const list = async () => (await read()).objects;
  const old = await list();
  const game = old.find((o) => o.data.ade?.tool === "game"),
    sim = old.find((o) => o.data.ade?.tool === "simulation");
  const code = old.find((o) => o.kind === "code"),
    table = old.find((o) => o.kind === "table"),
    plan = old.find((o) => o.kind === "markdown");
  const unit = {
    ...code,
    id: randomUUID(),
    title: "four.ts",
    x: 4200,
    y: 80,
    text: "function main(){return 2 + 2;}",
  };
  const bad = {
    ...unit,
    id: randomUUID(),
    title: "error.ts",
    y: 540,
    text: 'function main(): number {return "four";}',
  };
  const image = tool("art", "시안 A", 4200, 1100, { concept: 0 });
  const other = tool("art", "시안 B", 4200, 1700, { concept: 2 });
  const formula = tool("formula", "제곱", 4200, 2300, { formula: "x^2 - 1" });
  await apply(create([unit, bad, image, other, formula]));
  const simulation = await focus(sim.id);
  await simulation.getByLabel("횟수", { exact: true }).fill("250");
  await button(simulation, "기준 + 세 안 병렬 실행").click();
  await expect(simulation.locator(".ade-trial-summary button")).toHaveCount(4, {
    timeout: 45000,
  });
  const trial = (await list()).find((o) => o.data.ade?.kind === "trials");
  const checker = await add("verification", "검증");
  const panel = () =>
    page.locator('[data-object-id="' + checker.id + '"] .ade').first();
  const choose = (name) =>
    ["검증 대상", "기준 이미지", "검사 방법"].includes(name)
      ? panel().getByRole("combobox", { name, exact: true })
      : ["예상 반환값 · JSON", "검토 기준"].includes(name)
        ? panel().getByRole("textbox", { name, exact: true })
        : panel().getByLabel(name, { exact: true });
  const reports = async () =>
    (await list()).filter(
      (o) =>
        o.data.ade?.kind === "verification-run" &&
        o.data.ade.sourceId === checker.id,
    );
  const cases = (evidence.cases = []);
  const check = async (item, method, status, setup) => {
    const previous = (await reports()).map((o) => o.id);
    await choose("검증 대상").selectOption(item.id);
    await choose("검사 방법").selectOption(method);
    if (setup) await setup();
    await button(panel(), method === "human" ? "검토 요청" : "검사").click();
    if (status === "cancelled") await button(panel(), "중단").click();
    let next;
    await expect
      .poll(
        async () => {
          next = (await reports()).find((o) => !previous.includes(o.id));
          const err = panel().getByRole("alert");
          if (!next && (await err.count()))
            return (await err.first().textContent()).slice(0, 160);
          return !!next;
        },
        {
          timeout: 30000,
          intervals: [90, 240, 500, 900],
          message: method + " did not save",
        },
      )
      .toBe(true);
    const data = next.data.ade,
      content = data.payload.content;
    assert.equal(data.method, method);
    assert.equal(data.status, status, method + " " + next.text);
    assert.equal(
      data.payload.digest,
      createHash("sha256").update(content).digest("hex"),
    );
    assert.equal(content.includes(privateText), false);
    const payload = JSON.parse(content);
    assert.equal(payload.actor, data.actor);
    assert.equal(payload.inputs[0].id, item.id);
    assert.equal(
      data.sourceVersions[0].hash,
      createHash("sha256")
        .update(JSON.stringify(payload.inputs[0].snapshot))
        .digest("hex"),
    );
    assert.equal(payload.verdict.status, status);
    const links = (await list()).filter(
      (o) =>
        o.kind === "connector" &&
        o.data.toId === checker.id &&
        o.data.relation === "validate",
    );
    assert.equal(links.length, 1);
    assert.equal(links[0].data.fromId, item.id);
    await expect(panel().locator(".ade-check-result").first()).toHaveAttribute(
      "data-result",
      status,
    );
    const saved = {
      method,
      status,
      target: item.title,
      source: data.sourceVersions[0].hash,
      digest: data.payload.digest,
      measurements: data.measurements,
      message: next.text.slice(0, 220),
    };
    cases.push(saved);
    console.log(method, status, saved.message.slice(0, 70));
    return { next, data, payload };
  };
  const stats = await check(table, "data", "passed");
  assert.equal(stats.data.measurements.mean, (1200 + 980) / 2);
  await check(table, "data", "failed", async () =>
    choose("최댓값").fill("1100"),
  );
  await check(formula, "numeric", "failed", async () =>
    choose("표본 수").fill("3"),
  );
  assert.match(cases.at(-1).message, /x = 0/);
  await check(plan, "coverage", "failed", async () =>
    panel().getByRole("textbox").fill("정원\n없는 항목\n-정원"),
  );
  await expect(page.locator('[data-ade="record"]')).toHaveCount(1);
  await shot("verification-counterexamples");
  mark(
    "persisted versions, explicit validate edge replacement, independent mean, failed range, numeric counterexample, missing and conflicting requirements",
  );
  await check(bad, "static", "failed");
  assert.match(cases.at(-1).message, /TS2322/);
  await check(unit, "static", "cancelled");
  await check(unit, "static", "passed");
  await check(unit, "unit", "failed", async () =>
    choose("예상 반환값 · JSON").fill("5"),
  );
  const success = await check(unit, "unit", "passed", async () =>
    choose("예상 반환값 · JSON").fill("4"),
  );
  assert.equal(success.payload.verdict.details.actual, "4");
  mark(
    "sandboxed TS diagnostic, cancelled worker, retry, fail then pass against an independently chosen expectation",
  );
  const play = await check(game, "play", "passed");
  assert.ok(play.data.tape.end > 20 && play.data.sourceVersions.length === 3);
  const replay = await check(play.next, "replay", "passed");
  assert.equal(replay.data.measurements.ticks, play.data.tape.end);
  const trials = await check(trial, "trial", "passed");
  assert.equal(trials.data.measurements.matched, 4);
  await check(play.next, "performance", "skipped");
  const mesh = await check(game, "mesh", "passed", async () =>
    choose("최대 삼각형 수").fill("60000"),
  );
  assert.ok(
    mesh.data.measurements.triangles > 300 &&
      mesh.data.measurements.missingUV === 0,
  );
  const info = await check(image, "image", "passed");
  assert.equal(info.data.measurements.width, 1254);
  const pixel = await check(image, "pixel", "failed", async () =>
    choose("기준 이미지").selectOption(other.id),
  );
  assert.ok(pixel.data.measurements.changed > 100000);
  mark(
    "bot tape and checkpoints, four seeded trial arms, no false performance pass, actual mesh, 1254-square source and distinct RGBA values",
  );
  const human = await check(image, "human", "pending", async () =>
    choose("검토 기준").fill("원본과 캐릭터 비율 검토"),
  );
  await panel().locator(".ade-check-result").first().click();
  const review = page
    .locator('[data-object-id="' + human.next.id + '"] .ade')
    .first();
  await expect(review).toHaveAttribute("data-zoom", "edit");
  await expect(button(review, "승인")).toBeDisabled();
  await expect(button(review, "반려")).toBeDisabled();
  assert.equal(
    (await list()).filter((o) => o.data.ade?.kind === "review").length,
    0,
  );
  await shot("verification-review");
  await review.getByRole("textbox").focus();
  await page.keyboard.press("Escape");
  await expect(review).toHaveAttribute("data-zoom", "preview");
  const more = async (name) => {
    await button(
      page.getByRole("toolbar", { name: "오브젝트 도구" }),
      "더 보기",
    ).click();
    await button(page.locator(".ade-wire-menu:popover-open"), name).click();
  };
  await more("캔버스에 고정");
  await expect
    .poll(
      async () =>
        (await reports()).find((o) => o.id === human.next.id).data.ade.pinned,
    )
    .toBe(true);
  await button(page, "이전 위치").click();
  await expect(panel()).toHaveAttribute("data-zoom", "edit");
  await expect(choose("검증 대상")).toHaveValue(image.id);
  const report = await focus(stats.next.id);
  assert.equal(await review.count(), 1);
  await report
    .locator("summary")
    .filter({ hasText: "입력 · 환경 · 버전" })
    .click();
  const saved = await saveTo("proof.json");
  await button(report, "검사 근거 내보내기").click();
  assert.deepEqual(
    JSON.parse(await readFile(await saved(), "utf8")),
    stats.payload,
  );
  await shot("verification-evidence");
  await page.keyboard.press("Escape");
  const show = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  await show(stats.next.id);
  const actions = page.getByRole("toolbar", { name: "오브젝트 도구" });
  await button(actions, "데이터 연결").click();
  const details = page.locator(".ade-wire-menu:popover-open details").first();
  if (!(await details.evaluate((d) => d.open)))
    await details.locator("summary").click();
  await button(details, "평균").click();
  const meter = async () =>
    (await list()).find(
      (o) => o.data.ade?.tool === "metric" && o.title === "평균",
    );
  await expect.poll(meter).toBeTruthy();
  const id = (await meter()).id;
  const display = () =>
    page.locator('[data-object-id="' + id + '"] .ade').first();
  await expect(display().locator("output")).toContainText("1,090");
  await apply([
    { type: "patch", id: table.id, changes: { title: "밸런스 · 새 버전" } },
  ]);
  await expect(display().locator(".ade-outdated")).toContainText("원본 변경");
  await shot("verification-stale");
  mark(
    "human request stays pending; checked payload SHA-256, downloaded proof, separate metric, stale source after CLI edit",
  );
  page = await reopen();
  assert.equal((await reports()).length, cases.length);
  await show(id);
  await expect(display().locator(".ade-outdated")).toHaveText("원본 변경");
  await expect(display().locator("output")).toContainText("1,090");
  const inspect = await focus(checker.id);
  await expect(choose("검사 방법")).toHaveValue("human");
  await expect(choose("검증 대상")).toHaveValue(image.id);
  await expect(inspect).toBeVisible();
  mark("reopened all evidence, stale state, selected inputs and settings");
}
