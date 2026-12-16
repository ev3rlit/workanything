const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");
const { supportedView, createSolsticeHost } = require("../solstice.cjs");
const id = randomUUID();
const view = [0, 2, 12, 0, 0, -1, 50, 1.2, 0, 0, 2, 12, 0];

function fixture() {
  const ipc = { mainFrame: { url: "http://127.0.0.1:4780/" } };
  const event = { sender: ipc, senderFrame: ipc.mainFrame };
  const window = {
    webContents: ipc,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
  };
  const calls = [],
    imports = [],
    sent = [];
  const native = {
    closed: 0,
    async draw(slot, width, ...values) {
      calls.push({ slot, width });
      return {
        handle: Buffer.from([slot]),
        gpuMs: 3.5,
        eye: values.slice(0, 3),
      };
    },
    close() {
      this.closed++;
    },
  };
  const sharedTexture = {
    importSharedTexture(data) {
      imports.push(data);
      return {
        release() {
          data.released = true;
        },
      };
    },
    async sendSharedTexture(recipient, key) {
      sent.push({ recipient, key });
    },
  };
  const host = createSolsticeHost({
    window: () => window,
    origin: () => "http://127.0.0.1:4780",
    load: () => native,
    sharedTexture,
    idleMs: 15,
  });
  return {
    host,
    sharedTexture,
    window,
    native,
    calls,
    event,
    sent,
    imports,
    draw: (width = 1280) => host.draw(event, id, width, view),
  };
}
test("only the finite island camera wire format can select a render target", () => {
  for (const width of [768, 1280, 1920, 2560, 3840])
    assert(supportedView(id, width, view));
  for (const invalid of ["", "f".repeat(36), "'".repeat(36), {}, undefined])
    assert(!supportedView(invalid, 1280, view));
  for (const bad of [null, [], [...view, 0], { ...view }, Array(13)])
    assert(!supportedView(id, 1280, bad));
  assert(!supportedView(id, 4096, view));
  for (const [i, v] of [
    [0, 201],
    [1, 0],
    [3, 1],
    [5, 0],
    [6, 123],
    [7, -1],
    [7, 86401],
    [8, 1.1],
    [9, -300],
    [10, 0],
    [12, 1.5],
    [12, -2],
  ])
    assert(!supportedView(id, 1280, view.with(i, v)));
  for (let i = 0; i < view.length; i++)
    for (const value of [NaN, Infinity, "2", {}])
      assert(!supportedView(id, 1280, view.with(i, value)));
});
test("reject background, hidden, cross-origin and child-frame requests before native loading", async () => {
  const { window, event, host, calls, draw } = fixture();
  for (const sender of [
    { ...event, senderFrame: { ...event.senderFrame } },
    { ...event, sender: {} },
    { ...event, senderFrame: null },
  ])
    assert.equal(await host.draw(sender, id, 1280, view), null);
  for (const url of [
    "https://elsewhere.invalid",
    "no-url",
    "http://127.0.0.1:4789",
  ]) {
    event.senderFrame.url = url;
    assert.equal(await draw(), null);
  }
  event.senderFrame.url = "http://127.0.0.1:4780";
  window.isVisible = () => false;
  assert.equal(await draw(), null);
  window.isVisible = () => true;
  window.isMinimized = () => true;
  assert.equal(await draw(), null);
  assert.deepEqual(calls, []);
});
test("a navigation while Metal is busy cancels submission and frees the producer", async () => {
  const { draw, native, event, imports } = fixture();
  const before = native.draw;
  let resolve;
  native.draw = () => new Promise((done) => (resolve = done));
  const frame = draw();
  assert.equal(await draw(), null);
  event.senderFrame.url = "https://elsewhere.invalid";
  resolve({ gpuMs: 1, handle: Buffer.alloc(8) });
  assert.equal(await frame, null);
  assert.equal(imports.length, 0);
  native.draw = before;
  event.senderFrame.url = "http://127.0.0.1:4780";
  assert((await draw()).gpuMs > 0);
  imports[0].allReferencesReleased();
});
test("do not reuse or free a surface until all Electron readers have released it", async () => {
  const { draw, native, calls, imports, sent, event } = fixture();
  for (const width of [1920, 1280, 768])
    assert.deepEqual(await draw(width), { gpuMs: 3.5, eye: [0, 2, 12] });
  assert.equal(await draw(), null);
  assert.deepEqual(
    calls.map((c) => c.slot),
    [0, 1, 2],
  );
  assert(imports.every((x) => x.released));
  assert.equal(sent[0].recipient.frame, event.senderFrame);
  assert.equal(sent[0].key, id);
  assert.deepEqual(imports[0].textureInfo.codedSize, {
    width: 1920,
    height: 1080,
  });
  imports[1].allReferencesReleased();
  assert(await draw(1280));
  imports[1].allReferencesReleased();
  assert.equal(await draw(), null);
  assert.equal(calls[3].slot, 1);
  imports[0].allReferencesReleased();
  imports[2].allReferencesReleased();
  await wait(30);
  assert.equal(native.closed, 0);
  imports[3].allReferencesReleased();
  await wait(30);
  assert.equal(native.closed, 1);
  assert(await draw());
  imports[4].allReferencesReleased();
});
test("import and delivery failures recover without returning a native handle", async (t) => {
  t.mock.method(console, "error", () => {});
  const { draw, sharedTexture, calls, imports } = fixture();
  const original = { ...sharedTexture };
  sharedTexture.importSharedTexture = () => {
    throw Error("private path");
  };
  await assert.rejects(draw(), /천문항/);
  Object.assign(sharedTexture, original);
  sharedTexture.sendSharedTexture = async () => {
    throw Error("not live");
  };
  await assert.rejects(draw(), /천문항/);
  assert(imports[0].released);
  Object.assign(sharedTexture, original);
  const response = await draw();
  assert.equal("handle" in response, false);
  assert.deepEqual(
    calls.map((c) => c.slot),
    [0, 0, 1],
  );
  imports.forEach((i) => i.allReferencesReleased());
});
