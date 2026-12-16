// This reader attaches to the app's in-process diagnostics channel. No
// native data or test controls are installed in the canvas or the project.
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { buildSolstice } from "./solstice-build.mjs";
import { cadence, describe, displayStats } from "./metal-canvas/metrics.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

const measure = (app) =>
  app.evaluate(({ app }) => {
    const frames = globalThis.solsticeEvents.splice(0);
    const ram = {};
    for (const m of app.getAppMetrics()) {
      if (!["GPU", "Tab", "Browser"].includes(m.type)) continue;
      ram[m.type] = (ram[m.type] ?? 0) + m.memory.workingSetSize;
    }
    return { end: performance.now(), frames, ram };
  });
const p = (input, quantile) => {
  const values = input.slice().sort((a, b) => a - b);
  return +(values[Math.floor((values.length - 1) * quantile)] ?? 0).toFixed(3);
};
function sample(frames, previous) {
  const times = frames.map((f) => f.at);
  const intervals = times
    .map((t, i) => t - (times[i - 1] ?? previous))
    .filter((ms) => ms > 0);
  const gpu = frames.map((f) => f.gpuMs);
  const elapsed = frames.map((f) => f.elapsed);
  const allocated = frames.map((f) => f.allocatedBytes);
  const span = times.at(-1) - times[0];
  return {
    frames: frames.length,
    fps: span > 0 ? +(((frames.length - 1) * 1000) / span).toFixed(3) : 0,
    gapP50: p(intervals, 0.5),
    gapP95: p(intervals, 0.95),
    gapP99: p(intervals, 0.99),
    maxGap: p(intervals, 1),
    over34: intervals.filter((t) => t > 34).length,
    gpuP50: p(gpu, 0.5),
    gpuP95: p(gpu, 0.95),
    elapsedP50: p(elapsed, 0.5),
    elapsedP95: p(elapsed, 0.95),
    allocatedMin: Math.min(...allocated),
    allocatedMax: Math.max(...allocated),
  };
}
export async function soak({
  page,
  app,
  node,
  screen,
  mark,
  evidence,
  output,
}) {
  await node().dblclick();
  await expect(screen()).toBeFocused();
  await expect(screen()).toHaveAttribute("width", "1920");
  await page.keyboard.press("p");
  await delay(1500);
  const first = await measure(app);
  assert(first.frames.at(-1)?.view?.[12] === -1);
  const id = first.frames.at(-1).id;
  const rows = [];
  const filename = path.join(output, "soak.jsonl");
  let prev = first.frames.at(-1).at;
  const wall = performance.now();
  const duration = 1800;
  // Wake up at sample boundaries without asking the compositor to repaint.
  for (let at = 15; at <= duration; at += 15) {
    await delay(Math.max(1, wall + at * 1000 - performance.now()));
    const { end, frames, ram } = await measure(app);
    const active = frames.filter(
      (f) => f.id === id && f.width === 1920 && f.view[12] === -1,
    );
    const row = {
      s: +((end - first.end) / 1000).toFixed(3),
      ram,
      ...sample(active, prev),
      last: active.at(-1)?.eye,
      otherFrames: frames.length - active.length,
    };
    await appendFile(filename, JSON.stringify(row) + "\n");
    if (at % 120 === 0 || at === 15)
      console.log(
        at + "s",
        row.frames,
        "fps",
        row.fps,
        "gpu",
        row.gpuP50,
        "bytes",
        row.allocatedMax,
      );
    assert(
      active.length > 0 && active.length === frames.length,
      "unexpected delivery interruption",
    );
    rows.push(row);
    prev = active.at(-1).at;
  }
  evidence.soak = {
    rows,
    submitted: rows.reduce((a, x) => a + x.frames, 0),
    allocatedMin: Math.min(...rows.map((r) => r.allocatedMin)),
    allocatedMax: Math.max(...rows.map((r) => r.allocatedMax)),
    medianFps: p(
      rows.map((r) => r.fps),
      0.5,
    ),
    medianGpuMs: p(
      rows.map((r) => r.gpuP50),
      0.5,
    ),
    medianP95: p(
      rows.map((r) => r.gapP95),
      0.5,
    ),
    maxGap: Math.max(...rows.map((r) => r.maxGap)),
  };
  assert(rows.at(-1).s >= 1799.9);
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "문서함으로", exact: true })
    .first()
    .click();
  await delay(6600);
  const final = await measure(app);
  const released = final.frames.at(-1)?.event === "idle";
  evidence.soak.released = released;
  evidence.soak.after = final.ram;
  assert(released);
  mark("30 minute automatic flight and idle release after closing the canvas");
}

async function wheelSequence(
  cdp,
  screen,
  cycles,
  steps,
  dwell,
  at = { x: 744, y: 485 },
) {
  const bounds = [];
  for (let j = 0; j < cycles; j++) {
    for (const [dx, dy, modifiers] of [
      [0, -36, 2],
      [96, 42, 0],
      [-96, -42, 0],
      [0, 36, 2],
    ]) {
      for (let n = 0; n < steps; n++) {
        const k = (1 - Math.cos((2 * Math.PI * (n + 0.5)) / steps)) / steps;
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          ...at,
          modifiers,
          deltaX: dx * k,
          deltaY: dy * k,
        });
        await delay(dwell);
        if (n % 5 === 0) bounds.push(await screen().boundingBox());
      }
    }
  }
  return Object.fromEntries(
    ["x", "y", "width"].map((field) => {
      const values = bounds.map((b) => b[field]);
      const limits = [Math.min(...values), Math.max(...values)];
      assert(limits[1] - limits[0] > 15, field + " did not change");
      return [field, limits];
    }),
  );
}

async function fullscreen({ page, node, button, screen }) {
  await node().click();
  await button("전체 화면").click();
  await expect(
    page.locator('[data-tool="solstice"][data-zoom="full"]'),
  ).toBeVisible();
  await expect(screen()).toBeFocused();
  await page.mouse.move(10, 16);
}

async function inputLatency({ page, app, screen, mark }) {
  // Bracket the Playwright input and the first changed camera pose in the
  // same main-process clock. This includes the test driver's dispatch cost.
  const events = { drag: [], keyboard: [] };
  const box = await screen().boundingBox();
  const x = box.x + box.width * 0.45,
    y = box.y + box.height * 0.52;
  for (let i = 0; i < 48; i++) {
    const drag = i % 2 === 0;
    await page.keyboard.press("1");
    await page.mouse.move(x, y);
    if (drag) await page.mouse.down();
    await delay(130 + ((i * 7) % 25));
    const { end, frames } = await measure(app);
    const before = frames.at(-1);
    assert(before?.width === 1920 && Math.abs(before.view[3] - 0.3545) < 0.002);
    if (drag) await page.mouse.move(x + 88, y);
    else await page.keyboard.down("ArrowRight");
    await delay(99);
    if (drag) await page.mouse.up();
    else await page.keyboard.up("ArrowRight");
    await delay(50);
    const after = await measure(app);
    const response = after.frames.find(
      (f) => f.view?.[3] > before.view[3] + 0.0001,
    );
    assert(response && response.at > end, "No camera acknowledgement");
    events[drag ? "drag" : "keyboard"].push(+(response.at - end).toFixed(3));
  }
  await page.keyboard.press("r");
  for (const [name, ms] of Object.entries(events)) {
    events[name] = { p50: p(ms, 0.5), p95: p(ms, 0.95), max: p(ms, 1), ms };
  }
  mark("48 inputs changed the next matching 1920x1080 Metal pose");
  return events;
}

export async function standalone({
  root,
  output,
  evidence,
  mark,
  sha,
  feedback,
}) {
  const exe = buildSolstice("window");
  const shader = path.join(root, "apps/desktop/solstice/Coast.metal");
  evidence.hashes["standalone"] = await sha(exe);
  evidence.hashes["Coast.metal"] = await sha(shader);
  evidence.standalone = {};
  for (const width of [1920, 2560, 3840]) {
    const dest = path.join(output, "direct-" + width + ".json");
    const presentation = path.join(output, "display-" + width + ".json");
    const args = [shader, String(width), dest];
    if (feedback) args.push(presentation);
    const r = await promisify(execFile)(exe, args, {
      timeout: 30000,
    });
    const frames = JSON.parse(await readFile(dest, "utf8"));
    assert(frames.length >= 30 && frames.every((f) => f.gpuMs > 0));
    const item = sample(frames);
    if (feedback) {
      const records = JSON.parse(await readFile(presentation, "utf8"));
      const callbacks = records.filter(([at]) => at >= 1800);
      const valid = callbacks.filter(([, ms]) => ms > 0);
      const shown = valid
        .map(([, ms]) => ms)
        .filter((t) => t >= 1800 && t < 11800);
      item.feedback = {
        callbacks: callbacks.length,
        visible: callbacks.filter(([, , v]) => v).length,
        valid: valid.length,
        display: shown.length >= 2 ? cadence(shown, 1800, 11800) : null,
        requestToDisplayMs: valid.length
          ? describe(valid.map(([at, ms]) => ms - at))
          : null,
      };
      console.log("drawable", width, valid.length, item.feedback.display?.fps);
    }
    evidence.standalone[width] = item;
    console.log(r.stdout.trim(), item.fps, item.gpuP50, item.elapsedP50);
  }
  mark(
    "Standalone CAMetalLayer using the same scene and shaders at 1080p, 1440p and 2160p",
  );
}

async function benchmark(context) {
  const {
    page,
    app,
    node,
    screen,
    shot,
    mark,
    evidence,
    output,
    button,
    openCanvas,
    galleryReady,
    gallery,
  } = context;
  const cdp = await page.context().newCDPSession(page);
  const live = page.locator("canvas[data-solstice][data-live]:visible");
  evidence.performance = {};
  // Keep each warmup, resize and screenshot outside the sampled window.
  async function run(
    name,
    width,
    { count = 1, action = () => delay(10000) } = {},
  ) {
    await expect(live).toHaveCount(count);
    await expect
      .poll(() =>
        live.evaluateAll((nodes) => nodes.map((n) => [n.width, n.height])),
      )
      .toEqual(Array.from({ length: count }, () => [width, (width * 9) / 16]));
    await delay(1800);
    const first = await measure(app);
    const motion = await action();
    const { end, frames, ram } = await measure(app);
    assert(
      frames.every((f) => f.event === "frame" && f.width === width),
      "Unexpected size or idle event in " + name,
    );
    const ids = [...new Set(frames.map((f) => f.id))];
    assert.equal(ids.length, count);
    const eyes = [];
    const seconds = (end - first.end) / 1000;
    const items = ids.map((id) => {
      const subset = frames.filter((f) => f.id === id);
      assert(subset.length > Math.floor(seconds * 2));
      eyes.push(subset.at(-1).eye);
      return sample(subset);
    });
    if (count > 1)
      assert.equal(
        new Set(eyes.map((v) => v.join(","))).size,
        count,
        "Each viewport must retain its own view",
      );
    const summary = {
      width,
      seconds: +seconds.toFixed(4),
      fps: +(frames.length / seconds).toFixed(2),
      ram,
      items,
      eyes,
      motion,
    };
    evidence.performance[name] = summary;
    console.log(
      name,
      summary.fps,
      "fps",
      items.map((s) => [s.frames, s.gpuP50, s.elapsedP50]),
    );
    await writeFile(path.join(output, name + ".json"), JSON.stringify(frames));
  }
  await run("preview", 1280);
  await run("moving", 1280, {
    action: () => wheelSequence(cdp, screen, 5, 24, 15),
  });
  await page.locator(".zoom-value:visible").click();
  await node().dblclick();
  await expect(screen()).toBeFocused();
  await run("active", 1920);
  evidence.input = await inputLatency(context);
  await page.keyboard.press("Escape");
  await fullscreen(context);
  await run("retina", 2560);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 2,
    mobile: false,
  });
  try {
    await run("uhd", 3840);
    await shot("uhd");
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
  }
  await page.keyboard.press("Escape");
  await delay(500);
  await page.keyboard.press("Escape");
  await page.mouse.click(140, 140);
  await expect(screen()).toHaveAttribute("width", "1280");
  mark(
    "Changing canvas position, zoom, direct input and 2560/3840 target sizes with actual WebGPU canvas dimensions",
  );
  await cdp.detach();

  async function quiet() {
    await delay(800);
    await measure(app);
    await delay(1200);
    const { frames } = await measure(app);
    assert(
      !frames.some((f) => f.event === "frame"),
      "Renderer kept drawing a static or inactive canvas",
    );
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await quiet();
  await expect(live).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect
    .poll(async () => (await measure(app)).frames.some((f) => f.width === 1280))
    .toBe(true);
  for (let step = 0; step < 5; step++) await button("축소").click();
  await expect(live).toHaveCount(0);
  await quiet();
  await page.locator(".zoom-value:visible").click();
  await expect(live).toHaveCount(1);
  mark(
    "Reduced motion and overview paused submission and returned to a live preview",
  );
  await node().click();
  await page.keyboard.press("Backspace");
  await expect(node()).toHaveCount(0);
  await delay(6300);
  const closed = await measure(app);
  assert.equal(closed.frames.at(-1)?.event, "idle");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(live).toHaveCount(1, { timeout: 14000 });
  mark(
    "Delete, idle release of the renderer and undo with a fresh live texture",
  );

  await button("문서함으로").click();
  await openCanvas(gallery);
  await galleryReady();
  await page.mouse.move(65, 74);
  await run("four", 768, { count: 4 });
  await shot("four");
  await fullscreen(context);
  await expect(live).toHaveCount(1);
  await run("focused", 2560, { action: () => delay(3500) });
  await page.keyboard.press("Escape");
  await expect(live).toHaveCount(4);
  mark(
    "Four independent views of the scene, one while focused and four again on return",
  );
}
export { benchmark as performance };

// CDP only sees the isolated project window. Capture and encode separately
// from every performance sample, preserving actual compositor timestamps.
export async function video(context) {
  const { page, app, screen, shot, mark, evidence, output } = context;
  const cdp = await page.context().newCDPSession(page);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 810),
  );
  const frames = path.join(output, "frames");
  await mkdir(frames);
  const list = [];
  const listener = ({ sessionId, data, metadata }) => {
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    const filename = String(list.length).padStart(5, "0") + ".jpg";
    list.push({
      filename,
      at: metadata.timestamp,
      pending: writeFile(
        path.join(frames, filename),
        Buffer.from(data, "base64"),
      ),
    });
  };
  await page.mouse.move(202, 121);
  await delay(1250);
  await shot("opening");
  cdp.on("Page.screencastFrame", listener);
  const cuts = [];
  const cut = () => cuts.push(list.length);
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 89,
    maxWidth: 1440,
    maxHeight: 810,
    everyNthFrame: 1,
  });
  try {
    await delay(1250);
    await wheelSequence(cdp, screen, 1, 22, 10, { x: 744, y: 424 });
    await delay(450);
    cut();
    await fullscreen(context);
    await delay(500);
    cut();
    await delay(250);
    await page.keyboard.press("p");
    const start = performance.now();
    async function to(seconds) {
      await delay(Math.max(0, start + seconds * 1000 - performance.now()));
    }
    await to(10.7);
    await page.keyboard.press("n");
    await to(20.2);
    cut();
    await to(25.3);
    await page.keyboard.press("n");
    await to(31.3);
    cut();
    await to(34.5);
    cut();
    await to(40.8);
    cut();
    await to(45.8);
    cut();
    await to(52);
    await page.keyboard.press("n");
    await to(56.5);
    await page.keyboard.press("6");
    cut();
    await delay(4100);
    cut();
    await page.keyboard.press("1");
    await page.keyboard.press("n");
    await delay(1450);
    cut();
    await page.keyboard.press("Escape");
    await delay(400);
    await page.keyboard.press("Escape");
    await page.mouse.click(153, 137);
    await expect(screen()).toHaveAttribute("width", "1280");
    await delay(500);
    cut();
    await delay(1300);
    cut();
    await context.button("문서함으로").click();
    await context.openCanvas(context.gallery);
    await context.galleryReady();
    await page.mouse.move(85, 122);
    const views = page.locator("canvas[data-solstice][data-live]:visible");
    const bounds = () =>
      views.evaluateAll((list) =>
        list.map((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { left, right, top, bottom };
        }),
      );
    const initial = await bounds();
    const top = Math.min(...initial.map((b) => b.top));
    const bottom = Math.max(...initial.map((b) => b.bottom));
    await page.mouse.wheel(0, (top + bottom) / 2 - 445);
    await delay(900);
    const visible = await bounds();
    assert(
      visible.length === 4 &&
        visible.every(
          (b) =>
            b.left >= 0 && b.right <= 1440 && b.top >= 80 && b.bottom <= 810,
        ),
      JSON.stringify(visible),
    );
    cut();
    await delay(3600);
    cut();
  } finally {
    await cdp.send("Page.stopScreencast");
    cdp.off("Page.screencastFrame", listener);
    await cdp.detach();
  }
  await shot("gallery");
  await Promise.all(list.map((f) => f.pending));
  assert(list.length > 750);
  const lines = list.map((f, i) => {
    const seconds =
      i + 1 === list.length ? 1 / 30 : Math.max(0.001, list[i + 1].at - f.at);
    return (
      "file '" +
      f.filename +
      "'\noption framerate 120\nduration " +
      seconds.toFixed(6)
    );
  });
  await writeFile(path.join(frames, "all.list"), lines.join("\n") + "\n");
  // Only cut between shots. No simulated frames, speed-up or optical flow.
  const [
    open,
    fly,
    bridge,
    sky,
    descent,
    sea,
    exit,
    lighthouse,
    back,
    home,
    canvas,
    end,
    gallery,
    stop,
  ] = cuts;
  const highlight = [
    ...lines.slice(0, open),
    ...lines.slice(fly, bridge),
    ...lines.slice(lighthouse + 5, back - 2),
    ...lines.slice(sky, descent),
    ...lines.slice(sea, exit),
    ...lines.slice(back + 5, home),
    ...lines.slice(canvas, end),
    ...lines.slice(gallery, stop),
  ];
  const manifest = path.join(frames, "highlights.list");
  await writeFile(manifest, highlight.join("\n") + "\n");
  console.log("Recorded", list.length, "frames", cuts);
  const file = path.join(output, "solstice.mp4");
  await promisify(execFile)(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      manifest,
      "-an",
      "-vf",
      "fps=30,scale=1440:810:flags=lanczos:out_color_matrix=bt709,format=yuv420p",
      "-c:v",
      "libx264",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-preset",
      "slow",
      "-crf",
      "23",
      "-movflags",
      "+faststart",
      file,
    ],
    { timeout: 240000 },
  );
  const probe = await promisify(execFile)("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=width,height,duration,nb_frames,codec_name",
    "-of",
    "json",
    file,
  ]);
  const [stream] = JSON.parse(probe.stdout).streams;
  assert(
    stream.duration > 28 && stream.width === 1440 && stream.height === 810,
  );
  evidence.recording = { frames: list.length, cuts, stream };
  console.log(evidence.recording);
  mark(
    "Recorded the ADE viewport, flight, lighting changes and four live cameras from the signed Electron renderer",
  );
}

// One app window, fresh user-data directory. Chromium reports compositor
// feedback for the window, not individual canvas elements or physical scanout.
export async function trace(context) {
  const {
    app,
    page,
    node,
    screen,
    button,
    output,
    mark,
    evidence,
    gallery,
    openCanvas,
    galleryReady,
  } = context;
  const cdp = await page.context().newCDPSession(page);
  evidence.traces = {};
  async function record(tag, width, count = 1, action = () => delay(6000)) {
    const live = page.locator("canvas[data-solstice][data-live]:visible");
    await expect
      .poll(() => live.evaluateAll((list) => list.map((c) => c.width)))
      .toEqual(Array(count).fill(width));
    await delay(1800);
    const file = path.join(output, tag + ".trace.json");
    await app.evaluate(({ contentTracing }) =>
      contentTracing.startRecording({
        included_categories: ["benchmark", "blink.user_timing"],
        recording_mode: "record-until-full",
        trace_buffer_size_in_kb: 65536,
      }),
    );
    let usage, first, last;
    try {
      first = await measure(app);
      await page.evaluate(() => performance.mark("solstice-start"));
      await action();
      await page.evaluate(() => performance.mark("solstice-end"));
      last = await measure(app);
      // Let feedback for the last presents arrive before stopping the trace.
      await delay(180);
      usage = await app.evaluate(({ contentTracing }) =>
        contentTracing.getTraceBufferUsage(),
      );
    } finally {
      await app.evaluate(
        ({ contentTracing }, file) => contentTracing.stopRecording(file),
        file,
      );
    }
    const { traceEvents: events } = JSON.parse(await readFile(file, "utf8"));
    const start = events.find((e) => e.name === "solstice-start")?.ts;
    const end = events.find((e) => e.name === "solstice-end")?.ts;
    assert(end > start && usage.percentage < 1);
    const frames = last.frames;
    assert(frames.every((f) => f.width === width));
    assert.equal(new Set(frames.map((f) => f.id)).size, count);
    const feedback = events.filter(
      (e) =>
        e.name === "Display::FrameDisplayed" &&
        e.ph === "I" &&
        e.ts >= start &&
        e.ts < end,
    );
    const summary = {
      width,
      count,
      elapsedMs: (end - start) / 1000,
      usage,
      submitted: frames.length,
      perViewFps: +(
        (1000 * frames.length) /
        count /
        (last.end - first.end)
      ).toFixed(3),
      display: feedback.length > 1 ? displayStats(events, start, end) : null,
    };
    evidence.traces[tag] = summary;
    console.log(
      tag,
      "per view",
      summary.perViewFps,
      "window",
      summary.display?.fps,
      "p95",
      summary.display?.intervalMs.p95,
    );
  }
  try {
    await record("preview", 1280);
    await record("motion", 1280, 1, () =>
      wheelSequence(cdp, screen, 2, 24, 15),
    );
    await page.locator(".zoom-value:visible").click();
    await node().dblclick();
    await expect(screen()).toBeFocused();
    await record("active", 1920);
    await page.keyboard.press("Escape");
    await fullscreen(context);
    await record("retina", 2560);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 2,
      mobile: false,
    });
    try {
      await record("uhd", 3840);
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    }
    await page.keyboard.press("Escape");
    await delay(500);
    await page.keyboard.press("Escape");
    await button("문서함으로").click();
    await openCanvas(gallery);
    await galleryReady();
    await page.mouse.move(68, 79);
    await record("four", 768, 4);
    mark(
      "Collected separate drawable and Chromium display feedback for one isolated window",
    );
  } finally {
    await cdp.detach();
  }
}
