import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cadence,
  describe,
  displayStats,
  inputStats,
  memoryStats,
  trialStats,
  summaryForRuns,
} from "./metrics.mjs";
test("use wall time, not reciprocal frame time; exclude the upper boundary", () => {
  const q = cadence([0, 90, 110, 120, 150, 180, 190, 200, 250], 100, 200);
  assert.equal(q.fps, 50);
  assert.equal(q.intervalMs.p50, 10);
  assert.equal(q.intervalMs.p95, 30);
  assert.equal(q.over17ms, 2);
  assert.equal(describe(Array.from({ length: 100 }, (_, i) => i + 1)).p99, 99);
  assert.throws(() => describe([NaN]));
});
test("compositor events sharing a refresh stamp do not inflate cadence", () => {
  const e = [15001, 5000, 5001, 15001, 25000, 35000].map((ts) => ({
    ts,
    ph: "I",
    name: "Display::FrameDisplayed",
    tid: 42,
  }));
  const r = displayStats(e, 5000, 35000);
  assert.equal(r.rawCount, 5);
  assert.equal(r.merged, 2);
  assert.equal(r.fps, 100);
  assert.throws(() => displayStats([], 5000, 35000));
});
test("separate views, distinguish queue completions from animation frames and audit the pool", () => {
  const renders = [0, 1].flatMap((i) =>
    [1, 2, 3, 4].map((n) => [10 * n, i, n * 2 + i, 1, 2, 3, 4, 5, 0]),
  );
  const d = {
    elapsed: 50,
    renders,
    slices: [
      [10, 0],
      [17, 1],
      [25, 0],
      [35, 1],
      [41, 0],
    ],
    stats: {
      errors: [],
      ticks: 5,
      dropped: 2,
      issued: 8,
      released: 8,
      pending: 0,
      high: 6,
    },
  };
  const r = trialStats(d, 0, 50, 2);
  assert.equal(r.totalCompletedFps, 160);
  assert.equal(r.views[0].completed.fps, 80);
  assert.equal(r.views[1].freshAnimationTicks.fps, 40);
  assert.equal(r.views[1].postMetalMs.mean, 3);
  assert.throws(() =>
    trialStats({ ...d, renders: [...d.renders, d.renders[0]] }, 0, 50, 2),
  );
  d.stats.released--;
  assert.throws(() => trialStats(d, 0, 50, 2));
});
test("a timer-paced native trial cannot count zero presentation stamps as visible", () => {
  const sample = {
    elapsed: 100,
    renders: [10, 20, 30].map((t) => [t, 0, t, 1, 2, 0, 0, 2, 0]),
    presentation: [[-1, 10, -1]],
    paced: true,
  };
  const run = trialStats(sample, 0, 100);
  const result = summaryForRuns([run, run, run]);
  assert.equal(result.fpsPerView, 30);
  assert.equal(result.paced, true);
  assert.equal(result.presentedFps, undefined);
  assert.throws(() => trialStats({ ...sample, paced: false }, 0, 100));
  const presented = trialStats(
    {
      ...sample,
      paced: false,
      presentation: [
        [22, 10, 12],
        [31, 20, 11],
      ],
    },
    0,
    100,
  );
  assert.equal(presented.views[0].presented.fps, 20);
});
test("a signalled input is timed once; readback and ordinary timings stay distinct", () => {
  const events = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1,
    at: i * 100,
    fromEvent: i < 40 ? 5 : 23,
    token: 10 + i,
    type: i % 2 ? "keydown" : "pointerdown",
  }));
  const renders = events.map((e) => [
    e.at + e.fromEvent,
    0,
    e.token,
    1,
    2,
    2,
    2,
    4,
    e.id,
  ]);
  const check = events.slice(40).map(({ id }) => ({
    id,
    pixel: id % 2 ? [255, 0, 255] : [0, 255, 0],
    visualUpperMs: 33,
  }));
  const r = inputStats({ events, renders }, check);
  assert.equal(r.keydown.eventToGpuDoneMs.p95, 5);
  assert.equal(r.pointerdown.automationToReadbackMs.n, 10);
  check[0].pixel = [0, 255, 0];
  assert.throws(() => inputStats({ events, renders }, check));
});
test("memory separates Metal bytes from GPU process RSS and catches lost progress", () => {
  const readings = Array.from({ length: 180 }, (_, i) => ({
    elapsed: (i + 1) * 10000,
    completed: i * 55,
    issued: i * 55,
    released: i * 55,
    pending: 0,
    high: 3,
    bytes: 4 * 1024 ** 2,
    errors: [],
    slots: [[i * 55, true]],
    visible: "visible",
    usage: {
      GPU: { rssKiB: 1024 * i },
      Tab: { rssKiB: 0 },
      Browser: { rssKiB: 0 },
    },
  }));
  const r = memoryStats(readings);
  assert.equal(r.gpuProcess.slopeMiBPerMin, 6);
  assert.equal(r.metal.slopeMiBPerMin, 0);
  readings[40].slots[0][1] = false;
  assert.throws(() => memoryStats(readings));
  assert.throws(() => memoryStats(readings.slice(0, 120)));
});
