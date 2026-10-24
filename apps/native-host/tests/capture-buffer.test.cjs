const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
function fixture() {
  const video = {
      videoWidth: 720,
      videoHeight: 480,
      readyState: 2,
      play: async () => {},
    },
    track = { readyState: "live" },
    metrics = { canvases: 0, contexts: 0, widths: 0, heights: 0, draws: 0 },
    window = {};
  runInNewContext(readFileSync(require.resolve("../capture.js"), "utf8"), {
    window,
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => ({ getVideoTracks: () => [track] }),
      },
    },
    document: {
      createElement: (kind) => {
        if (kind === "video") return video;
        assert.equal(kind, "canvas");
        metrics.canvases++;
        let width = 0,
          height = 0;
        return {
          get width() {
            return width;
          },
          set width(value) {
            width = value;
            metrics.widths++;
          },
          get height() {
            return height;
          },
          set height(value) {
            height = value;
            metrics.heights++;
          },
          getContext: (type, options) => {
            assert.equal(type, "2d");
            assert.equal(options.alpha, false);
            metrics.contexts++;
            return { drawImage: () => metrics.draws++ };
          },
          toDataURL: (mime) => `data:${mime};base64,ZmFrZQ==`,
        };
      },
    },
    Date,
    setTimeout,
    Error,
  });
  return { window, video, track, metrics };
}
test("a receiver reuses one capture canvas and context across JPEG and PNG requests", async () => {
  const f = fixture();
  await f.window.startCapture();
  f.window.captureFrame("image/jpeg");
  f.window.captureFrame("image/jpeg");
  f.window.captureFrame("image/png");
  assert.deepEqual(f.metrics, {
    canvases: 1,
    contexts: 1,
    widths: 1,
    heights: 1,
    draws: 3,
  });
});
test("only changed physical dimensions resize the buffer and oversized frames allocate nothing", async () => {
  const f = fixture();
  await f.window.startCapture();
  f.video.videoWidth = 1921;
  assert.throws(() => f.window.captureFrame("image/jpeg"), /1920/);
  assert.equal(f.metrics.canvases, 0);
  f.video.videoWidth = 720;
  f.window.captureFrame("image/jpeg");
  f.video.videoWidth = 1280;
  f.video.videoHeight = 720;
  const frame = f.window.captureFrame("image/png");
  assert.equal(frame.width, 1280);
  assert.equal(frame.height, 720);
  f.window.captureFrame("image/jpeg");
  assert.deepEqual(f.metrics, {
    canvases: 1,
    contexts: 1,
    widths: 2,
    heights: 2,
    draws: 3,
  });
  f.video.videoHeight = 1441;
  assert.throws(() => f.window.captureFrame("image/jpeg"), /1440/);
  assert.equal(f.metrics.heights, 2);
});
test("an ended stream is rejected before drawing into the existing buffer", async () => {
  const f = fixture();
  await f.window.startCapture();
  f.window.captureFrame("image/jpeg");
  f.track.readyState = "ended";
  assert.throws(() => f.window.captureFrame("image/jpeg"), /종료/);
  assert.equal(f.metrics.draws, 1);
});
