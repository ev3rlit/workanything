const path = require("node:path");
const measurements = require("node:diagnostics_channel").channel(
  "workanything.solstice.frame",
);

function supportedView(id, width, view) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
    ![768, 1280, 1920, 2560, 3840].includes(width) ||
    !Array.isArray(view) ||
    view.length !== 13 ||
    !view.every(Number.isFinite)
  )
    return false;
  const [x, y, z, dx, dy, dz, fov, time, night, lastX, lastY, lastZ, mode] =
    view;
  return (
    Math.hypot(x, y, z) <= 200 &&
    y >= 0.6 &&
    Math.hypot(dx, dz) > 0.04 &&
    Math.abs(Math.hypot(dx, dy, dz) - 1) < 0.01 &&
    fov >= 24 &&
    fov <= 82 &&
    time >= 0 &&
    time <= 86400 &&
    night >= 0 &&
    night <= 1 &&
    Math.hypot(lastX, lastY, lastZ) <= 200 &&
    lastY >= 0.6 &&
    [-1, 0, 1].includes(mode)
  );
}

// 3 read leases across the entire window, one producer. The surface may be
// reused only after Electron releases the importer AND the renderer's frame.
function createSolsticeHost({
  window,
  origin,
  sharedTexture,
  load,
  idleMs = 5000,
}) {
  const leased = new Set();
  const sizes = [0, 0, 0];
  let native,
    idle,
    busy = false;
  function owns(event) {
    const win = window();
    if (
      !win ||
      win.isDestroyed() ||
      !win.isVisible() ||
      win.isMinimized() ||
      !event.senderFrame ||
      event.sender !== win.webContents ||
      event.senderFrame !== event.sender.mainFrame
    )
      return false;
    try {
      return new URL(event.senderFrame.url).origin === origin();
    } catch {
      return false;
    }
  }
  function collect() {
    if (busy || leased.size || !native) return;
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!busy && !leased.size) {
        native?.close();
        if (measurements.hasSubscribers)
          measurements.publish({ event: "idle", at: performance.now() });
        native = undefined;
        sizes.fill(0);
      }
    }, idleMs);
    idle.unref();
  }
  async function draw(event, id, width, view) {
    if (!owns(event) || !supportedView(id, width, view)) return null;
    if (busy || leased.size === 3) return null;
    clearTimeout(idle);
    busy = true;
    const available = [0, 1, 2].filter((i) => !leased.has(i));
    const slot =
      available.find((i) => sizes[i] === width) ??
      available.find((i) => sizes[i] === 0) ??
      available[0];
    leased.add(slot);
    let released = false,
      texture;
    function release() {
      if (released) return;
      released = true;
      leased.delete(slot);
      collect();
    }
    try {
      native ??= load();
      const start = measurements.hasSubscribers ? performance.now() : 0;
      const { handle, gpuMs, eye, allocatedBytes } = await native.draw(
        slot,
        width,
        ...view,
      );
      sizes[slot] = width;
      if (!owns(event)) return null;
      texture = sharedTexture.importSharedTexture({
        textureInfo: {
          handle: { ioSurface: handle },
          pixelFormat: "bgra",
          codedSize: { width, height: (width * 9) / 16 },
          colorSpace: {
            primaries: "bt709",
            transfer: "srgb",
            matrix: "rgb",
            range: "full",
          },
          timestamp: Math.round(view[7] * 1000000),
        },
        allReferencesReleased: release,
      });
      await sharedTexture.sendSharedTexture(
        { frame: event.senderFrame, importedSharedTexture: texture },
        id,
      );
      if (start && measurements.hasSubscribers) {
        const at = performance.now();
        measurements.publish({
          event: "frame",
          at,
          id,
          width,
          gpuMs,
          elapsed: at - start,
          allocatedBytes,
          eye,
          view,
        });
      }
      return { gpuMs, eye };
    } catch (e) {
      console.error("Solstice rendering failed", e);
      throw Error(
        "천문항을 렌더링할 수 없습니다. Mac의 Metal과 앱 버전을 확인하세요.",
      );
    } finally {
      try {
        if (texture) texture.release();
        else release();
      } finally {
        busy = false;
        collect();
      }
    }
  }
  return { draw };
}

function installSolstice(electron, window, origin) {
  const { app, session, ipcMain, sharedTexture } = electron;
  const file = app.isPackaged
    ? path.join(process.resourcesPath, "bin", "solstice.node")
    : path.resolve(
        __dirname,
        "../../.cache/solstice",
        process.arch,
        "solstice.node",
      );
  const host = createSolsticeHost({
    window,
    origin,
    sharedTexture,
    load: () => require(file),
  });
  ipcMain.handle("desktop:solstice", host.draw);
  session.fromPartition("persist:workanything").registerPreloadScript({
    type: "frame",
    filePath: path.join(__dirname, "solstice-preload.cjs"),
  });
}
module.exports = { installSolstice, createSolsticeHost, supportedView };
