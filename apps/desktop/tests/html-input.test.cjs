const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { createHtmlInputGate, CONTRACT } = require("../html-input.cjs");
const nonce = "0".repeat(36),
  next = "1".repeat(36);
function fixture() {
  const mainFrame = {
    processId: 1,
    routingId: 1,
    url: "http://127.0.0.1:57391/",
  };
  const contents = {
    id: 7,
    mainFrame,
    focusedFrame: {
      processId: 2,
      routingId: 2,
      parent: { ...mainFrame },
      url: "about:srcdoc",
      name: `workanything-html-${nonce}`,
    },
  };
  const window = {
    webContents: contents,
    isDestroyed: () => false,
    isFocused: () => true,
  };
  const gate = createHtmlInputGate({
    window: () => window,
    origin: () => "http://127.0.0.1:57391",
  });
  const event = { sender: { id: 7 }, senderFrame: { ...mainFrame } };
  const details = { requestingUrl: "about:srcdoc", isMainFrame: false };
  return { gate, contents, window, event, details };
}
test("HTML input accepts equivalent native frame handles and only its focused pointer-lock frame", () => {
  const t = fixture();
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
  assert.deepEqual(t.gate.set(t.event, nonce, true), { contract: CONTRACT });
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), true);
  for (const permission of [
    "media",
    "clipboard-read",
    "fullscreen",
    "geolocation",
    "keyboardLock",
  ])
    assert.equal(t.gate.allows(t.contents, permission, t.details), false);
  t.contents.focusedFrame.name = "unapproved";
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
});
test("HTML input allows the renderer nested under the approved wrapper frame only", () => {
  const t = fixture();
  const wrapper = t.contents.focusedFrame;
  const renderer = {
    processId: 3,
    routingId: 3,
    parent: wrapper,
    url: "about:srcdoc",
    name: "workanything-html-renderer",
  };
  t.contents.focusedFrame = renderer;
  t.gate.set(t.event, nonce, true);
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), true);
  renderer.name = "other";
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
  renderer.name = "workanything-html-renderer";
  wrapper.name = `workanything-html-${next}`;
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
  wrapper.name = `workanything-html-${nonce}`;
  renderer.url = "https://elsewhere.invalid/";
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
  renderer.url = "about:srcdoc";
  // A deeper frame is not the renderer the wrapper owns.
  t.contents.focusedFrame = { ...renderer, parent: renderer };
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
});
test("HTML input rejects other senders, origins, frames and cleared or stale leases", () => {
  const t = fixture();
  assert.throws(() =>
    t.gate.set({ ...t.event, sender: { id: 8 } }, nonce, true),
  );
  assert.throws(() =>
    t.gate.set(
      { ...t.event, senderFrame: { ...t.event.senderFrame, routingId: 4 } },
      nonce,
      true,
    ),
  );
  assert.throws(() =>
    t.gate.set(
      {
        ...t.event,
        senderFrame: {
          ...t.event.senderFrame,
          url: "https://elsewhere.invalid/",
        },
      },
      nonce,
      true,
    ),
  );
  t.gate.set(t.event, next, true);
  t.gate.set(t.event, nonce, false);
  t.contents.focusedFrame.name = `workanything-html-${next}`;
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), true);
  assert.equal(
    t.gate.allows(t.contents, "pointerLock", {
      ...t.details,
      requestingUrl: "https://elsewhere.invalid/",
    }),
    false,
  );
  assert.equal(
    t.gate.allows(t.contents, "pointerLock", {
      ...t.details,
      isMainFrame: true,
    }),
    false,
  );
  t.gate.clear();
  assert.equal(t.gate.allows(t.contents, "pointerLock", t.details), false);
});
test("fullscreen is limited to the focused trusted main editor frame", () => {
  const t = fixture();
  const main = { isMainFrame: true, requestingUrl: "http://127.0.0.1:57391/" };
  assert.equal(t.gate.allows(t.contents, "fullscreen", main), true);
  assert.equal(t.gate.allows(t.contents, "fullscreen", t.details), false);
  assert.equal(
    t.gate.allows(t.contents, "fullscreen", {
      ...main,
      requestingUrl: "https://elsewhere.invalid/",
    }),
    false,
  );
  assert.equal(
    t.gate.allows({ ...t.contents, id: 8 }, "fullscreen", main),
    false,
  );
  t.window.isFocused = () => false;
  assert.equal(t.gate.allows(t.contents, "fullscreen", main), false);
});
function preload(invoke) {
  let bridge;
  vm.runInNewContext(
    readFileSync(require.resolve("../personal-preload.cjs"), "utf8"),
    {
      require: () => ({
        contextBridge: {
          exposeInMainWorld: (_name, value) => {
            bridge = value;
          },
        },
        ipcRenderer: { invoke },
      }),
    },
  );
  return bridge;
}
test("new preload detects a stale main process instead of exposing the raw missing-handler IPC error", async () => {
  const oldMain = preload(async () => {
    throw Error("No handler registered for 'desktop:html-input'");
  });
  await assert.rejects(oldMain.setHtmlInput(nonce, true), /이전 버전/);
  const oldContract = preload(async () => undefined);
  await assert.rejects(
    oldContract.setHtmlInput(nonce, true),
    /실행 버전이 다릅니다/,
  );
  const current = preload(async () => ({ contract: CONTRACT }));
  await current.setHtmlInput(nonce, true);
});
