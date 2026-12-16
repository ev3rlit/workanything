// Test entry only, never imported by the distributable desktop. Use the actual
// WorkAnything shell and its sandboxed main window with an extra isolated preload.
const {
  app,
  nativeImage,
  ipcMain,
  session,
  sharedTexture,
  screen,
  powerSaveBlocker,
  powerMonitor,
} = require("electron");
const path = require("node:path");
const { performance: clock } = require("node:perf_hooks");
const fs = require("node:fs");
const out = process.env.WA_METAL_OUT;
if (
  !out ||
  process.env.WA_DESKTOP_TEST_MODE !== "1" ||
  process.platform !== "darwin" ||
  process.env.WA_DESKTOP_DEV_PROFILE !== path.join(out, "profile")
)
  throw Error("isolated benchmark only");
require("../../../apps/desktop/main.cjs");
const native = require(path.join(out, "bridge.node"));
let state,
  win,
  blocker,
  ready = false;
function trouble(e) {
  const msg = String(e?.stack ?? e).slice(0, 1200);
  console.error("[metal]", msg);
  fs.appendFileSync(path.join(out, "errors.log"), msg + "\n");
  if (state) state.errors.push(msg);
}
function fromView(ev) {
  return (
    win &&
    ev.sender === win.webContents &&
    ev.senderFrame === win.webContents.mainFrame
  );
}
app.on("browser-window-created", (_, window) => {
  if (
    win ||
    window.webContents.session !== session.fromPartition("persist:workanything")
  )
    return;
  win = window;
});
app.on("ready", () => {
  session.fromPartition("persist:workanything").registerPreloadScript({
    type: "frame",
    filePath: path.join(__dirname, "preload.cjs"),
  });
});
ipcMain.on("metal-ready", (ev, support) => {
  if (fromView(ev)) ready = support;
});
ipcMain.on("metal-fault", (ev, reason) => {
  if (fromView(ev)) trouble(reason);
});
ipcMain.on("metal-tick", (ev, at, time, orbit, lift, signal) => {
  const s = state;
  if (!s?.running || !fromView(ev)) return;
  s.ticks++;
  for (let view = 0; view < s.count; ++view) {
    const slot = s.free[view].pop();
    if (slot === undefined) {
      s.dropped++;
      continue;
    }
    const token = ++s.issued;
    s.pending.set(token, { slot, at, view, signal, token });
    s.high = Math.max(s.high, s.pending.size);
    native.draw(slot, token, time, orbit, lift, signal, view);
  }
});
function onFrame(token, gpu, completion, ok) {
  const s = state;
  const job = s.pending.get(token);
  if (!job) return trouble("unexpected GPU completion");
  const { slot, view } = job;
  function release() {
    if (!s.pending.delete(token)) return trouble("duplicate release");
    s.free[view].push(slot);
    s.released++;
  }
  if (!ok || !s.running) {
    release();
    if (!ok) trouble("Metal command failed");
    return;
  }
  let texture;
  try {
    const transferStart = clock.now();
    texture = sharedTexture.importSharedTexture({
      textureInfo: {
        handle: { ioSurface: s.handles[slot] },
        pixelFormat: "bgra",
        codedSize: { width: s.width, height: s.height },
        colorSpace: {
          primaries: "bt709",
          transfer: "srgb",
          matrix: "rgb",
          range: "full",
        },
        timestamp: Math.floor(job.at * 1000),
      },
      allReferencesReleased: release,
    });
    sharedTexture
      .sendSharedTexture(
        { frame: win.webContents.mainFrame, importedSharedTexture: texture },
        { ...job, gpu, completion },
      )
      .then(() => {
        s.sent++;
        s.sumTransfer += clock.now() - transferStart;
      })
      .catch(trouble)
      .finally(() => texture.release());
  } catch (e) {
    if (texture) texture.release();
    else release();
    trouble(e);
  }
}
function sample() {
  const s = state,
    usage = {};
  for (const p of app.getAppMetrics()) {
    const bucket = (usage[p.type] ??= { rssKiB: 0, cpu: 0 });
    bucket.rssKiB += p.memory.workingSetSize;
    bucket.cpu += p.cpu.percentCPUUsage;
  }
  return {
    time: clock.now() - s.start,
    bytes: native.bytes(),
    issued: s.issued,
    sent: s.sent,
    released: s.released,
    pending: s.pending.size,
    high: s.high,
    dropped: s.dropped,
    usage,
    hidden: !win.isVisible(),
    focused: win.isFocused(),
    thermal: powerMonitor.getCurrentThermalState(),
    battery: powerMonitor.isOnBatteryPower(),
    errors: s.errors.slice(0, 2),
  };
}
ipcMain.on("metal-chunk", (ev, renders, slices) => {
  if (!fromView(ev) || !state?.soak) return;
  fs.appendFileSync(
    path.join(out, state.tag + ".chunks.jsonl"),
    JSON.stringify({ renders, slices }) + "\n",
  );
});
ipcMain.on("metal-results", (ev, data) => {
  if (!fromView(ev) || !state) return;
  state.results = data;
});
ipcMain.on("metal-progress", (ev, data) => {
  if (!fromView(ev) || !state) return;
  const line = { ...sample(), ...data };
  fs.appendFileSync(
    path.join(out, state.tag + ".progress.jsonl"),
    JSON.stringify(line) + "\n",
  );
});
globalThis.metalTest = {
  status() {
    return {
      ready,
      display: screen.getDisplayMatching(win.getBounds()).displayFrequency,
      scale: screen.getDisplayMatching(win.getBounds()).scaleFactor,
      gpu: app.getGPUFeatureStatus(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
    };
  },
  async compare(rect) {
    const img = await win.webContents.capturePage(rect);
    if (img.isEmpty()) throw Error("No composited frame");
    const ref = nativeImage.createFromBitmap(
      fs.readFileSync(path.join(out, "original.bgra")),
      { width: 1920, height: 1080, scaleFactor: 1 },
    );
    fs.writeFileSync(path.join(out, "native.png"), ref.toPNG());
    fs.writeFileSync(path.join(out, "electron.png"), img.toPNG());
    // Filter to a common grid, accounting for fractional CSS-pixel edges.
    const grid = { width: 320, height: 180, quality: "best" };
    const a = ref.resize(grid).toBitmap(),
      b = nativeImage.createFromBuffer(img.toPNG()).resize(grid).toBitmap();
    if (a.length !== b.length)
      throw Error("Scale mismatch " + a.length + " " + b.length);
    let count = 0,
      total = 0,
      large = 0;
    for (let i = 0; i < a.length; i += 4) {
      for (let j = i; j < i + 3; j++) {
        const delta = Math.abs(a[j] - b[j]);
        total += delta;
        count++;
        if (delta > 25) large++;
      }
    }
    return {
      comparedChannels: count,
      meanAbs: total / count,
      over25: large / count,
      logicalSize: img.getSize(),
    };
  },
  async pixel(rect) {
    const img = await win.webContents.capturePage(rect);
    if (img.isEmpty()) return [];
    return Array.from(img.toBitmap().subarray(0, 4));
  },
  size() {
    const p = screen.getPrimaryDisplay().workArea;
    win.setContentSize(
      Math.min(1376, p.width - 30),
      Math.min(856, p.height - 60),
    );
    win.setPosition(p.x + 20, p.y + 36);
    win.show();
    win.focus();
  },
  start(opts) {
    if (state || !ready) throw Error("preload not ready or run active");
    const { width, height, count } = opts;
    const handles = native.setup(
      path.join(__dirname, "Scene.metal"),
      width,
      height,
      3 * count,
      onFrame,
    );
    state = {
      ...opts,
      handles,
      issued: 0,
      sent: 0,
      ticks: 0,
      released: 0,
      high: 0,
      dropped: 0,
      sumTransfer: 0,
      pending: new Map(),
      errors: [],
      running: true,
      start: clock.now(),
      free: Array.from({ length: count }, (_, i) => [
        i * 3,
        i * 3 + 1,
        i * 3 + 2,
      ]),
    };
    blocker = powerSaveBlocker.start("prevent-app-suspension");
    win.webContents.send("metal-start", opts);
    return sample();
  },
  sample,
  async stop() {
    const s = state;
    s.running = false;
    win.webContents.send("metal-end");
    const limit = clock.now() + 8000;
    while ((!s.results || s.pending.size) && clock.now() < limit)
      await new Promise((resolve) => setTimeout(resolve, 12));
    powerSaveBlocker.stop(blocker);
    const stats = {
      ...sample(),
      ticks: s.ticks,
      transferMeanMs: s.sumTransfer / (s.sent || 1),
    };
    if (s.pending.size || !s.results || s.errors.length || !s.sent)
      throw Error(JSON.stringify(stats));
    native.close();
    fs.writeFileSync(
      path.join(out, s.tag + ".json"),
      JSON.stringify({ stats, ...s.results }),
    );
    state = undefined;
    return stats;
  },
};
