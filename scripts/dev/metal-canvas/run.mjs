import { _electron as electron, expect } from "@playwright/test";
import { preview } from "vite";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, readFile, readdir, access } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID, createHash } from "node:crypto";
const dir = import.meta.dirname,
  root = process.cwd(),
  exec = promisify(execFile);
const mode = process.argv[2] || process.env.WA_TASK_ARGS?.trim() || "smoke";
assert(
  [
    "smoke",
    "suite",
    "paced",
    "soak",
    "native",
    "input",
    "quick",
    "trace",
    "parity",
    "video",
  ].includes(mode),
);
assert.equal(process.platform, "darwin");
const out = path.join(
  root,
  ".analysis/canvas-ade",
  "metal-" + mode + "-" + Date.now(),
);
await mkdir(out, { recursive: true, mode: 0o700 });
console.log(out);
const shader = path.join(dir, "Scene.metal");
const common = [
  "clang++",
  "-std=c++20",
  "-fobjc-arc",
  "-O3",
  "-Wall",
  ...["AppKit", "Foundation", "QuartzCore", "Metal", "IOSurface"].flatMap(
    (x) => ["-framework", x],
  ),
];
const compile = async (args) => {
  const result = await exec("xcrun", [...common, ...args]);
  if (result.stderr) console.log(result.stderr);
};
const includes = path.resolve(
  path.dirname(process.execPath),
  "../include/node",
);
await access(path.join(includes, "node_api.h"));
await compile([
  "-I" + includes,
  "-bundle",
  "-undefined",
  "dynamic_lookup",
  path.join(dir, "Bridge.mm"),
  "-o",
  path.join(out, "bridge.node"),
]);
const standalone = path.join(out, "tidal");
if (["suite", "paced", "native", "parity"].includes(mode))
  await compile([path.join(dir, "Standalone.mm"), "-o", standalone]);
const hashes = {};
await mkdir(path.join(out, "source"));
for (const f of [
  ...(await readdir(dir)).map((n) => path.join(dir, n)),
  "apps/web/dist/index.html",
  "apps/desktop/main.cjs",
  "target/debug/wa-server",
  "target/debug/wa",
]) {
  const bytes = await readFile(f);
  if (path.dirname(f) === dir)
    await writeFile(path.join(out, "source", path.basename(f)), bytes);
  hashes[path.relative(root, path.resolve(f))] = createHash("sha256")
    .update(bytes)
    .digest("hex");
}
const meta = {
  mode,
  at: new Date().toISOString(),
  macOS: (await exec("sw_vers", ["-productVersion"])).stdout.trim(),
  chip: (
    await exec("sysctl", ["-n", "machdep.cpu.brand_string"])
  ).stdout.trim(),
  memoryBytes: Number(
    (await exec("sysctl", ["-n", "hw.memsize"])).stdout.trim(),
  ),
  compiler: (await exec("xcrun", ["clang++", "--version"])).stdout.split(
    "\n",
  )[0],
  hashes,
};
const write = (file, data) =>
  writeFile(path.join(out, file), JSON.stringify(data, null, 2));
await write("meta.json", meta);
const profile = path.join(out, "profile"),
  file = path.join(out, "Tidal.wa");
let app,
  page,
  web,
  canvas,
  ids = [];
const call = (key, arg) =>
  app.evaluate((_, [key, arg]) => globalThis.metalTest[key](arg), [key, arg]);
const cli = async (...args) =>
  JSON.parse(
    (
      await exec(path.join(root, "target/debug/wa"), [
        "--local-owner",
        path.join(profile, "server"),
        "--personal-secret-file",
        path.join(profile, "personal-owner.key"),
        "--project-file",
        file,
        ...args,
      ])
    ).stdout,
  ).result;
async function setup() {
  web = await preview({
    root: path.join(root, "apps/web"),
    configFile: path.join(root, "apps/web/vite.config.ts"),
    preview: { host: "127.0.0.1", port: 0 },
  });
  app = await electron.launch({
    args: [path.join(dir, "main.cjs")],
    env: {
      ...process.env,
      WA_DESKTOP_DEV_URL: web.resolvedUrls.local[0],
      WA_DESKTOP_DEV_PROFILE: profile,
      WA_DESKTOP_TEST_MODE: "1",
      WA_METAL_OUT: out,
    },
  });
  app.process().stderr.on("data", (buf) => {
    const s = buf.toString();
    if (/error|warning|metal/i.test(s)) console.warn(s.slice(0, 460));
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(14000);
  page.on("pageerror", (e) => console.warn(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.warn(m.text().slice(0, 360));
  });
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await call("size");
  await expect
    .poll(async () => (await call("status")).ready, { timeout: 8500 })
    .toBeTruthy();
  meta.device = await call("status");
  assert(meta.device.ready.sandbox);
  assert.equal(meta.device.gpu.webgpu, "enabled");
  assert.equal(meta.device.gpu.gpu_compositing, "enabled");
  console.log(
    "Electron",
    meta.device.electron,
    meta.device.ready,
    meta.device.display,
    meta.device.scale,
  );
  await write("meta.json", meta);
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  await page.locator('summary[aria-label="프로젝트 추가"]').first().click();
  await page.getByRole("button", { name: "새 프로젝트 파일…" }).click();
  await expect(page.locator(".canvas-surface")).toBeVisible();
  canvas = await page.evaluate(async () => {
    const run = window.workanythingPersonal.call;
    const project = (await run("listProjectFiles"))[0];
    return (
      await run("readPersonalWorkspace", { projectSession: project.session })
    ).canvases[0].id;
  });
  await layout(1);
}
async function layout(count) {
  const doc = await cli("canvas", "show", canvas);
  const operations = ids.map((id) => ({ type: "delete", id }));
  ids = Array.from({ length: count }, () => randomUUID());
  const b = await page.locator(".canvas-surface").boundingBox();
  const { a, e, f } = await page.locator(".canvas-world").evaluate((el) => {
    const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { a, e, f };
  });
  const columns = count === 1 ? 1 : 2,
    w = 960 / columns,
    h = 540 / columns;
  for (const [i, id] of ids.entries()) {
    operations.push({
      type: "create",
      object: {
        id,
        kind: "native-window",
        title: "Tidal · " + (i + 1),
        x:
          (b.width / 2 -
            480 -
            (columns - 1) * 6 +
            (w + 12) * (i % columns) -
            e) /
          a,
        y:
          (b.height / 2 -
            270 -
            (columns - 1) * 6 +
            (h + 12) * Math.floor(i / columns) -
            f) /
          a,
        width: w / a,
        height: h / a,
        data: {},
        contentVersion: 1,
      },
    });
  }
  const json = path.join(out, randomUUID() + ".json");
  await writeFile(
    json,
    JSON.stringify({
      protocolVersion: 1,
      schemaVersion: 1,
      expectedRevision: doc.revision,
      idempotencyKey: randomUUID(),
      operations,
    }),
  );
  await cli("apply", "--canvas", canvas, "--input", json);
  for (const id of ids)
    await expect(page.locator('[data-object-id="' + id + '"]')).toBeVisible({
      timeout: 12000,
    });
  await page.mouse.move(80, 100);
  await sleep(500);
}
async function trial(
  tag,
  seconds,
  {
    width = 1920,
    count = 1,
    interact = false,
    hz = 0,
    action,
    soak = false,
    freeze = false,
  } = {},
) {
  if (count !== ids.length) await layout(count);
  const opts = {
    tag,
    width,
    height: (width * 9) / 16,
    count,
    ids,
    interact,
    hz,
    soak,
    freeze,
  };
  console.log("start", tag, new Date().toISOString());
  await call("start", opts);
  const view = page.locator("canvas[data-metal-view]");
  await expect(view).toHaveCount(count);
  await sleep(1450);
  const sample = await call("sample");
  console.log("warm", sample.sent, sample.pending, sample.errors);
  assert(sample.sent > 10 && !sample.errors.length, JSON.stringify(sample));
  const boxes = await view.evaluateAll((nodes) =>
    nodes.map((n) => {
      const b = n.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height];
    }),
  );
  console.log("boxes", boxes);
  await write(tag + ".setup.json", { ...opts, boxes });
  for (const [x, y, w, h] of boxes) {
    assert(
      w >= 470 && h >= 260 && x >= 0 && y >= 0,
      "Invalid screen rectangle",
    );
  }
  if (freeze) {
    const [x, y, w, h] = boxes[0];
    const comparison = await call("compare", {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(w),
      height: Math.round(h),
    });
    console.log("comparison", comparison);
    await write("comparison.json", comparison);
    assert(
      comparison.meanAbs < 10 && comparison.over25 < 0.08,
      "Visual mismatch",
    );
  }
  if (soak) {
    const gpuPid = await app.evaluate(
      ({ app }) => app.getAppMetrics().find((p) => p.type === "GPU")?.pid,
    );
    if (gpuPid) await write("gpu.pid.json", { gpuPid });
  }
  await page.screenshot({ path: path.join(out, tag + ".png"), scale: "css" });
  await sleep(700);
  const before = await call("sample");
  if (action) await action(view);
  else await sleep(seconds * 1000);
  const after = await call("sample");
  await write(tag + ".interval.json", { before, after });
  const stats = await call("stop");
  const r = JSON.parse(await readFile(path.join(out, tag + ".json")));
  if (interact) {
    assert.equal(r.events.length, 60);
    assert(r.events.every((e) => e.done && e.fromEvent >= 0));
  }
  console.log(
    "done",
    tag,
    stats.issued,
    stats.released,
    stats.dropped,
    r.elapsed,
    r.frames,
    r.renders.length,
    r.slices.length,
  );
  assert.equal(stats.issued, stats.released);
  assert.equal(stats.pending, 0);
  assert(!stats.errors.length);
  assert.equal(stats.issued + stats.dropped, stats.ticks * count);
  if (!soak)
    assert(
      r.renders.length > 0 &&
        r.renders.every((row) => row.every(Number.isFinite)),
    );
  if (soak) assert(r.elapsed >= 1800000);
}
async function exerciseInputs(view) {
  const b = await view.boundingBox();
  const rect = {
    x: Math.round(b.x + b.width * 0.075),
    y: Math.round(b.y + b.height * 0.115),
    width: 5,
    height: 5,
  };
  const results = [];
  for (let i = 1; i <= 60; i++) {
    const t = performance.now();
    if (i % 2)
      await page.mouse.click(b.x + b.width * 0.52, b.y + b.height * 0.53);
    else await page.keyboard.press("ArrowRight");
    const sent = performance.now();
    let pixel,
      tries = 0;
    // Read back the compositor only during the visual check, separately
    // from the samples used for the GPU completion distribution.
    if (i > 40) {
      do {
        pixel = await call("pixel", rect);
        tries++;
        if (
          pixel.length === 4 &&
          (i % 2
            ? pixel[0] > 180 && pixel[1] < 70 && pixel[2] > 180
            : pixel[0] < 70 && pixel[1] > 180 && pixel[2] < 70)
        )
          break;
      } while (performance.now() - t < 600);
      if (performance.now() - t >= 600)
        throw Error(
          "missing visual acknowledgement " + JSON.stringify([i, pixel]),
        );
    }
    results.push({
      id: i,
      dispatch: sent - t,
      visualUpperMs: pixel ? performance.now() - t : null,
      tries,
      pixel,
    });
    await sleep(93 + ((i * 7) % 15));
  }
  await write("witness.json", results);
}
async function motion(view, duration = 10000) {
  const at = performance.now(),
    samples = [];
  await page.mouse.move(713, 440);
  const cdp = await page.context().newCDPSession(page);
  while (performance.now() - at < duration) {
    for (const mod of [0, 2])
      for (const sign of [1, -1]) {
        for (let i = 0; i < 14; i++) {
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: 713,
            y: 440,
            modifiers: mod,
            deltaX: mod ? 0 : sign * 5,
            deltaY: mod ? sign * 2.4 : sign * 2,
          });
          if (i % 5 === 0)
            samples.push([performance.now() - at, await view.boundingBox()]);
        }
      }
  }
  await cdp.detach();
  await write("motion-path.json", samples);
  for (const prop of ["x", "y", "width"]) {
    const a = samples.map((s) => s[1][prop]);
    assert(Math.max(...a) - Math.min(...a) > 15, prop + " did not change");
  }
}
// A separate illustrative recording. Never use the screen recorder for FPS.
async function recordVideo() {
  const cdp = await page.context().newCDPSession(page);
  const frames = path.join(out, "frames");
  await mkdir(frames);
  async function segment(name, run) {
    const list = [];
    const listener = ({ sessionId, data, metadata }) => {
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      const filename =
        name + "-" + String(list.length).padStart(4, "0") + ".jpg";
      list.push({
        filename,
        at: metadata.timestamp,
        pending: writeFile(
          path.join(frames, filename),
          Buffer.from(data, "base64"),
        ),
      });
    };
    cdp.on("Page.screencastFrame", listener);
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 94,
      maxWidth: 1376,
      maxHeight: 856,
      everyNthFrame: 1,
    });
    try {
      await run();
    } finally {
      await cdp.send("Page.stopScreencast");
      cdp.off("Page.screencastFrame", listener);
    }
    await Promise.all(list.map((f) => f.pending));
    assert(list.length >= 30);
    const lines = list.map((f, i) => {
      const secs =
        i + 1 === list.length ? 1 / 30 : Math.max(0.001, list[i + 1].at - f.at);
      return (
        "file '" +
        f.filename +
        "'\noption framerate 120\nduration " +
        secs.toFixed(6)
      );
    });
    await writeFile(path.join(frames, name + ".list"), lines.join("\n") + "\n");
    console.log(name, list.length, "frames");
  }
  await trial("reel", 0, {
    action: () =>
      segment("scene", async () => {
        await sleep(2500);
        for (const [dx, dy, modifiers] of [
          [0, -0.96, 2],
          [2.3, 0, 0],
          [-2.3, 0, 0],
          [0, 0.96, 2],
        ]) {
          for (let i = 0; i < 32; i++) {
            const k = 1 - Math.cos(((i + 0.5) / 32) * 2 * Math.PI);
            await cdp.send("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              x: 712,
              y: 450,
              deltaX: k * dx,
              deltaY: k * dy,
              modifiers,
            });
            await sleep(10);
          }
        }
        await sleep(1000);
      }),
  });
  await trial("quartet", 0, {
    count: 4,
    action: () => segment("four", () => sleep(5100)),
  });
  await cdp.detach();
  const parts = await Promise.all(
    ["scene", "four"].map((n) =>
      readFile(path.join(frames, n + ".list"), "utf8"),
    ),
  );
  const manifest = path.join(frames, "reel.list");
  await writeFile(manifest, parts.join(""));
  await exec(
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
      "fps=30,format=yuv420p",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "16",
      "-movflags",
      "+faststart",
      path.join(out, "metal-canvas.mp4"),
    ],
    { timeout: 90000 },
  );
}
async function native(tag, width, seconds, copy = false) {
  const file = path.join(out, seconds ? tag + ".json" : "original.bgra");
  const { stdout } = await exec(
    standalone,
    [
      shader,
      String(width),
      String(seconds),
      String(Number(copy)),
      tag === "native-input" ? "1" : "0",
      file,
    ],
    {
      timeout: Math.max(25, seconds + 12) * 1000,
      env: { ...process.env, TIDAL_PACED: mode === "paced" ? "1" : undefined },
    },
  );
  if (!seconds) return;
  console.log(tag, stdout.trim());
  const d = JSON.parse(await readFile(file));
  assert.equal(d.width, width);
  assert.equal(d.height, (width * 9) / 16);
  assert.equal(d.submitted, d.renders.length);
  assert.equal(d.copyPass, copy);
  if (tag === "native-input") assert.equal(d.events.length, 60);
  assert.equal(d.paced, mode === "paced");
  if (!d.paced) assert(d.presentation.some((row) => row[2] > 0));
  assert(d.renders.every((row) => row.every(Number.isFinite)));
}
async function nativeSeries(n) {
  for (const w of n % 2 ? [1920, 2560, 3840] : [3840, 2560, 1920])
    await native("native-" + w + "-" + n, w, 18.4);
}
async function shutdown() {
  if (app) {
    await app.close();
    app = undefined;
    page = undefined;
  }
  if (web) {
    await web.close();
    web = undefined;
  }
}
async function trace(tag, view) {
  const file = path.join(out, tag + ".trace.json");
  await app.evaluate(({ contentTracing }) =>
    contentTracing.startRecording({
      included_categories: ["benchmark", "blink.user_timing"],
      recording_mode: "record-until-full",
      trace_buffer_size_in_kb: 65536,
    }),
  );
  try {
    await page.evaluate(() => performance.mark("tidal-start"));
    if (view) await motion(view, 5000);
    else await sleep(5000);
    await page.evaluate(() => performance.mark("tidal-end"));
    const usage = await app.evaluate(({ contentTracing }) =>
      contentTracing.getTraceBufferUsage(),
    );
    console.log("trace buffer", usage);
    await write(tag + ".trace-buffer.json", usage);
  } finally {
    await app.evaluate(
      ({ contentTracing }, file) => contentTracing.stopRecording(file),
      file,
    );
  }
}
async function benchmark() {
  await nativeSeries(1);
  await native("native-input", 1920, 10);
  await native("native-copy-1920", 1920, 18.4, true);
  await native("native-copy-3840", 3840, 18.4, true);
  await setup();
  for (let i = 1; i <= 3; i++) {
    const widths =
      i === 1
        ? [3840, 2560, 1920]
        : i === 2
          ? [1920, 3840, 2560]
          : [2560, 1920, 3840];
    for (const width of widths)
      await trial("electron-" + width + "-" + i, 16.4, { width });
    // Keep all static trials at the same camera and object size.
  }
  await trial("input", 0, { interact: true, action: exerciseInputs });
  for (let i = 1; i <= 3; i++) await trial("four-" + i, 16.4, { count: 4 });
  await trial("motion", 0, { action: motion });
  await shutdown();
  await nativeSeries(2);
  await nativeSeries(3);
}
try {
  if (mode === "native") await nativeSeries(1);
  else if (mode === "suite" || mode === "paced") await benchmark();
  else {
    if (mode === "parity") await native("reference", 1920, 0);
    await setup();
    if (mode === "smoke") await trial("smoke", 3);
    else if (mode === "soak") await trial("soak", 1802, { soak: true });
    else if (mode === "parity") await trial("still", 1, { freeze: true });
    else if (mode === "trace") {
      for (const [width, count] of [
        [1920, 1],
        [3840, 1],
        [1920, 4],
      ]) {
        const tag = "compositor-" + width + "-" + count;
        await trial(tag, 0, { width, count, action: () => trace(tag) });
      }
      await trial("compositor-motion", 0, {
        action: (view) => trace("compositor-motion", view),
      });
    } else if (mode === "video") await recordVideo();
    else {
      await trial("input", 0, { interact: true, action: exerciseInputs });
      if (mode !== "input") {
        await trial("motion", 0, { action: motion });
        await trial("hires", 4, { width: 3840 });
        await trial("four", 4, { count: 4 });
      }
    }
  }
  meta.passed = true;
} catch (e) {
  meta.failure = String(e).slice(0, 1400);
  console.error(e);
  await page
    ?.screenshot({
      path: path.join(out, "failed.png"),
      scale: "css",
      timeout: 3000,
    })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await write("meta.json", meta);
  if (app) await app.close().catch(() => {});
  if (web) await web.close();
}
