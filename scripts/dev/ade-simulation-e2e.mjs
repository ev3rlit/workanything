import { expect } from "@playwright/test";
import { build } from "esbuild";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export async function independent(output, arms) {
  // Reuse the deterministic step only. No production worker, seed helper,
  // duration aggregation, percentile, signature or replay code is loaded.
  const outfile = path.join(output, "rules.mjs");
  await build({
    entryPoints: ["apps/web/src/ade/game/garden.ts"],
    platform: "node",
    format: "esm",
    bundle: true,
    outfile,
  });
  const { initial, autoInput, step } = await import(
    pathToFileURL(outfile).href
  );
  return arms.map(({ label, result: r, started, ms }) => {
    const histogram = Array(10).fill(0),
      seconds = Array(12).fill(0),
      outcomes = { won: 0, lost: 0, timeout: 0 };
    const ticks = [],
      seeds = new Set();
    let hp = 0;
    const failures = [];
    for (let i = 0; i < r.n; i++) {
      const seed = Number(
        ((BigInt(r.settings.seed) - 1n + BigInt(i) * 2654435761n) %
          4294967295n) +
          1n,
      );
      seeds.add(seed);
      const reference = { ...r.settings, seed },
        s = initial(reference);
      while (s.outcome === "running")
        step(s, reference, autoInput(s, reference));
      ticks.push(s.tick);
      hp += s.keeper.hp;
      outcomes[s.outcome]++;
      histogram[
        Math.min(
          9,
          Math.trunc((s.keeper.hp * 10) / r.settings.balance.keeper.hp),
        )
      ]++;
      seconds[Math.min(11, Math.trunc(s.tick / 150))]++;
      if (s.outcome !== "won" && failures.length < 16)
        failures.push({
          index: i,
          seed,
          tick: s.tick,
          reason: s.outcome,
          hp: s.keeper.hp,
          remaining: s.echo.hp,
        });
    }
    assert.equal(seeds.size, r.n);
    assert.deepEqual(histogram, r.hp);
    assert.deepEqual(seconds, r.seconds);
    assert.deepEqual(outcomes, r.outcomes);
    assert.deepEqual(failures, r.failures);
    assert.equal(hp / r.n, r.meanHp);
    assert.equal(outcomes.won / r.n, r.rate);
    assert.equal(ticks.reduce((a, b) => a + b, 0) / r.n / 30, r.meanSeconds);
    ticks.sort((a, b) => a - b);
    assert.equal(ticks[Math.ceil(r.n * 0.95) - 1] / 30, r.p95Seconds);
    assert.equal(ticks[Math.ceil(r.n * 0.5) - 1] / 30, r.medianSeconds);
    return {
      label,
      started,
      ms,
      ...r,
      failures: undefined,
      firstFailure: failures[0],
    };
  });
}
export async function run({
  page,
  read,
  focus,
  shot,
  button,
  mark,
  evidence,
  reopen,
  output,
}) {
  const doc = await read(),
    sim = doc.objects.find((o) => o.data.ade?.tool === "simulation");
  const kind = async (name) =>
    (await read()).objects.filter((o) => o.data.ade?.kind === name);
  const findTable = async () =>
    (await read()).objects.find((o) => o.kind === "table").data.table;
  const before = await findTable();
  const panel = await focus(sim.id);
  await panel.getByLabel("횟수", { exact: true }).fill("100000");
  await button(panel, "기준 + 세 안 병렬 실행").click();
  await button(panel, "중단").click();
  await expect
    .poll(async () => (await kind("trial-error"))[0]?.data.ade.status)
    .toBe("cancelled");
  assert.equal((await kind("trials")).length, 0);
  assert.deepEqual(before, await findTable());
  mark(
    "cancelled build or workers, original table intact and cancellation retained",
  );
  await panel.getByLabel("횟수", { exact: true }).fill("10000");
  await shot("simulation-setup");
  await button(panel, "기준 + 세 안 병렬 실행").click();
  await expect(panel.locator(".ade-trial-summary button")).toHaveCount(4, {
    timeout: 40000,
  });
  await expect.poll(async () => (await kind("trials")).length).toBe(1);
  const record = (await kind("trials"))[0];
  const exp = record.data.ade.experiment;
  assert.equal(exp.arms.length, 4);
  assert.ok(
    exp.arms.every(
      (a) => a.result.settings.seed === 7341 && a.result.n === 10000,
    ),
  );
  assert.ok(
    Math.max(...exp.arms.map((a) => a.started)) <
      Math.min(...exp.arms.map((a) => a.started + a.ms)),
  );
  assert.deepEqual(await findTable(), before);
  evidence.build = exp.compiler;
  evidence.sourceVersion = exp.sourceVersion;
  evidence.independent = await independent(output, exp.arms);
  mark(
    "four overlapping workers, 40,000 battles; independent BigInt seed stream, outcomes, distributions, means, median, p95 and first 16 losses match",
  );
  await shot("simulation-results");
  const failure = exp.arms[0].result.failures[0];
  assert.equal(failure.reason, "lost");
  await panel.getByLabel("실패 입력").selectOption("0");
  await expect(panel.locator(".garden-console")).toHaveAttribute(
    "data-connected",
    "true",
    { timeout: 20000 },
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
    { timeout: 7500 },
  );
  await expect(panel.getByRole("application")).toHaveAttribute("data-hp", "0");
  await shot("simulation-failure");
  await button(panel, "실패 기록").click();
  await button(panel, "같은 조건 재실행").click();
  await expect(panel.getByText("재실행 일치")).toBeVisible({ timeout: 30000 });
  mark(
    "seek and play a failed seed, save replay and re-run the original 10,000 with exact statistics",
  );
  await button(panel, "C · 빠른 돌파 결과").click();
  await panel.getByRole("checkbox", { name: /keeper.speed/ }).uncheck();
  const reason = "속도를 유지하며 파동 효과만 관찰";
  await panel.getByLabel("채택 이유").fill(reason);
  await shot("simulation-adopt");
  await button(panel, "선택한 값 채택").click();
  const expected = structuredClone(before);
  const id = (key) =>
    Object.values(expected.columns).find((o) => o.label === key).id;
  Object.values(expected.rows).find(
    (o) => o.cells[id("id")] === "keeper",
  ).cells[id("atk")] = "154";
  await expect.poll(findTable).toEqual(expected);
  await expect.poll(async () => (await kind("adoption")).length).toBe(1);
  assert.equal((await kind("adoption"))[0].text, reason);
  const measured = (await kind("adoption"))[0].data.ade.measured;
  assert.equal(measured.settings.balance.keeper.speed, 3.2);
  assert.equal(measured.settings.balance.keeper.atk, 154);
  assert.notEqual(measured.signature, exp.arms[3].result.signature);
  evidence.partial = (
    await independent(output, [{ result: measured, label: "C ATK only" }])
  )[0];
  await button(page, "실행 취소").click();
  await expect.poll(findTable).toEqual(before);
  await expect.poll(async () => (await kind("adoption")).length).toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(findTable).toEqual(expected);
  mark(
    "partial adoption ATK 150 to 154 only; reason, one user undo and redo including receipt",
  );
  page = await reopen();
  const saved = (await kind("trials"))[0];
  assert.deepEqual(saved.data.ade.experiment, exp);
  const decision = (await kind("adoption"))[0];
  assert.equal(decision.text, reason);
  assert.deepEqual(await findTable(), expected);
  const replay = (await kind("replay"))[0];
  assert.equal(replay.data.ade.tape.settings.seed, failure.seed);
  const history = await focus(saved.id);
  await button(history, "같은 조건 재실행").click();
  await expect(history.getByText("재실행 일치")).toBeVisible({
    timeout: 30000,
  });
  await button(history, "C · 빠른 돌파 결과").click();
  await history.getByLabel("채택 이유").fill("중복 변경을 차단");
  await button(history, "선택한 값 채택").click();
  await expect(history.getByRole("alert")).toContainText("같은 셀");
  assert.deepEqual(await findTable(), expected);
  const adopted = await focus(decision.id);
  await button(adopted, "채택한 값 복원").click();
  await expect.poll(findTable).toEqual(before);
  assert.deepEqual((await kind("trials"))[0].data.ade.experiment, exp);
  mark(
    "reopen .wa, replay from preserved baseline after adoption, reject same-cell conflict, restore only adopted fields",
  );
}
