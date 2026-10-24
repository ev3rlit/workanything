const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { withCaptureOpen } = require("../open-lifetime.cjs");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function receiver() {
  const window = new EventEmitter(),
    contents = new EventEmitter();
  let destroyed = false,
    closes = 0;
  window.isDestroyed = () => destroyed;
  contents.isDestroyed = () => destroyed;
  window.destroy = () => {
    closes++;
    destroyed = true;
    window.emit("closed");
  };
  return { window, contents, closes: () => closes };
}
for (const event of ["closed", "render-process-gone"])
  test(`receiver ${event} rejects a pending start and cleans only its own window`, async () => {
    const f = receiver();
    const opening = withCaptureOpen(async (owner) => {
      owner.attach(f.window, f.contents);
      setImmediate(() =>
        event === "closed" ? f.window.destroy() : f.contents.emit(event),
      );
      await new Promise(() => {});
    });
    await assert.rejects(opening, { code: "NATIVE_OPEN_CANCELLED" });
    assert.equal(f.closes(), 1);
    assert.equal(f.window.listenerCount("closed"), 0);
    assert.equal(f.contents.listenerCount("render-process-gone"), 0);
  });
test("the one open deadline includes source discovery and blocks a late receiver creation", async () => {
  let release,
    created = 0,
    rejectedLate = false;
  const discovery = new Promise((resolve) => (release = resolve));
  const opening = withCaptureOpen(
    async (owner) => {
      await discovery;
      try {
        owner.check();
      } catch (error) {
        rejectedLate = true;
        throw error;
      }
      created++;
    },
    { timeout: 20 },
  );
  await assert.rejects(opening, { code: "NATIVE_OPEN_TIMEOUT" });
  release();
  await pause(0);
  assert.equal(created, 0);
  assert(rejectedLate);
});
test("a startup timeout destroys its receiver and a late start cannot publish a capture", async () => {
  const f = receiver();
  let release,
    published = false;
  const start = new Promise((resolve) => (release = resolve));
  const opening = withCaptureOpen(
    async (owner) => {
      owner.attach(f.window, f.contents);
      await start;
      owner.check();
      published = true;
      return f;
    },
    { timeout: 20 },
  );
  await assert.rejects(opening, { code: "NATIVE_OPEN_TIMEOUT" });
  release();
  await pause(0);
  assert.equal(f.closes(), 1);
  assert.equal(published, false);
});
test("an already destroyed receiver fails closed and cannot leave a pending owner", async () => {
  const f = receiver();
  f.window.destroy();
  await assert.rejects(
    withCaptureOpen(async (owner) => owner.attach(f.window, f.contents)),
    { code: "NATIVE_OPEN_CANCELLED" },
  );
  assert.equal(f.closes(), 1);
});
test("success transfers the live receiver, clears listeners and leaves no open deadline", async () => {
  const f = receiver();
  const capture = await withCaptureOpen(
    async (owner) => {
      owner.attach(f.window, f.contents);
      return { window: f.window, width: 720, height: 480 };
    },
    { timeout: 20 },
  );
  assert.equal(capture.window, f.window);
  await pause(30);
  assert.equal(f.closes(), 0);
  assert.equal(f.window.listenerCount("closed"), 0);
  assert.equal(f.contents.listenerCount("render-process-gone"), 0);
});
