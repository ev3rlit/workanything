import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { create, tool } from "./ade-inputs.mjs";

export async function run(ctx) {
  const { read, apply, add, focus, button, shot, mark, reopen, evidence } = ctx;
  const expect = base.configure({ timeout: 18000 });
  let page = ctx.page;
  const calc = await add("math", "수학 · 연구");
  const panel = () =>
    page.locator('[data-object-id="' + calc.id + '"] .ade').first();
  const ctl = (label) => button(panel(), label);
  const scene = (view) => panel().getByLabel("수학 작업").selectOption(view);
  const s = async () => (await read()).objects.find((o) => o.id === calc.id);
  const runs = async () =>
    (await read()).objects
      .filter((o) => o.data.ade?.kind === "research-experiment")
      .sort((a, b) => b.data.ade.at - a.data.ade.at);
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  evidence.results = [];
  async function execute(title, method) {
    const count = (await runs()).length;
    await ctl(title).click();
    await expect
      .poll(async () => (await runs()).length, { timeout: 48000 })
      .toBe(count + 1);
    const item = (await runs())[0],
      meta = item.data.ade;
    assert.equal(meta.method, method);
    assert.equal(hash(meta.payload.content), meta.payload.digest);
    const exp = JSON.parse(meta.payload.content);
    assert.equal(hash(JSON.stringify(exp.result)), exp.hash);
    evidence.results.push({
      method,
      status: exp.result.status,
      hash: exp.hash,
      summary: item.text,
      duration: exp.duration,
      inputs: meta.sourceVersions.length,
    });
    return { item, meta, ...exp };
  }
  const setText = async (label, text) => {
    await panel().getByLabel(label, { exact: true }).fill(text);
    await ctl(label + " 적용").click();
    await expect(panel().getByRole("alert")).toHaveCount(0);
  };
  const graph = () =>
    panel().getByRole("slider", { name: "함수 그래프", exact: true });
  await expect(graph()).toBeVisible();
  await graph().press("End");
  await expect(graph()).toHaveAttribute("aria-valuetext", "x 4 · y 16");
  await panel()
    .getByRole("slider", { name: "b", exact: true })
    .press("ArrowRight");
  await expect.poll(async () => (await s()).data.ade.b).toBe(0.05);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await s()).data.ade.b).toBeUndefined();
  const amp = {
    ...tool("parameter", "계수 a", calc.x - 330, calc.y, {
      value: 2,
      min: -10,
      max: 10,
      step: 0.1,
    }),
    width: 228,
    height: 130,
  };
  const metric = {
    ...tool("metric", "연구 결과", calc.x + calc.width + 80, calc.y),
    width: 240,
    height: 170,
  };
  const wire = (from, to, output, input, contract) => ({
    ...tool("parameter", "연결", from.x, from.y),
    kind: "connector",
    color: "#8ca3c4",
    width: 80,
    height: 60,
    data: {
      arrow: "none",
      fromId: from.id,
      toId: to.id,
      relation: "input",
      adeGenerated: true,
      channel: {
        namespace: "workanything.channel.v1",
        input,
        output,
        contract,
        mode: "state",
      },
    },
  });
  await apply(
    create([
      amp,
      metric,
      wire(amp, calc, "value", "a", "wa.number/v1"),
      wire(calc, metric, "samples", "series", "wa.series/v1"),
    ]),
  );
  await expect(
    panel().getByRole("slider", { name: "a", exact: true }),
  ).toBeDisabled();
  const plot = page.locator('[data-object-id="' + metric.id + '"] .ade');
  await expect(plot.locator(".signal-x span")).toHaveText(["-4", "0", "4"]);
  const evaluated = await execute("실험 기록 저장", "plot");
  assert.equal(evaluated.statement.p.a, 2);
  assert.equal(evaluated.result.output.x.length, 241);
  assert.equal(evaluated.meta.sourceVersions.length, 3);
  evaluated.result.output.x.forEach((x, i) =>
    assert.ok(Math.abs(2 * x * x - evaluated.result.output.y[i]) < 1e-10),
  );
  await expect
    .poll(() =>
      panel()
        .locator(".math-lab")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    )
    .toBeLessThan(2);
  await expect
    .poll(() =>
      plot
        .locator(".signal-metric")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    )
    .toBeLessThan(2);
  await shot("research-linked");
  mark(
    "coefficient keyboard edit and undo, connected a=2, independent 241 points and outside metric x-axis matched",
  );
  await scene("equation");
  await setText("LaTeX", String.raw`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`);
  await expect(panel().locator(".math-display .katex")).toBeVisible();
  await expect(panel().locator(".math-display math")).toHaveCount(1);
  await shot("research-latex");
  await scene("algebra");
  const symbolic = await execute("계산 · 검산", "algebra");
  assert.equal(symbolic.result.status, "passed");
  assert.equal(symbolic.result.output.residual, "0");
  assert.ok(symbolic.result.output.worst < 1e-8);
  await expect(panel().locator(".math-algebra .katex")).toHaveCount(2);
  await shot("research-algebra");
  await scene("surface");
  const canvas = panel().locator("canvas");
  await expect(canvas).toHaveAttribute("data-vertices", "3025");
  const front = hash(await canvas.screenshot());
  await canvas.press("ArrowRight");
  await expect
    .poll(async () => hash(await canvas.screenshot()))
    .not.toBe(front);
  await ctl("전체 화면").click();
  await expect(panel()).toHaveAttribute("data-zoom", "full");
  await shot("research-surface");
  await ctl("전체 화면 나가기").click();
  await expect(panel()).toHaveAttribute("data-zoom", "edit");
  await scene("geometry");
  await expect(canvas).toHaveCount(0);
  const point = panel().getByRole("button", { name: "A점" });
  const original = await point.boundingBox();
  await page.mouse.move(
    original.x + original.width / 2,
    original.y + original.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(original.x + 75, original.y + 28, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await s()).data.ade.points).toBeTruthy();
  const change = (await s()).data.ade.points;
  assert.notEqual(change[0][0], -3);
  await point.press("ArrowRight");
  await expect
    .poll(async () => (await s()).data.ade.points[0][0])
    .toBeCloseTo(change[0][0] + 0.1);
  const geometry = await execute("실험 기록 저장", "geometry");
  const [a, b, c] = geometry.statement.action.points;
  const area =
    Math.abs(
      a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]),
    ) / 2;
  assert.ok(Math.abs(area - geometry.result.output.area) < 1e-8);
  await shot("research-geometry");
  mark(
    "editable TeX and MathML, symbolic integral and independent central differences, 3025 vertices, orbit and fullscreen, pointer and arrow move, exact area",
  );
  await scene("matrix");
  await setText("행렬 원소", "2 0\n0 4");
  const mat = await execute("실험 기록 저장", "matrix");
  assert.deepEqual(mat.result.output.inverse, [
    [0.5, 0],
    [0, 0.25],
  ]);
  await scene("sweep");
  const test = await execute("실험 실행", "sweep");
  assert.deepEqual(
    test.result.output.map((o) => o.observed),
    [-4, -2, 0, 2, 4],
  );
  await shot("research-sweep");
  await scene("counter");
  await setText("계산식", "a*x^2-1");
  const failure = await execute("반례 찾기", "counter");
  assert.equal(failure.result.status, "failed");
  assert.ok(failure.result.output.details.failures.length);
  await scene("notebook");
  const cells = await execute("전체 셀 실행", "notebook");
  assert.deepEqual(
    cells.result.output.values.map((c) => c.value),
    [8, 16],
  );
  const inputCell = panel().getByLabel("코드 셀 2");
  const originalCell = await inputCell.inputValue();
  await inputCell.fill("return 777");
  await inputCell.press("Escape");
  await expect(inputCell).toHaveValue(originalCell);
  await inputCell.fill("return inputs.previous + missingName");
  const wrong = await execute("전체 셀 실행", "notebook");
  assert.equal(wrong.result.status, "failed");
  assert.equal(wrong.result.output.failed, "scaled");
  assert.equal(wrong.result.output.values.length, 1);
  await shot("research-cell-error");
  await panel().getByLabel("코드 셀 2").fill("return inputs.previous + 7");
  const fixed = await execute("전체 셀 실행", "notebook");
  assert.equal(fixed.result.output.values[1].value, 15);
  mark(
    "inverse matrix, five independent sweep arms, actual counterexamples, numeric TS notebook full build, failed second cell retained, recovery",
  );
  await scene("probability");
  const measured = await execute("실험 실행", "probability");
  assert.ok(Math.abs(measured.result.output.expected - 0.27634453047) < 1e-9);
  assert.equal(
    measured.result.output.buckets.reduce((a, b) => a + b, 0),
    10000,
  );
  await shot("research-probability");
  page = await reopen();
  await focus(calc.id);
  await scene("notebook");
  await expect(panel().getByLabel("셀 2 결과")).toHaveText("15");
  assert.equal((await runs()).length, 10);
  await scene("history");
  await panel().getByLabel("실험 선택").selectOption(measured.item.id);
  const same = await execute("저장 조건으로 재실행", "probability");
  assert.equal(same.meta.matched, true);
  assert.equal(same.hash, measured.hash);
  await panel().getByLabel("실험 선택").selectOption(fixed.item.id);
  await expect(
    panel()
      .getByText(/previous \+ 7/)
      .first(),
  ).toBeVisible();
  const again = await execute("저장 조건으로 재실행", "notebook");
  assert.equal(again.meta.matched, true);
  await shot("research-replay");
  mark(
    "seeded binomial distribution with independent theoretical tail, .wa close/reopen, byte-identical result hashes for Monte Carlo and compiled notebook",
  );
}
