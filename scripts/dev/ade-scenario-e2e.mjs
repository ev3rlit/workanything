import { expect as base } from "@playwright/test";
import { strict as assert } from "node:assert";
import { readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { tool, create } from "./ade-inputs.mjs";
import { connect } from "./ade-computing-e2e.mjs";
const expect = base.configure({ timeout: 18000 });

async function reference(output, deck, rows, name) {
  const image = process.env.WA_ADE_SPICE_IMAGE;
  assert.ok(
    image && /^workanything:ade-spice-[\w.-]+$/.test(image),
    "provide WA_ADE_SPICE_IMAGE from scripts/dev/ade-spice.Dockerfile",
  );
  const result = await new Promise((resolve, reject) => {
    const child = execFile(
      "docker",
      [
        "run",
        "-i",
        "--rm",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=8m",
        "--cap-drop=ALL",
        "--pids-limit",
        "32",
        "--memory",
        "128m",
        image,
      ],
      { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(err.message + " " + stderr.slice(-500)));
        else resolve(stdout);
      },
    );
    child.stdin.end(deck);
  });
  await writeFile(join(output, name + "-reference.txt"), result);
  const samples = result
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((p) => p.length === 4 && /^\d+$/.test(p[0]))
    .map((p) => p.slice(1).map(Number));
  assert.ok(
    samples.length > 490,
    JSON.stringify({ n: samples.length, head: result.slice(0, 500) }),
  );
  // Compare at each of the exported sample times using the two enclosing
  // ngspice time points. Its adaptive integration starts just after t = 0.
  let at = 1,
    maxV = 0,
    maxI = 0;
  for (const [ms, v, i] of rows.slice(1)) {
    const t = ms / 1000;
    while (at < samples.length - 1 && samples[at][0] < t) at++;
    const a = samples[at - 1],
      b = samples[at];
    assert.ok(a[0] <= t + 1e-10 && b[0] >= t - 1e-10 && b[0] > a[0]);
    const weight = (t - a[0]) / (b[0] - a[0]);
    const expected = (k) => a[k] + (b[k] - a[k]) * weight;
    maxV = Math.max(maxV, Math.abs(expected(1) - v));
    maxI = Math.max(maxI, Math.abs(-1000 * expected(2) - i));
  }
  assert.ok(maxV < 0.0003 && maxI < 0.0003, JSON.stringify({ maxV, maxI }));
  return {
    index: name,
    referencePoints: samples.length,
    compared: rows.length - 1,
    maxErrorV: maxV,
    maxErrorMA: maxI,
    hash: createHash("sha256").update(result).digest("hex"),
  };
}

export async function run(ctx) {
  let { page } = ctx;
  const {
    output,
    read,
    apply,
    button,
    shot,
    reopen,
    evidence,
    mark,
    saveTo,
    add,
  } = ctx;
  evidence.spice = [];
  const controls = async (o, open = true, include = []) => {
    await expect(view(o)).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open, include: include.map((n) => n.id) },
    );
    await expect(view(o)).toHaveAttribute(
      "data-zoom",
      open ? "edit" : "preview",
    );
  };
  const view = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const rc = await add("scenario", "시뮬레이션");
  const prop = (name) => view(rc).getByLabel(name, { exact: true });
  const change = async (name, value) => {
    await prop(name).fill(String(value));
    await prop(name).press("Enter");
    await expect(prop(name)).not.toHaveAttribute("data-editor-escape", "draft");
  };
  const result = (o) => view(o).locator("dl");
  const model = async (m) => prop("실험 모델").selectOption(m);
  const save = async (type, name = type) => {
    const path = await saveTo(name + (type === "spice" ? ".cir" : ".csv"));
    await prop("실험 내보내기").selectOption(type);
    return readFile(await path(), "utf8");
  };
  const data = async (name) =>
    (await save("csv", name))
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((row) => row.split(",").map(Number));
  const baseline = async (name) => {
    const series = await data(name);
    const deck = await save("spice", name);
    const measure = await reference(output, deck, series, name);
    evidence.spice.push(measure);
    return series;
  };
  await expect(prop("실험 모델")).toHaveValue("rc");
  await expect(result(rc)).toContainText("10 ms");
  const pass = await baseline("charge");
  assert.equal(pass[0][1], 0);
  assert.equal(pass[0][2], 5);
  await button(view(rc), "비교 기준 저장").click();
  await expect(prop("비교 기준")).not.toHaveValue("");
  await change("저항", 2000);
  await expect(result(rc)).toContainText("20 ms");
  await expect(view(rc).locator(".math-trace")).toHaveCount(2);
  await shot("rc-compare");
  await change("전원 전압", 0);
  await change("초기 전압", 4);
  await prop("표시 계열").selectOption("current");
  const drop = await baseline("discharge");
  assert.equal(drop[0][1], 4);
  assert.equal(drop[0][2], -2);
  await button(view(rc), "전체 화면").click();
  await expect(view(rc)).toHaveAttribute("data-zoom", "full");
  const plot = prop("전류 그래프");
  await plot.focus();
  await plot.press("End");
  await expect(plot).toHaveAttribute("aria-valuenow", "501");
  await shot("rc-full");
  await page.keyboard.press("Escape");
  await expect(view(rc)).toHaveAttribute("data-zoom", "edit");
  mark(
    "real RC charging and discharging decks in network-disabled ngspice, interpolated voltage and opposite source current at 1000 grid times; pinned trace, keyboard cursor and fullscreen exit",
  );
  await model("flow");
  await expect(result(rc)).toContainText("누적 이자");
  await change("연이율", 12);
  await change("기간", 12);
  const flow = await data("monthly");
  assert.equal(flow.length, 13);
  const expected = 1000 * 1.01 ** 12 + (100 * (1.01 ** 12 - 1)) / 0.01;
  assert.ok(Math.abs(flow.at(-1)[1] - expected) < 1e-8);
  await shot("cashflow");
  await model("fall");
  await expect(result(rc)).toContainText("낙하 시간");
  await change("시작 높이", 30);
  const fall = await data("fall");
  assert.ok(Math.abs(fall.at(-1)[2] ** 2 / 2 - 30 * 9.81) < 1e-9);
  await model("chance");
  await expect(result(rc)).toContainText("이론 확률");
  await change("성공 확률", 0.5);
  const repeat = await data("seeded");
  assert.equal(repeat.length, 13);
  assert.ok(
    Math.abs(repeat[0][2] - 1 / 4096) < 1e-15,
    "the exported distribution still uses the former chance",
  );
  await change("시드", 912);
  assert.notDeepEqual(await data("new-seed"), repeat);
  await change("시드", 7621);
  assert.deepEqual(await data("same-seed"), repeat);
  await change("시행 수", 2);
  await expect(view(rc).getByRole("alert")).toContainText("최소 성공 수");
  await change("시행 수", 12);
  await expect(result(rc)).toContainText("관측 확률");
  await shot("probability-samples");
  evidence.models = {
    balance: flow.at(-1)[1],
    observedVelocity: fall.at(-1)[2],
    seeded: repeat,
  };
  mark(
    "independent compound formula and conservation of energy; probability recovers after invalid target and yields identical CSV only after restoring its seed",
  );
  await model("rc");
  await expect(prop("저항")).toHaveValue("2000");
  await change("전원 전압", 5);
  await change("초기 전압", 0);
  const lab = {
    ...tool("scenario", "실험 2", 3620, 230, { scenario: "rc" }),
    width: 654,
    height: 442,
  };
  const r = {
    ...tool("parameter", "저항", 3310, 294, {
      min: 0,
      max: 5000,
      value: 1000,
      step: 1000,
      unit: "Ω",
    }),
    width: 248,
    height: 136,
  };
  const wave = {
    ...tool("metric", "출력 전압", 4340, 282),
    width: 242,
    height: 204,
  };
  const reading = {
    ...tool("metric", "시정수", 4340, 538),
    width: 242,
    height: 152,
  };
  const stats = {
    ...tool("laboratory", "원격 수열 계산", 9500, 285),
    height: 450,
    width: 600,
  };
  const mean = {
    ...tool("metric", "평균 전압", 3310, 538),
    width: 248,
    height: 152,
  };
  await apply(create([lab, r, wave, reading, stats, mean]));
  for (const args of [
    [r, "value", lab, "resistance"],
    [lab, "samples", wave, "series", "wa.series/v1"],
    [lab, "constant", reading, "value"],
    [lab, "samples", stats, "samples", "wa.series/v1"],
    [stats, "mean", mean, "value"],
  ])
    await connect(ctx, ...args);
  await controls(lab, true, [r, wave, reading, mean]);
  const number = (o) => view(o).getByLabel("현재 값", { exact: true });
  const meanV = (R) =>
    Array.from(
      { length: 501 },
      (_, i) => 5 * (1 - Math.exp((-0.1 * i) / (R / 100))),
    ).reduce((a, b) => a + b) / 501;
  const ok = async (R) => {
    await expect(number(reading)).toHaveText(
      new RegExp("^" + String(R / 100) + "( |$)"),
    );
    await expect
      .poll(async () =>
        Math.abs(parseFloat(await number(mean).innerText()) - meanV(R)),
      )
      .toBeLessThan(0.0001);
    await expect(view(wave).locator(".signal-metric")).toHaveAttribute(
      "data-status",
      "connected",
    );
    await expect(view(wave).locator(".signal-x span").last()).toHaveText(
      "50 ms",
    );
  };
  await ok(1000);
  await view(lab).getByLabel("실험 모델").selectOption("fall");
  await expect(view(lab).getByRole("alert")).toContainText("기존 연결");
  await button(view(lab), "오류 닫기").click();
  await view(r).getByRole("slider").press("ArrowRight");
  await ok(2000);
  await shot("rc-linked");
  await view(r).getByRole("slider").press("Home");
  await expect(view(lab)).toContainText("잘못된 값");
  await expect(number(mean)).toHaveCount(0);
  await view(r).getByRole("slider").press("ArrowRight");
  await ok(1000);
  await controls(lab, false);
  await page.mouse.move(716, 480);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 134);
  await page.keyboard.up("Control");
  await expect(view(lab)).toHaveAttribute("data-zoom", "overview");
  await expect(view(lab).locator("button:visible")).toHaveCount(0);
  await shot("rc-overview");
  await controls(lab, false);
  mark(
    "typed slider input, 501 voltage samples to a graph and offscreen statistics, derived mean returned without opening the lab; invalid input clears data, model cannot silently change connected ports",
  );
  page = await reopen();
  await controls(lab, true, [r, wave, reading, mean]);
  await ok(1000);
  await controls(rc);
  await expect(prop("저항")).toHaveValue("2000");
  await expect(prop("비교 기준").locator("option")).toHaveCount(2);
  assert.ok(
    (await read()).objects.find((o) => o.data.ade?.kind === "scenario-run"),
  );
  mark(
    "reloaded analytical chain, original settings, history and selected model in the same file",
  );
}
