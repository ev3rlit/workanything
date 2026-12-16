// Cross-tool acceptance using the same project file, execution receipts and canvas.
import { expect as base } from "@playwright/test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { closed, coder, create, infer, request, tool } from "./ade-inputs.mjs";
import { reviewImages } from "./ade-image-set-e2e.mjs";
import { independent } from "./ade-simulation-e2e.mjs";
const expect = base.configure({ timeout: 28000 });
const sha = (data) => createHash("sha256").update(data).digest("hex");

async function modelFromSelection(ctx, chosen, game) {
  const { read, apply, focus, button, shot, evidence, mark } = ctx;
  const flow = tool("workflow", "시안으로 모델 만들기", 2370, 1520);
  await apply(create([flow]));
  const workspace = await focus(flow.id);
  await workspace.getByLabel("연결 흐름").selectOption("character");
  await workspace.getByLabel("원본 입력").selectOption(chosen.id);
  await button(workspace, "연결 만들기").click();
  await button(workspace, "입력 검토").click();
  await button(workspace.locator(".ade-flow-actions"), "실행").click();
  const objects = async () => (await read()).objects;
  const product = async () =>
    (await objects()).find(
      (o) =>
        o.data.ade?.kind === "workflow-run" && o.data.ade.sourceId === flow.id,
    );
  await expect
    .poll(async () => (await product())?.data.ade.status)
    .toBe("passed");
  const record = await product();
  assert.ok(
    record.data.ade.sourceVersions.some((v) => v.objectId === chosen.id),
  );
  const model = (await objects()).find(
    (o) => o.data.ade?.tool === "model" && o.data.ade.sourceId === record.id,
  );
  const state = async () =>
    (await objects()).find((o) => o.id === model.id).data.ade;
  assert.equal(model.data.ade.design.concept, 1);
  const panel = await focus(model.id);
  const render = panel.locator(".ade-model-viewport canvas").last();
  const mode = (v) => panel.getByLabel("3D 작업").selectOption(v);
  await expect(render).toHaveAttribute("data-ready", "true");
  const pixels = async () => sha(await render.evaluate((c) => c.toDataURL()));
  const initial = await pixels();
  await mode("camera");
  await render.press("ArrowRight");
  await expect(render).toHaveAttribute("data-angle", "28.00");
  await expect.poll(pixels).not.toBe(initial);
  await button(panel, "시점 저장").click();
  await expect.poll(async () => (await state()).camera?.yaw).toBe(28);
  await mode("animation");
  await button(panel, "모션 재생").click();
  const timer = panel.getByLabel("재생 시간");
  const t = await timer.textContent(),
    still = await pixels();
  await expect.poll(() => timer.textContent()).not.toBe(t);
  await expect.poll(pixels).not.toBe(still);
  await button(panel, "모션 정지").click();
  await mode("mesh");
  await panel.getByLabel("메시", { exact: true }).selectOption("Hood");
  await button(panel, "머티리얼").click();
  await button(panel, "셰이더").click();
  await panel.getByLabel("패턴").selectOption("dots");
  await expect(panel.getByLabel("사용 중인 GLSL")).toContainText("waUv.x");
  await expect.poll(async () => (await state()).finish?.pattern).toBe("dots");
  await shot("journey-inspection");
  await mode("model");
  await panel.locator("summary").filter({ hasText: "장면에 적용" }).click();
  assert.equal(await panel.getByLabel("적용할 게임").inputValue(), game.id);
  await button(panel, "모델 적용").click();
  const live = async () =>
    (await objects()).find((o) => o.id === game.id).data.ade;
  await expect.poll(async () => (await live()).modelId).toBe(model.id);
  assert.equal((await live()).design.concept, 1);
  assert.equal((await live()).design.finish.pattern, "dots");
  evidence.model = {
    hash: record.data.ade.inputHash,
    concept: "등불",
    material: "dots",
    yaw: 28,
    initialFrame: initial,
    inspectedFrame: await pixels(),
  };
  mark(
    "3–4 · selected image → procedural character → 3D view; source hashes, rotation, animation frames, material, shader and explicit scene binding",
  );
  return (await objects()).find((o) => o.id === model.id);
}
async function reviewCode(ctx, model, entry, game) {
  const { apply, read, focus, button, evidence, mark, shot } = ctx;
  const developer = tool("agent", "플레이 빌드", 3350, 2380, {
    role: "TypeScript developer",
    model: coder,
    goal: "For the reviewed lantern character, set critical in the TypeScript rules from 0.18 to 0.21.",
    criteria:
      "The replacement number must be 0.21. Briefly explain this one change.",
  });
  await apply(create([developer]));
  const packet = await request(
    ctx,
    developer,
    [entry, model, game],
    [entry.id],
    "typescript",
  );
  const current = packet.data.inputs.find((i) => i.id === model.id);
  assert.equal(JSON.parse(current.text).design.concept, 1);
  assert.equal(JSON.parse(current.text).finish.pattern, "dots");
  const result = await infer(ctx, packet, {
    replace: { id: entry.id, find: "0.18" },
  });
  const expected = entry.text.replace("0.18", "0.21");
  assert.deepEqual(result.data.ade.changes, [{ id: entry.id, text: expected }]);
  const open = await focus(result.id);
  await expect(button(open, "이 변경 채택")).toBeEnabled();
  await shot("journey-review");
  await button(open, "이 변경 채택").click();
  await expect(open.getByText("반영됨", { exact: true })).toBeVisible();
  const code = async () =>
    (await read()).objects.find((o) => o.id === entry.id);
  await expect.poll(async () => (await code()).text).toBe(expected);
  evidence.code = {
    model: coder,
    original: sha(entry.text),
    proposal: sha(expected),
    receipt: result.data.ade.runId,
  };
  mark(
    "5 · same 3D model and scene explicitly reviewed by local coder alongside the authorized TS entry; accepted the literal diff separately",
  );
  return expected;
}
function keeper(table) {
  const { rows, columns } = table.data.table;
  const id = (k) => Object.values(columns).find((o) => o.label === k).id;
  const cells = Object.values(rows).find(
    (r) => r.cells[id("id")] === "keeper",
  ).cells;
  return Object.fromEntries(
    ["hp", "atk", "def", "speed"].map((k) => [k, Number(cells[id(k)])]),
  );
}
async function observe(ctx, game, table) {
  const { page, button, read, focus, evidence, mark, shot } = ctx;
  const objects = async () => (await read()).objects;
  const tableData = async () =>
    keeper((await objects()).find((o) => o.id === table.id));
  const reveal = async () =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      game.id,
    );
  const tools = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  const more = async (name) => {
    await button(tools(), "더 보기").click();
    await button(menu(), name).click();
  };
  const tool = async (kind) =>
    (await objects()).find((o) => o.data.ade?.tool === kind);
  await reveal();
  await more("편집기 연결");
  await expect.poll(() => tool("gameEditor")).toBeTruthy();
  const editor = await tool("gameEditor");
  await reveal();
  await button(tools(), "데이터 연결").click();
  const details = menu().locator("details").first();
  if (!(await details.evaluate((d) => d.open)))
    await details.locator("summary").click();
  await button(details, "HP").click();
  await expect.poll(() => tool("metric")).toBeTruthy();
  const metric = await tool("metric");
  const card = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const surface = card(game);
  const screen = surface.getByRole("application");
  const status = surface.locator(".garden-console");
  const field = async (name) =>
    Number(await screen.getAttribute("data-" + name));
  await reveal();
  await button(tools(), "빌드 · 플레이").click();
  await expect(status).toHaveAttribute("data-connected", "true", {
    timeout: 42000,
  });
  await expect(status).toHaveAttribute("data-engine", "three");
  await expect(status).toHaveAttribute("data-running", "true");
  await expect(surface.locator(".garden-render canvas")).toHaveCount(1);
  assert.equal(
    await surface
      .locator("button,input,output,meter,select,[role=toolbar]")
      .count(),
    0,
  );
  assert.equal((await surface.innerText()).trim(), "");
  await screen.focus();
  await page.keyboard.down("ArrowRight");
  await expect.poll(() => field("x")).toBeGreaterThan(0.25);
  await page.keyboard.up("ArrowRight");
  await page.keyboard.press("2");
  await page.keyboard.down("Space");
  await expect.poll(() => field("keys")).toBe(16);
  await page.keyboard.up("Space");
  await page.keyboard.press("p");
  await expect(status).toHaveAttribute("data-running", "false");
  const tick = await field("tick"),
    hp = await field("hp");
  await shot("journey-stage");
  const before = await tableData();
  assert.deepEqual(before, { hp: 1200, atk: 150, def: 80, speed: 3.2 });
  const panel = await focus(editor.id);
  const fits = async (object) =>
    card(object).evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.x >= 52 &&
        rect.y >= 54 &&
        rect.right <= innerWidth &&
        rect.bottom <= innerHeight
      );
    });
  await expect
    .poll(async () => (await fits(game)) && (await fits(editor)))
    .toBe(true);
  await expect(status).toHaveAttribute("data-connected", "true");
  await panel.getByLabel("편집 작업").selectOption("balance");
  for (const [key, inc] of [
    ["hp", 10],
    ["atk", 1],
    ["def", 1],
  ]) {
    await panel
      .getByRole("slider", { name: key.toUpperCase(), exact: true })
      .press("ArrowRight");
    await expect
      .poll(async () => (await tableData())[key])
      .toBe(before[key] + inc);
  }
  await expect.poll(() => field("hp")).toBe(hp + 10);
  assert.equal(await field("tick"), tick);
  await button(panel, "재개").click();
  await expect.poll(() => field("tick")).toBeGreaterThan(tick + 8);
  await reveal();
  await button(tools(), "일시정지").click();
  await expect(status).toHaveAttribute("data-running", "false");
  const end = await field("tick");
  const reading = card(metric).getByLabel("현재 값");
  await expect
    .poll(async () => Number((await reading.textContent()).replace(/\D/g, "")))
    .toBe(await field("hp"));
  await page.evaluate(
    (detail) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail }),
      ),
    { id: game.id, include: [metric.id, editor.id] },
  );
  await expect
    .poll(
      async () =>
        (await fits(game)) && (await fits(editor)) && (await fits(metric)),
    )
    .toBe(true);
  await shot("journey-live");
  await more("기록");
  const saved = async () =>
    (await objects()).find(
      (o) => o.data.ade?.kind === "replay" && o.data.ade.engine === "three",
    );
  await expect.poll(async () => (await saved())?.data.ade.tape.end).toBe(end);
  const capture = await saved();
  const { renderer, tape, artifact } = capture.data.ade;
  const balance = await tableData();
  assert.equal(tape.settings.rules.critical, 0.21);
  assert.equal(tape.settings.design.concept, 1);
  assert.equal(tape.settings.design.finish.pattern, "dots");
  assert.ok(
    tape.events.some(
      (e) =>
        e.balance &&
        JSON.stringify(Object.entries(e.balance.keeper).sort()) ===
          JSON.stringify(Object.entries(balance).sort()),
    ),
  );
  assert.ok(tape.samples.length > 1);
  evidence.play = {
    renderer,
    artifact,
    tick,
    end,
    before,
    balance,
    keys: tape.events.length,
    checkpoints: tape.samples.length,
    hudControls: 0,
  };
  mark(
    "6–7 · Three.js compiled and ran with the selected model and new TS; keyboard movement, choice and action, no overlay controls; separate HP channel and three CSV sliders matched recorded inputs",
  );
  return capture;
}

async function experiment(ctx, { plan, entry, game, table, sim }) {
  const { apply, focus, page, button, read, mark, evidence, shot, output } =
    ctx;
  const all = async () => (await read()).objects;
  const get = async (o) => (await all()).find((row) => row.id === o.id);
  const find = async (kind) =>
    (await all()).filter((o) => o.data.ade?.kind === kind);
  const analyst = tool("agent", "전투 실험 설계", 5100, 2440, {
    role: "Balance experiment planner",
    model: coder,
    goal: "Design three independent keeper adjustments for the same run. Return seed 7341, count 10000. Choose a new HP for A, ATK for B, DEF for C within the proposed ranges.",
    criteria:
      "Use the keeper row as the baseline and change one stat per alternative. Keep all other conditions identical.",
  });
  await apply(create([analyst]));
  const packet = await request(
    ctx,
    analyst,
    [plan, entry, game, table],
    [],
    "simulation",
  );
  const pick = (...choices) => ({ type: "integer", enum: choices });
  const schema = closed({
    seed: pick(7341),
    count: pick(10000),
    hp: pick(1220, 1230, 1240),
    atk: pick(153, 154, 155),
    def: pick(83, 84, 85),
  });
  const agent = await infer(ctx, packet, { schema });
  const conditions = JSON.parse(agent.text);
  const source = keeper(await get(table));
  const panel = await focus(sim.id);
  await panel.getByLabel("개선안 출처").selectOption("agent");
  const action = button(panel, "기준 + 세 안 병렬 실행");
  await expect(action).toHaveCount(0);
  await panel.getByLabel("에이전트 제안").selectOption(agent.id);
  await expect(action).toBeEnabled();
  await expect(panel.getByLabel("횟수", { exact: true })).toHaveValue("10000");
  await expect(
    panel.locator('.ade-trial-editor [data-diff="true"]'),
  ).toHaveCount(3);
  await shot("journey-conditions");
  await action.click();
  await expect(panel.locator(".ade-trial-summary button")).toHaveCount(4, {
    timeout: 55000,
  });
  await expect.poll(async () => (await find("trials")).length).toBe(1);
  const trial = (await find("trials"))[0];
  const { experiment: exp, proposal } = trial.data.ade;
  assert.equal(proposal.id, agent.id);
  assert.equal(proposal.outputHash, sha(agent.text));
  assert.equal(
    proposal.requestHash,
    (await get(analyst)).data.ade.runs[packet.data.id].hash,
  );
  assert.equal(exp.arms.length, 4);
  assert.ok(
    exp.arms.every(
      ({ result: r }) =>
        r.n === 10000 &&
        r.settings.seed === 7341 &&
        r.settings.rules.critical === 0.21,
    ),
  );
  const fields = ["hp", "atk", "def"];
  for (const [i, key] of fields.entries())
    assert.deepEqual(exp.arms[i + 1].result.settings.balance.keeper, {
      ...source,
      [key]: conditions[key],
    });
  assert.equal(exp.source, entry.text);
  assert.deepEqual(keeper(await get(table)), source);
  assert.ok(
    Math.max(...exp.arms.map((a) => a.started)) <
      Math.min(...exp.arms.map((a) => a.started + a.ms)),
  );
  evidence.experiment = {
    conditions,
    model: coder,
    request: proposal.requestHash,
    compiler: exp.compiler,
    sourceVersion: exp.sourceVersion,
    arms: await independent(output, exp.arms),
  };
  await shot("journey-trials");
  const failure = exp.arms[0].result.failures[0];
  assert.equal(failure.reason, "lost");
  await panel.getByLabel("실패 입력").selectOption("0");
  await expect(panel.locator(".garden-console")).toHaveAttribute(
    "data-connected",
    "true",
  );
  await button(panel, "종료 2초 전").click();
  await expect(panel.getByRole("application")).toHaveAttribute(
    "data-tick",
    String(failure.tick - 60),
  );
  await button(panel, "계속").click();
  await expect(panel.getByRole("application")).toHaveAttribute(
    "data-outcome",
    "lost",
  );
  await expect(panel.getByRole("application")).toHaveAttribute("data-hp", "0");
  await shot("journey-loss");
  await button(panel, "실패 기록").click();
  await expect.poll(async () => (await find("replay")).length).toBe(2);
  mark(
    "8–10 · reviewed local model plan with seed and count → four isolated 10,000 runs, independent seed/percentile/distribution checks and an actual failure seek, playback and saved tape",
  );
  const alternatives = exp.arms.slice(1);
  const target = (exp.lower + exp.upper) / 2;
  const selected = alternatives.reduce((best, arm) =>
    Math.abs(arm.result.rate - target) < Math.abs(best.result.rate - target)
      ? arm
      : best,
  );
  const i = alternatives.indexOf(selected);
  const reason =
    selected.label +
    "의 승률 " +
    (100 * selected.result.rate).toFixed(2) +
    "%가 세 대안 중 목표 구간의 중앙값에 가장 가깝다.";
  await button(panel, selected.label + " 결과").click();
  await panel.getByLabel("채택 이유").fill(reason);
  await shot("journey-adoption");
  await button(panel, "선택한 값 채택").click();
  await expect
    .poll(async () => (await find("adoption")).length, { timeout: 38000 })
    .toBe(1);
  const decision = (await find("adoption"))[0];
  assert.equal(decision.data.ade.arm, i + 1);
  assert.equal(decision.text, reason);
  assert.equal(decision.data.ade.measured.signature, selected.result.signature);
  assert.deepEqual(
    keeper(await get(table)),
    selected.result.settings.balance.keeper,
  );
  assert.deepEqual((await get(trial)).data.ade.experiment, exp);
  evidence.adoption = {
    reason,
    field: fields[i],
    before: source,
    after: keeper(await get(table)),
    remeasured: decision.data.ade.measured.signature,
  };
  mark(
    "11 · selected a single measured alternative by distance to the target midpoint; remeasurement signature matches, all original arms retained",
  );
  return { agent, trial, decision };
}
export async function run(ctx) {
  const { apply, button, evidence, focus, mark, read, reopen, shot } = ctx;
  const initial = (await read()).objects;
  const object = async (o) =>
    (await read()).objects.find((row) => row.id === o.id);
  const game = initial.find((o) => o.data.ade?.tool === "game");
  const entry = initial.find((o) => o.id === game.data.ade.entryId),
    table = initial.find((o) => o.id === game.data.ade.sourceId);
  const sim = initial.find((o) => o.data.ade?.tool === "simulation");
  const plan = initial.find((o) => o.kind === "markdown");
  const brief =
    "\n\n루미 · 작은 등불을 든 숲지기. 어두운 얼굴과 두 눈이 먼 거리에서도 보인다. HP 1200 · ATK 150 · DEF 80.";
  await apply([
    { type: "textInsert", id: plan.id, index: plan.text.length, text: brief },
  ]);
  const written = await object(plan);
  assert.equal(written.text, plan.text + brief);
  evidence.project = {
    original: sha(written.text),
    canvas: ctx.canvas,
    values: keeper(table),
  };
  mark(
    "1 · personal project with original world, keeper description, stats, victory conditions and target interval",
  );
  const art = await reviewImages(ctx, written);
  const model = await modelFromSelection(ctx, art.chosen, game);
  const executable = await reviewCode(ctx, model, entry, await object(game));
  const capture = await observe(ctx, game, table);
  const result = await experiment(ctx, {
    plan: written,
    entry: await object(entry),
    game: await object(game),
    table: await object(table),
    sim,
  });
  const project = await read();
  const canvas = await reopen();
  const latest = await read();
  assert.equal(latest.objects.length, project.objects.length);
  for (const item of [
    art.chosen,
    art.source,
    art.answerCard,
    art.decision,
    model,
    game,
    entry,
    table,
    sim,
    capture,
    result.agent,
    result.trial,
    result.decision,
  ]) {
    const after = latest.objects.find((o) => o.id === item.id);
    const before = project.objects.find((o) => o.id === item.id);
    assert.equal(after.text, before.text);
    assert.deepEqual(after.data, before.data);
  }
  assert.equal((await object(entry)).text, executable);
  assert.equal((await object(plan)).text, written.text);
  assert.deepEqual(keeper(await object(table)), evidence.adoption.after);
  await expect(
    canvas.locator(".garden-console[data-running=true]"),
  ).toHaveCount(0);
  const history = await focus(result.trial.id);
  await button(history, "같은 조건 재실행").click();
  await expect(history.getByText("재실행 일치", { exact: true })).toBeVisible({
    timeout: 42000,
  });
  const receipt = async () =>
    (await read()).objects.find(
      (o) =>
        o.data.ade?.kind === "verification" &&
        o.data.ade.sourceId === result.trial.id,
    );
  await expect
    .poll(async () => (await receipt())?.data.ade.status)
    .toBe("passed");
  await shot("journey-reopened");
  evidence.project.objects = project.objects.length;
  evidence.project.preserved = 13;
  evidence.project.rerun = (await receipt()).text;
  mark(
    "12 · closed and reopened the same .wa, compared inputs, files, TS, model, recorded play, trial data and adoption reasons; no automatic execution, explicit baseline rerun matches",
  );
}
