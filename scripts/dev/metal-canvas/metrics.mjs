import assert from "node:assert/strict";
export const round = (n) => Math.round(n * 1000) / 1000;

export function describe(samples) {
  assert(
    samples.length && samples.every(Number.isFinite),
    "Empty or non-numeric sample",
  );
  const ordered = samples.slice().sort((a, b) => a - b);
  const percentile = (p) => round(ordered[Math.ceil(p * ordered.length) - 1]);
  return {
    n: ordered.length,
    min: round(ordered[0]),
    mean: round(ordered.reduce((n, x) => n + x, 0) / ordered.length),
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: round(ordered.at(-1)),
  };
}
export function cadence(stamps, start, end) {
  assert(end > start);
  const ordered = stamps
    .filter((t) => t >= start && t < end)
    .sort((a, b) => a - b);
  const gaps = ordered.slice(1).map((t, i) => t - ordered[i]);
  return {
    fps: round((ordered.length * 1000) / (end - start)),
    count: ordered.length,
    intervalMs: describe(gaps),
    over17ms: gaps.filter((t) => t > 17).length,
    over34ms: gaps.filter((t) => t > 34).length,
  };
}
// Chromium 152 can give multiple surfaces the same display stamp, sometimes
// rounded a microsecond apart. Count distinct timestamps separately from events.
// This reports compositor feedback, never physical panel refreshes.
export function displayStats(events, start, end) {
  assert(Number.isFinite(start) && end > start);
  const frames = events.filter(
    (e) =>
      e.name === "Display::FrameDisplayed" &&
      e.ph === "I" &&
      e.ts >= start &&
      e.ts < end,
  );
  assert(frames.length > 1 && new Set(frames.map((e) => e.tid)).size === 1);
  const stamps = frames.map((e) => e.ts).sort((a, b) => a - b);
  const distinct = [];
  for (const t of stamps)
    if (!distinct.length || t - distinct.at(-1) > 100) distinct.push(t);
  return {
    event: "Display::FrameDisplayed",
    mergeWithinUs: 100,
    rawCount: stamps.length,
    merged: stamps.length - distinct.length,
    ...cadence(
      distinct.map((t) => t / 1000),
      start / 1000,
      end / 1000,
    ),
  };
}
// Timebase is local to each app. Never subtract stamps from different clocks.
// A renderer completion is a queue fence, not proof of display scan-out.
export function trialStats(data, start, end, count = 1) {
  assert(data.elapsed >= end);
  const desktop = Boolean(data.stats);
  if (desktop) {
    const s = data.stats;
    assert.deepEqual(s.errors, []);
    assert.equal(s.issued, s.released);
    assert.equal(s.pending, 0);
    if (s.sent !== undefined) {
      assert(s.sent <= s.issued && s.issued - s.sent <= 3 * count);
      assert(
        data.renders.length <= s.sent &&
          s.sent - data.renders.length <= 3 * count,
      );
    }
    assert.equal(s.issued + s.dropped, s.ticks * count);
    assert(s.high <= count * 3);
  }
  const grouped = Array.from({ length: count }, () => []);
  for (const row of data.renders) {
    assert.equal(row.length, 9);
    assert(row.every(Number.isFinite) && row[3] >= 0 && row[7] >= 0);
    if (row[0] >= start && row[0] < end) grouped[row[1]].push(row);
  }
  const measurePresentation = !desktop && !data.paced;
  const views = grouped.map((rows, i) => {
    assert.equal(new Set(rows.map((r) => r[2])).size, rows.length);
    const c = cadence(
      rows.map((r) => r[0]),
      start,
      end,
    );
    return {
      id: i,
      completed: c,
      metalMs: describe(rows.map((r) => r[3])),
      requestToGpuDoneMs: describe(rows.map((r) => r[7])),
      ...(desktop
        ? {
            sourceCommandMs: describe(rows.map((r) => r[4])),
            receivedMs: describe(rows.map((r) => r[5])),
            submittedMs: describe(rows.map((r) => r[6])),
            postMetalMs: describe(rows.map((r) => r[7] - r[4])),
            freshAnimationTicks: cadence(
              data.slices.filter((r) => r[1] === i).map((r) => r[0]),
              start,
              end,
            ),
          }
        : measurePresentation
          ? {
              presented: cadence(
                data.presentation.filter((r) => r[2] > 0).map((r) => r[0]),
                start,
                end,
              ),
              requestToPresentMs: describe(
                data.presentation
                  .filter((r) => r[0] >= start && r[0] < end && r[2] > 0)
                  .map((r) => r[2]),
              ),
            }
          : { paced: true }),
    };
  });
  return {
    windowMs: [round(start), round(end)],
    views,
    totalCompletedFps: round(views.reduce((n, v) => n + v.completed.fps, 0)),
    lifetime: desktop
      ? {
          requested: data.stats.ticks * count,
          issued: data.stats.issued,
          sent: data.stats.sent,
          completed: data.renders.length,
          released: data.stats.released,
          high: data.stats.high,
          noFreeSlot: data.stats.dropped,
          stale: data.ghost,
          metalBytes: data.stats.bytes,
          peakInFlight: data.peak,
          thermal: data.stats.thermal,
          battery: data.stats.battery,
        }
      : {
          screenMaxHz: data.maxHz,
          backingScale: data.scale,
          callbacks: data.frames,
          thermal: ["nominal", "fair", "serious", "critical"][data.thermal],
          noDrawableOrSlot: data.dropped,
          metalBytes: data.bytes,
        },
  };
}
export function inputStats(data, witness) {
  assert.equal(data.events.length, 60);
  const rows = data.events.map((e, i) => {
    assert.equal(e.id, i + 1);
    assert.equal(
      e.type,
      i % 2 === 0 ? "pointerdown" : "keydown",
      "input sequence",
    );
    const first = data.renders.find((r) => r[8] === e.id);
    assert(first && first[0] >= e.at);
    const shown = data.presentation?.find((r) => r[3] === e.id && r[2] > 0);
    if (witness) {
      assert.equal(first[2], e.token);
      assert(Math.abs(e.fromEvent - (first[0] - e.at)) < 0.01);
    }
    return {
      id: e.id,
      type: e.type,
      completed: round(first[0] - e.at),
      presented: shown ? round(shown[0] - e.at) : undefined,
    };
  });
  const output = {};
  for (const kind of ["pointerdown", "keydown"]) {
    // First 40 events have no screenshot readback on either platform.
    const events = rows.filter((e) => e.type === kind);
    const batch = events.slice(0, 20);
    const check = witness?.filter(
      (x) => x.id % 2 === (kind === "pointerdown" ? 1 : 0) && x.id > 40,
    );
    if (check) {
      assert.equal(check.length, 10);
      for (const x of check) {
        const [b, g, r] = x.pixel;
        assert(
          x.id % 2 ? b > 180 && r > 180 && g < 70 : b < 70 && r < 70 && g > 180,
        );
      }
    }
    output[kind] = {
      acknowledged: events.length,
      eventToGpuDoneMs: describe(batch.map((e) => e.completed)),
      ...(check
        ? {
            automationToReadbackMs: describe(check.map((x) => x.visualUpperMs)),
          }
        : data.paced
          ? {}
          : {
              eventToPresentMs: describe(
                batch.map((e) => e.presented).filter(Number.isFinite),
              ),
            }),
    };
  }
  return output;
}
export function summaryForRuns(runs) {
  assert.equal(runs.length, 3);
  const views = runs.flatMap((r) => r.views);
  const median = (fn) => describe(views.map(fn)).p50;
  const rates = runs.map((r) => r.totalCompletedFps / r.views.length);
  const fps = describe(rates);
  return {
    fpsPerView: fps.p50,
    minFps: fps.min,
    maxFps: fps.max,
    intervalP95: median((v) => v.completed.intervalMs.p95),
    intervalP99: median((v) => v.completed.intervalMs.p99),
    gpuP50: median((v) => v.metalMs.p50),
    gpuDoneP50: median((v) => v.requestToGpuDoneMs.p50),
    gpuDoneP95: median((v) => v.requestToGpuDoneMs.p95),
    gpuDoneP99: median((v) => v.requestToGpuDoneMs.p99),
    ...(views[0].presented
      ? { presentedFps: median((v) => v.presented.fps) }
      : views[0].paced
        ? { paced: true }
        : { freshTickFps: median((v) => v.freshAnimationTicks.fps) }),
  };
}
export function memoryStats(progress) {
  const mib = 1024 * 1024;
  assert(progress.length >= 179);
  assert(progress.at(-1).elapsed >= 1790000);
  const data = progress.map((p, i) => {
    assert.equal(p.issued - p.released, p.pending);
    assert(p.high <= 3 && p.pending >= 0);
    assert(!i || p.completed >= progress[i - 1].completed);
    assert(p.slots[0][1] && !p.errors.length);
    return [
      round(p.elapsed / 1000),
      p.completed,
      round(p.bytes / mib),
      round(p.usage.GPU.rssKiB / 1024),
      round(p.usage.Browser.rssKiB / 1024),
      round(p.usage.Tab.rssKiB / 1024),
      p.pending,
      p.dropped,
    ];
  });
  const trend = (col) => {
    const xs = data.filter((r) => r[0] >= 60);
    const sx = xs.reduce((n, r) => n + r[0], 0) / xs.length;
    const sy = xs.reduce((n, r) => n + r[col], 0) / xs.length;
    const slope =
      xs.reduce((n, r) => n + (r[0] - sx) * (r[col] - sy), 0) /
      xs.reduce((n, r) => n + (r[0] - sx) ** 2, 0);
    return {
      min: Math.min(...xs.map((r) => r[col])),
      max: Math.max(...xs.map((r) => r[col])),
      earlyMedian: describe(xs.slice(0, 12).map((r) => r[col])).p50,
      lateMedian: describe(xs.slice(-12).map((r) => r[col])).p50,
      slopeMiBPerMin: round(slope * 60),
    };
  };
  return {
    logged: data.length,
    unfocusedSamples: progress.filter((p) => p.focused === false).length,
    hiddenSamples: progress.filter((p) => p.hidden || p.visible !== "visible")
      .length,
    metal: trend(2),
    gpuProcess: trend(3),
    main: trend(4),
    renderer: trend(5),
    columns: [
      "seconds",
      "completed",
      "MTLDeviceMiB",
      "gpuRssMiB",
      "browserRssMiB",
      "rendererRssMiB",
      "pending",
      "noFreeSlot",
    ],
    data,
  };
}
