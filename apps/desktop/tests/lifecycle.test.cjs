const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const vm = require("node:vm");

function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}
function fixture(options = {}) {
  const app = new EventEmitter(),
    timers = [],
    dialogs = [],
    switches = new Map([["disable-features", options.disabledFeatures ?? ""]]);
  let quits = 0;
  Object.assign(app, {
    isPackaged: false,
    setName() {},
    setPath() {},
    enableSandbox() {},
    commandLine: {
      getSwitchValue: (key) => switches.get(key) ?? "",
      appendSwitch: (key, value) => switches.set(key, value),
    },
    requestSingleInstanceLock: () => true,
    getPath: () => "/unused-lifecycle-fixture",
    whenReady: () => new Promise(() => {}), // No filesystem/server startup in this unit fixture.
    quit: () => {
      quits++;
    },
  });
  const filename = path.resolve(__dirname, "../main.cjs"),
    load = createRequire(filename);
  const electron = {
    app,
    ipcMain: { handle() {} },
    dialog: {
      showMessageBox: () => {
        const answer = deferred();
        dialogs.push(answer);
        return answer.promise;
      },
    },
  };
  const module = { exports: {} };
  // Execute the actual module; expose its private entry points only in this test VM.
  const source =
    readFileSync(filename, "utf8") +
    `
    module.exports = { requestQuit, stopServer,
      setServer(value) { server = value; },
      setMainWindow(value) { mainWindow = value; },
      acceptQuit() { quitting = true; },
      state() { return { quitting, quitReady, stopping }; }
    };`;
  vm.runInNewContext(
    `(function(require, module, exports, __filename, __dirname) { ${source}\n})`,
    {
      process: {
        env: {},
        argv: ["electron", "main.cjs"],
        platform: options.platform ?? process.platform,
      },
      console,
      setTimeout: (callback) => {
        timers.push(callback);
        return callback;
      },
      clearTimeout() {},
      URL,
      Buffer,
    },
    { filename },
  )(
    (name) => (name === "electron" ? electron : load(name)),
    module,
    module.exports,
    filename,
    path.dirname(filename),
  );
  return {
    api: module.exports,
    app,
    timers,
    dialogs,
    switches,
    quits: () => quits,
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("macOS excludes only the experimental reporting backend and retains existing feature choices", () => {
  const mac = fixture({
    platform: "darwin",
    disabledFeatures: "ExistingChoice,DeclarativePerformanceObserver",
  });
  assert.equal(
    mac.switches.get("disable-features"),
    "ExistingChoice,DeclarativePerformanceObserver",
  );
  assert.deepEqual([...mac.switches.keys()], ["disable-features"]);
  const linux = fixture({
    platform: "linux",
    disabledFeatures: "ExistingChoice",
  });
  assert.equal(linux.switches.get("disable-features"), "ExistingChoice");
});

test("overlapping quit requests share one save query and dialog, and cancellation permits a later request", async () => {
  const f = fixture(),
    query = deferred();
  let queries = 0;
  f.api.setMainWindow({
    webContents: {
      executeJavaScript: () => {
        queries++;
        return query.promise;
      },
    },
  });
  const first = f.api.requestQuit(),
    second = f.api.requestQuit();
  assert.equal(queries, 1);
  query.resolve("기기 저장 중");
  await tick();
  assert.equal(f.dialogs.length, 1);
  f.dialogs[0].resolve({ response: 0 });
  await Promise.all([first, second]);
  assert.equal(f.api.state().quitting, false);
  assert.equal(f.quits(), 0);
  const retry = f.api.requestQuit();
  await tick();
  assert.equal(queries, 2);
  assert.equal(f.dialogs.length, 2);
  f.dialogs[1].resolve({ response: 1 });
  await retry;
  assert.equal(f.api.state().quitting, true);
  assert.equal(f.quits(), 1);
});

for (const connection of ["connecting", "denied"]) {
  test(`quit confirms an unsent locally stored change while ${connection}`, async () => {
    const f = fixture();
    const state = {
      version: 1,
      kind: "document",
      connection,
      pending: 1,
      localReady: true,
      localStored: true,
      localError: false,
    };
    const node = {
      textContent:
        connection === "connecting"
          ? "연결 중기기에 저장됨 · 참여자 반영 대기"
          : "접근 권한 변경됨기기에 저장됨 · 참여자 반영 대기",
      getAttribute: () => JSON.stringify(state),
    };
    f.api.setMainWindow({
      webContents: {
        executeJavaScript: async (expression) =>
          vm.runInNewContext(expression, {
            document: {
              querySelector: () => node,
              querySelectorAll: () => [node],
            },
          }),
      },
    });
    const request = f.api.requestQuit();
    await tick();
    assert.equal(f.dialogs.length, 1);
    f.dialogs[0].resolve({ response: 0 });
    await request;
    assert.equal(f.quits(), 0);
    assert.equal(f.api.state().quitting, false);
  });
}

test("quit confirms an existing document whose renderer save query fails", async () => {
  const f = fixture();
  f.api.setMainWindow({
    webContents: {
      executeJavaScript: async () => {
        throw Error("renderer query unavailable");
      },
    },
  });
  const request = f.api.requestQuit();
  await tick();
  assert.equal(f.dialogs.length, 1);
  f.dialogs[0].resolve({ response: 0 });
  await request;
  assert.equal(f.quits(), 0);
});

test("structured document persistence and explicit document-free views determine quit without UI text", async () => {
  const saved = {
    version: 1,
    kind: "document",
    connection: "online",
    pending: 0,
    localReady: true,
    localStored: true,
    localError: false,
  };
  const cases = [
    [saved, false],
    [{ ...saved, mode: "personal", connection: "offline" }, false],
    [
      { ...saved, mode: "personal", connection: "offline", localStored: false },
      true,
    ],
    [{ version: 1, kind: "none" }, false],
    [{ ...saved, pending: 1 }, true],
    [{ ...saved, localReady: false }, true],
    [{ ...saved, localStored: false }, true],
    [{ ...saved, localError: true }, true],
    [{ ...saved, connection: "offline" }, true],
    [{ ...saved, connection: "connecting" }, true],
    [{ ...saved, connection: "denied" }, true],
    [{ ...saved, pending: -1 }, true],
    [{ ...saved, localError: "" }, true],
    [{ version: 2, kind: "none" }, true],
    [null, true],
    ["invalid JSON", true],
  ];
  for (const [value, confirm] of cases) {
    const f = fixture();
    const node = {
      closest: () => null,
      textContent: "오프라인 · 기기 저장 중 · arbitrary translated words",
      getAttribute: () =>
        typeof value === "string" ? value : JSON.stringify(value),
    };
    f.api.setMainWindow({
      webContents: {
        executeJavaScript: async (expression) =>
          vm.runInNewContext(expression, {
            document: { querySelectorAll: () => [node] },
          }),
      },
    });
    const request = f.api.requestQuit();
    await tick();
    assert.equal(f.dialogs.length, Number(confirm), JSON.stringify(value));
    if (confirm) f.dialogs[0].resolve({ response: 0 });
    await request;
    assert.equal(f.quits(), Number(!confirm), JSON.stringify(value));
  }
});

test("missing or competing document markers require confirmation but no main window does not", async () => {
  for (const markers of [[], [{}, {}]]) {
    const f = fixture();
    f.api.setMainWindow({
      webContents: {
        executeJavaScript: async (expression) =>
          vm.runInNewContext(expression, {
            document: { querySelectorAll: () => markers },
          }),
      },
    });
    const request = f.api.requestQuit();
    await tick();
    assert.equal(f.dialogs.length, 1);
    f.dialogs[0].resolve({ response: 0 });
    await request;
    assert.equal(f.quits(), 0);
  }
  const noWindow = fixture();
  await noWindow.api.requestQuit();
  assert.equal(noWindow.dialogs.length, 0);
  assert.equal(noWindow.quits(), 1);
});

test("a second stop joins the pending child cleanup after the shared server reference is detached", async () => {
  const f = fixture();
  let ends = 0,
    secondFinished = false;
  const child = {
    exitCode: null,
    signalCode: null,
    stdin: {
      end: () => {
        ends++;
      },
    },
    kill() {
      throw Error("Unexpected forced stop");
    },
  };
  f.api.setServer(child);
  const first = f.api.stopServer(),
    second = f.api.stopServer().then(() => {
      secondFinished = true;
    });
  await tick();
  assert.equal(ends, 1);
  assert.equal(secondFinished, false);
  assert.equal(f.api.state().stopping, true);
  child.exitCode = 0;
  f.timers.shift()();
  await Promise.all([first, second]);
  assert.equal(f.api.state().stopping, false);
  assert.equal(secondFinished, true);
});

test("repeated before-quit events finalize only once and only after the owned server stops", async () => {
  const f = fixture();
  let ends = 0,
    destroys = 0,
    prevented = 0;
  const child = {
    exitCode: null,
    signalCode: null,
    stdin: {
      end: () => {
        ends++;
      },
    },
    kill() {
      throw Error("Unexpected forced stop");
    },
  };
  f.api.setServer(child);
  f.api.setMainWindow({
    destroy: () => {
      destroys++;
    },
  });
  f.api.acceptQuit();
  const event = {
    preventDefault: () => {
      prevented++;
    },
  };
  f.app.emit("before-quit", event);
  f.app.emit("before-quit", event);
  await tick();
  assert.equal(prevented, 2);
  assert.equal(ends, 1);
  assert.equal(destroys, 1);
  assert.equal(f.api.state().quitReady, false);
  assert.equal(f.quits(), 0);
  child.exitCode = 0;
  f.timers.shift()();
  await tick();
  assert.equal(f.api.state().quitReady, true);
  assert.equal(f.quits(), 1);
  f.app.emit("before-quit", event);
  assert.equal(prevented, 2);
  assert.equal(f.quits(), 1);
});
