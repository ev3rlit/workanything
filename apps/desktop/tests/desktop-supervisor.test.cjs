const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtemp, mkdir, writeFile, unlink, rm } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");

const modulePromise = import("../../../scripts/dev/desktop-supervisor.mjs");
const turn = () => new Promise((resolve) => setImmediate(resolve));
const settleWatcher = () => new Promise((resolve) => setTimeout(resolve, 35));
function fakeLaunch() {
  const records = [];
  return {
    records,
    launch() {
      let resolve, reject;
      const record = {
        ends: 0,
        child: { stdin: new EventEmitter() },
        completion: new Promise((done, fail) => {
          resolve = done;
          reject = fail;
        }),
        close: (code = 0) => resolve({ code, signal: null }),
        fail: (error) => reject(error),
      };
      record.child.stdin.end = () => record.ends++;
      records.push(record);
      return record;
    },
  };
}

test("source changes wait for graceful close, then coalesce into one new child", async () => {
  const { superviseDesktop } = await modulePromise;
  const f = fakeLaunch();
  let notices = 0;
  const supervisor = superviseDesktop({
    launch: () => f.launch(),
    onRestart: () => notices++,
  });
  assert.equal(f.records.length, 1);
  supervisor.restart();
  supervisor.restart();
  supervisor.restart();
  assert.equal(f.records[0].ends, 1);
  assert.equal(notices, 1);
  await turn();
  assert.equal(
    f.records.length,
    1,
    "a pending save confirmation must keep the old child alone",
  );
  f.records[0].close();
  await turn();
  assert.equal(f.records.length, 2);
  assert.equal(f.records[1].ends, 0);
  f.records[1].close();
  assert.deepEqual(await supervisor.completion, { code: 0, signal: null });
  assert.equal(
    supervisor.restart(),
    false,
    "manual quit must not reopen the app",
  );
});

test("stop during a pending restart cancels reopening without forcing the old child", async () => {
  const { superviseDesktop } = await modulePromise;
  const f = fakeLaunch(),
    supervisor = superviseDesktop({ launch: () => f.launch() });
  supervisor.restart();
  let stopped = false;
  const stop = supervisor.stop().then(() => {
    stopped = true;
  });
  await turn();
  assert.equal(stopped, false);
  assert.equal(f.records[0].ends, 1);
  assert.equal(supervisor.restart(), false);
  f.records[0].close();
  await stop;
  assert.equal(f.records.length, 1);
});

test("a new source change after a successful restart targets only the new child", async () => {
  const { superviseDesktop } = await modulePromise;
  const f = fakeLaunch(),
    supervisor = superviseDesktop({ launch: () => f.launch() });
  supervisor.restart();
  f.records[0].close();
  await turn();
  supervisor.restart();
  assert.equal(f.records[0].ends, 1);
  assert.equal(f.records[1].ends, 1);
  f.records[1].close();
  await turn();
  assert.equal(f.records.length, 3);
  f.records[2].close();
  await supervisor.completion;
});

test("spawn or child failure is reported and shutdown does not trigger a retry", async () => {
  const { superviseDesktop } = await modulePromise;
  const f = fakeLaunch(),
    supervisor = superviseDesktop({ launch: () => f.launch() });
  f.records[0].fail(new Error("failed to spawn"));
  await assert.rejects(supervisor.completion, /failed to spawn/);
  await supervisor.stop();
  assert.equal(f.records.length, 1);
  assert.equal(supervisor.restart(), false);
  const immediate = superviseDesktop({
    launch() {
      throw Error("sync spawn failure");
    },
  });
  await assert.rejects(immediate.completion, /sync spawn failure/);
  await immediate.stop();
});

test("watching ignores initial and duplicate events; changed desktop bytes restart once", async (t) => {
  const { watchDesktopSources } = await modulePromise;
  const directory = await mkdtemp(path.join(tmpdir(), "wa-desktop-source-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "main.cjs");
  await writeFile(filename, "old");
  await mkdir(path.join(directory, "tests"));
  const watcher = new EventEmitter();
  const watched = [],
    unwatched = [];
  watcher.add = (value) => watched.push(value);
  watcher.unwatch = async (value) => unwatched.push(value);
  let changes = 0;
  const errors = [];
  const close = await watchDesktopSources(watcher, directory, () => changes++, {
    delayMs: 2,
    onError: (error) => errors.push(error),
  });
  assert.deepEqual(watched, [directory]);
  watcher.emit("all", "add", filename);
  watcher.emit("all", "change", filename);
  await settleWatcher();
  assert.equal(changes, 0);
  await writeFile(filename, "new");
  watcher.emit("all", "change", filename);
  watcher.emit("all", "change", filename);
  watcher.emit("all", "add", filename);
  await settleWatcher();
  assert.equal(changes, 1);
  await writeFile(path.join(directory, "tests", "example.cjs"), "test-only");
  watcher.emit("all", "add", path.join(directory, "tests", "example.cjs"));
  await settleWatcher();
  assert.equal(changes, 1);
  await unlink(filename);
  watcher.emit("all", "unlink", filename);
  await settleWatcher();
  assert.equal(changes, 2);
  await close();
  await writeFile(filename, "later");
  watcher.emit("all", "add", filename);
  await settleWatcher();
  assert.equal(changes, 2);
  assert.equal(watcher.listenerCount("all"), 0);
  assert.deepEqual(unwatched, [directory]);
  assert.deepEqual(errors, []);
});

test("stopping a source watch cancels its pending restart", async (t) => {
  const { watchDesktopSources } = await modulePromise;
  const directory = await mkdtemp(path.join(tmpdir(), "wa-desktop-pending-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "personal-preload.cjs");
  await writeFile(filename, "old");
  const watcher = new EventEmitter();
  watcher.add = () => {};
  watcher.unwatch = async () => {};
  let changes = 0;
  const close = await watchDesktopSources(watcher, directory, () => changes++, {
    delayMs: 10,
  });
  await writeFile(filename, "new");
  watcher.emit("all", "change", filename);
  await close();
  await settleWatcher();
  assert.equal(changes, 0);
});
