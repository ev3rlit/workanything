const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
function fixture(initial = Promise.resolve(false)) {
  const ipc = new EventEmitter(),
    calls = [];
  let api;
  ipc.invoke = (...args) => {
    calls.push(args);
    return initial;
  };
  vm.runInNewContext(
    readFileSync(path.join(__dirname, "../personal-preload.cjs"), "utf8"),
    {
      require: () => ({
        contextBridge: { exposeInMainWorld: (_name, value) => (api = value) },
        ipcRenderer: ipc,
      }),
    },
  );
  return { ipc, calls, api };
}
test("window lifecycle exposes booleans only and unsubscribes", async () => {
  const f = fixture(),
    values = [];
  const stop = f.api.onWindowVisibility((value) => values.push(value));
  await new Promise((resolve) => setImmediate(resolve));
  f.ipc.emit("desktop:window-visibility", { secret: "never exposed" }, true);
  f.ipc.emit(
    "desktop:window-visibility",
    {},
    { hidden: true, key: "never exposed" },
  );
  f.ipc.emit("desktop:window-visibility", {}, "hidden");
  assert.deepEqual(values, [false, true]);
  assert.deepEqual(f.calls, [["desktop:window-visibility-state"]]);
  stop();
  f.ipc.emit("desktop:window-visibility", {}, false);
  assert.deepEqual(values, [false, true]);
  assert.equal(f.ipc.listenerCount("desktop:window-visibility"), 0);
});
test("a delayed initial visibility cannot reach a disposed IDE", async () => {
  let resolve;
  const initial = new Promise((done) => (resolve = done)),
    f = fixture(initial),
    values = [];
  const stop = f.api.onWindowVisibility((value) => values.push(value));
  stop();
  resolve(true);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(values, []);
});

test("a delayed initial read never overrides a newer window event", async () => {
  let resolve;
  const initial = new Promise((done) => (resolve = done)),
    f = fixture(initial),
    values = [];
  const stop = f.api.onWindowVisibility((value) => values.push(value));
  f.ipc.emit("desktop:window-visibility", {}, true);
  resolve(false);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(values, [true]);
  stop();
});
