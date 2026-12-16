// Use an isolated run directory. Export measurements only; never archive
// the private Electron profile, app tokens, .wa file or raw Chromium traces.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, resolve, join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  round,
  describe,
  displayStats,
  cadence,
  trialStats,
  inputStats,
  memoryStats,
  summaryForRuns,
} from "./metrics.mjs";
const run = process.argv[2] || process.env.WA_TASK_ARGS?.trim();
assert(
  /^metal-(suite|paced|soak|trace|parity|video|quick|smoke|native|input)-\d+$/.test(
    run,
  ),
  "Pass the metal-<mode>-<time> run name",
);
const folder = resolve(".analysis/canvas-ade", run);
const digests = {};
const read = (name) => {
  const buf = readFileSync(join(folder, name));
  digests[name] = createHash("sha256").update(buf).digest("hex");
  return buf;
};
const get = (n) => JSON.parse(read(n + ".json"));
const lines = (n) =>
  read(n + ".jsonl")
    .toString()
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
const meta = get("meta");
assert(meta.passed, "Incomplete execution");
const result = { run: basename(folder), meta, rawSHA256: digests };
const trial = (tag, n = 1) => {
  const d = get(tag);
  assert(d.elapsed >= 18000);
  if (d.stats) {
    const setup = get(tag + ".setup");
    assert.equal(setup.height, (setup.width * 9) / 16);
    assert.equal(setup.count, n);
    assert.equal(setup.boxes.length, n);
    assert(
      setup.boxes.every(
        (b) => b[0] >= 0 && b[1] >= 0 && b[2] >= 470 && b[3] >= 260,
      ),
    );
    assert.equal(setup.width, n === 4 ? 1920 : Number(tag.split("-")[1]));
  }
  if (!d.stats) {
    assert.equal(d.width, Number(tag.split("-")[d.copyPass ? 2 : 1]));
    assert.equal(d.height, (d.width * 9) / 16);
    assert.equal(d.paced, meta.mode === "paced");
    assert.equal(d.copyPass, tag.startsWith("native-copy"));
    assert.equal(d.submitted, d.renders.length);
  }
  return trialStats(d, 3000, 18000, n);
};
const group = (prefix, n = 1) => {
  const trials = [1, 2, 3].map((i) => trial(prefix + "-" + i, n));
  return { summary: summaryForRuns(trials), trials };
};
function compare() {
  const comparison = {};
  for (const width of ["1920", "2560", "3840"]) {
    const native = group("native-" + width),
      electron = group("electron-" + width);
    const a = native.summary,
      b = electron.summary;
    const delta = {
      fps: round(b.fpsPerView - a.fpsPerView),
      percent: round(100 * (b.fpsPerView / a.fpsPerView - 1)),
      gpuDoneP50Ms: round(b.gpuDoneP50 - a.gpuDoneP50),
      gpuDoneP95Ms: round(b.gpuDoneP95 - a.gpuDoneP95),
    };
    comparison[width] = { native, electron, delta };
    console.log(width, a, b, delta);
  }
  return comparison;
}
function motion() {
  const { before, after } = get("motion.interval");
  const path = get("motion-path");
  const range = (key) => {
    const a = path.map((r) => r[1][key]);
    return [round(Math.min(...a)), round(Math.max(...a))];
  };
  const ranges = Object.fromEntries(
    ["x", "y", "width", "height"].map((k) => [k, range(k)]),
  );
  for (const [a, b] of Object.values(ranges)) assert(b - a > 15);
  return {
    samples: path.length,
    ranges,
    ...trialStats(
      get("motion"),
      before.time,
      Math.min(after.time, get("motion").elapsed),
    ),
  };
}
function soak() {
  const d = get("soak"),
    progress = lines("soak.progress"),
    chunks = lines("soak.chunks");
  for (const key of ["renders", "slices"]) {
    const tail = d[key];
    d[key] = chunks.flatMap((c) => c[key]);
    d[key].push(...tail);
  }
  const n = d.renders.length;
  assert(d.elapsed >= 1800000);
  assert(n <= d.stats.sent && n >= d.stats.sent - 3);
  assert.equal(progress.length, chunks.length);
  const stats = trialStats(d, 0, 1800000);
  const byMinute = Array.from({ length: 30 }, (_, i) => {
    const t = i * 60000;
    const active = d.renders.filter((r) => r[0] >= t && r[0] < t + 60000);
    const c = cadence(
      active.map((r) => r[0]),
      t,
      t + 60000,
    );
    return [
      i + 1,
      c.fps,
      c.intervalMs.p95,
      c.intervalMs.p99,
      c.intervalMs.max,
      describe(active.map((r) => r[7])).p95,
    ];
  });
  return {
    durationMs: round(d.elapsed),
    completedTotal: n,
    stats,
    memory: memoryStats(progress),
    minuteColumns: [
      "minute",
      "completedFps",
      "intervalP95",
      "intervalP99",
      "intervalWorst",
      "gpuDoneP95",
    ],
    byMinute,
  };
}
switch (meta.mode) {
  case "smoke":
    result.single = trialStats(get("smoke"), 2500, 5000);
    break;
  case "quick":
    result.hires = trialStats(get("hires"), 2500, 6000);
    result.four = trialStats(get("four"), 2500, 6000, 4);
    result.motion = trialStats(get("motion"), 2500, 12500);
    result.input = inputStats(get("input"), get("witness"));
    break;
  case "paced":
  case "suite":
    result.comparison = compare();
    result.intermediate = {};
    for (const w of [1920, 3840])
      result.intermediate[w] = trial("native-copy-" + w);
    result.four = group("four", 4);
    result.motion = motion();
    result.input = {
      native: inputStats(get("native-input")),
      electron: inputStats(get("input"), get("witness")),
    };
    break;
  case "soak":
    result.soak = soak();
    console.log(
      result.soak.stats.views[0],
      result.soak.memory.metal,
      result.soak.memory.gpuProcess,
    );
    break;
  case "parity":
    result.image = get("comparison");
    read("native.png");
    read("electron.png");
    break;
  case "trace":
    for (const tag of [
      "compositor-1920-1",
      "compositor-3840-1",
      "compositor-1920-4",
      "compositor-motion",
    ]) {
      const trace = get(tag + ".trace"),
        events = trace.traceEvents;
      const start = events.find((e) => e.name === "tidal-start")?.ts;
      const end = events.find((e) => e.name === "tidal-end")?.ts;
      const buffer = get(tag + ".trace-buffer");
      assert(buffer.percentage < 1);
      const display = displayStats(events, start, end);
      result[tag] = {
        elapsedMs: round((end - start) / 1000),
        buffer,
        display,
      };
      console.log(tag, display.rawCount, display.merged, display.fps);
    }
    break;
  case "video":
    read("metal-canvas.mp4");
    break;
  default:
    throw Error("Use suite, paced, soak, quick, smoke, parity, trace or video");
}
for (const tag of [
  "smoke",
  "four",
  "hires",
  "motion",
  "four-1",
  "electron-1920-1",
  "electron-3840-1",
  "soak",
  "still",
  "quartet",
  "reel",
]) {
  if (existsSync(join(folder, tag + ".png"))) read(tag + ".png");
}
const text = JSON.stringify(result, null, 2) + "\n";
assert(!/\/Users\/|owner\.key|personalSecret|Bearer /.test(text));
writeFileSync(join(folder, "metrics.json"), text);
console.log("Report", join(folder, "metrics.json"));
