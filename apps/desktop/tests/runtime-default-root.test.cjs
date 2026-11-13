const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  stat,
  symlink,
  rm,
} = require("node:fs/promises");
const { createRequire } = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

async function fixture(t, saved, environment = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "wa-runtime-root-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = path.join(directory, "profile");
  await mkdir(profile);
  if (saved)
    await writeFile(path.join(profile, "desktop.json"), JSON.stringify(saved));
  const handlers = new Map();
  let bootstrap,
    closes = 0,
    spawns = 0,
    opens = 0,
    selection = { canceled: true, filePaths: [] };
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: false,
    setName() {},
    setPath() {},
    enableSandbox() {},
    commandLine: { getSwitchValue: () => "", appendSwitch() {} },
    requestSingleInstanceLock: () => true,
    getPath: () => profile,
    getVersion: () => "0.1.0",
    whenReady: () => ({
      then(callback) {
        bootstrap = callback;
        return { catch() {} };
      },
    }),
  });
  const electron = {
    app,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    dialog: { showOpenDialog: async () => selection },
  };
  const filename = path.resolve(__dirname, "../main.cjs");
  const load = createRequire(filename);
  let deviceOptions;
  const module = { exports: {} };
  // Run the actual main module; only OS windows/processes are replaced in this VM.
  const source =
    readFileSync(filename, "utf8") +
    `
    menu = () => {};
    connect = async () => {};
    openSettings = () => { recordOpen(); };
    settingsWindow = {
      webContents: { id: 10, send() {} }, isDestroyed: () => false
    };
    module.exports = {
      snapshot() { return { config: { ...config }, runtimeApproved, teamApprovalRequired }; },
      setApproval(approved, team = true) { runtimeApproved = approved; teamApprovalRequired = team; },
      settingsEvent() { return { sender: { id: 10 }, senderFrame: { url: settingsUrl } }; },
      mainEvent() {
        const frame = { url: 'http://127.0.0.1:4780/' };
        mainWindow = { isVisible:()=>true, isMinimized:()=>false, webContents: { id: 20, mainFrame: frame } };
        uiOrigin = 'http://127.0.0.1:4780';
        state = { status: 'error', endpoint: uiOrigin };
        return { sender: { id: 20 }, senderFrame: frame };
      }
    };`;
  vm.runInNewContext(
    `(function(require, module, exports, __filename, __dirname) { ${source}\n})`,
    {
      process: {
        argv: ["electron", "main.cjs"],
        env: environment,
        platform: process.platform,
        versions: process.versions,
      },
      console,
      setTimeout,
      clearTimeout,
      URL,
      Buffer,
      recordOpen: () => opens++,
    },
    { filename },
  )(
    (name) => {
      if (name === "electron") return electron;
      if (name === "node:child_process")
        return {
          spawn() {
            spawns++;
            throw Error("Startup must never create a process in this fixture");
          },
        };
      if (name === "./device-relay.cjs")
        return {
          createDeviceProcess(options) {
            deviceOptions = options;
            return {
              close: async () => closes++,
              descriptor: () => null,
              descriptorPath: () => null,
              pid: () => null,
            };
          },
        };
      return load(name);
    },
    module,
    module.exports,
    filename,
    path.dirname(filename),
  );
  return {
    directory,
    profile,
    api: module.exports,
    start: () => bootstrap(),
    choose: (filePaths, canceled = false) => {
      selection = { canceled, filePaths };
    },
    settings: (action, value) =>
      handlers.get("desktop:settings")(
        module.exports.settingsEvent(),
        action,
        value,
      ),
    personal: (event, action) =>
      handlers.get("desktop:personal")(event, action),
    counters: () => ({ closes, spawns, opens }),
    deviceRoot: () => deviceOptions.workspaceRoot(),
    deviceEnvironment: () => deviceOptions.environment(),
    visibility: (event) =>
      handlers.get("desktop:window-visibility-state")(event),
  };
}

test("window visibility is a read-only main-frame value without device approval", async (t) => {
  const f = await fixture(t),
    event = f.api.mainEvent();
  assert.equal(await f.visibility(event), false);
  assert.equal(f.api.snapshot().runtimeApproved, false);
  await assert.rejects(
    () =>
      f.visibility({
        sender: event.sender,
        senderFrame: { url: event.senderFrame.url },
      }),
    /기본 편집 화면/,
  );
  await assert.rejects(
    () => f.visibility({ ...event, sender: { id: 99 } }),
    /기본 편집 화면/,
  );
  event.senderFrame.url = "https://foreign.example.test";
  await assert.rejects(() => f.visibility(event), /기본 편집 화면/);
  assert.deepEqual(f.counters(), { closes: 0, spawns: 0, opens: 0 });
});

test("only an exact optional IDE origin crosses the private environment whitelist", async (t) => {
  const valid = await fixture(t, undefined, {
    PATH: "/safe/path",
    WA_IDE_HOST_ORIGIN: "http://localhost:4792",
    WA_IDE_HOST_TOKEN: "private-ide-key",
    WA_BROWSER_HOST_TOKEN: "private-browser-key",
    ARBITRARY_SECRET: "secret",
  });
  const env = valid.deviceEnvironment();
  assert.equal(env.WA_IDE_HOST_ORIGIN, "http://localhost:4792");
  assert.equal(env.PATH, "/safe/path");
  assert.equal(env.WA_IDE_HOST_TOKEN, undefined);
  assert.equal(env.WA_BROWSER_HOST_TOKEN, undefined);
  assert.equal(env.ARBITRARY_SECRET, undefined);
  assert.equal(valid.api.snapshot().runtimeApproved, false);
  for (const origin of [
    "http://127.0.0.1:4792",
    "https://localhost:4792",
    "http://localhost:4792/path",
    "http://localhost:4792/",
    "http://localhost:4792?token=secret",
    "http://localhost:4792#cap",
    "http://user:secret@localhost:4792",
    "http://private.example:4792",
    "not a URL",
  ]) {
    const invalid = await fixture(t, undefined, { WA_IDE_HOST_ORIGIN: origin });
    assert.equal(
      invalid.deviceEnvironment().WA_IDE_HOST_ORIGIN,
      undefined,
      origin,
    );
  }
});

test("fresh startup persists a private dedicated workspace without starting a PTY", async (t) => {
  const f = await fixture(t);
  await f.start();
  const expected = path.join(f.profile, "workspace");
  const saved = JSON.parse(
    await readFile(path.join(f.profile, "desktop.json")),
  );
  assert.equal(saved.runtimeRoot, expected);
  assert.equal(f.deviceRoot(), expected);
  assert.equal(f.api.snapshot().runtimeApproved, true);
  assert.equal(f.api.snapshot().teamApprovalRequired, true);
  assert.equal((await stat(expected)).isDirectory(), true);
  if (process.platform !== "win32") {
    assert.equal((await stat(expected)).mode & 0o777, 0o700);
    assert.equal(
      (await stat(path.join(f.profile, "desktop.json"))).mode & 0o777,
      0o600,
    );
  }
  assert.deepEqual(f.counters(), { closes: 0, spawns: 0, opens: 0 });
});

test("empty legacy root gets the dedicated workspace while explicit disable and other settings survive", async (t) => {
  const f = await fixture(t, {
    mode: "remote",
    endpoint: "https://canvas.example.test",
    runtimeRoot: "",
    runtimeEnabled: false,
    retainedSetting: "preserve",
  });
  await f.start();
  const saved = JSON.parse(
    await readFile(path.join(f.profile, "desktop.json")),
  );
  assert.equal(saved.runtimeRoot, path.join(f.profile, "workspace"));
  assert.equal(saved.runtimeEnabled, false);
  assert.equal(saved.endpoint, "https://canvas.example.test");
  assert.equal(saved.retainedSetting, "preserve");
  assert.equal(f.api.snapshot().runtimeApproved, false);
  assert.equal(f.api.snapshot().teamApprovalRequired, true);
});

test("an explicitly selected root is neither replaced nor chmodded or rewritten", async (t) => {
  const f = await fixture(t);
  const explicit = path.join(f.directory, "chosen-work");
  await mkdir(explicit, { mode: 0o755 });
  await writeFile(path.join(explicit, "original.txt"), "keep");
  const beforeMode = (await stat(explicit)).mode;
  const saved = JSON.stringify({
    mode: "local",
    runtimeRoot: explicit,
    runtimeEnabled: false,
  });
  await writeFile(path.join(f.profile, "desktop.json"), saved);
  await f.start();
  assert.equal(f.deviceRoot(), explicit);
  assert.equal(
    await readFile(path.join(explicit, "original.txt"), "utf8"),
    "keep",
  );
  assert.equal((await stat(explicit)).mode, beforeMode);
  assert.equal(
    await readFile(path.join(f.profile, "desktop.json"), "utf8"),
    saved,
  );
  await assert.rejects(stat(path.join(f.profile, "workspace")), {
    code: "ENOENT",
  });
  assert.equal(f.api.snapshot().runtimeApproved, false);
});

test("a conflicting workspace file is preserved and startup cannot activate execution", async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.profile, "workspace"), "original-file");
  await assert.rejects(f.start());
  assert.equal(
    await readFile(path.join(f.profile, "workspace"), "utf8"),
    "original-file",
  );
  await assert.rejects(stat(path.join(f.profile, "desktop.json")), {
    code: "ENOENT",
  });
  assert.equal(f.api.snapshot().runtimeApproved, false);
  assert.equal(f.counters().spawns, 0);
});

test(
  "default workspace never follows a preexisting link outside the profile",
  {
    skip:
      process.platform === "win32"
        ? "Windows symlink creation needs a separate native permission fixture"
        : false,
  },
  async (t) => {
    const f = await fixture(t);
    const outside = path.join(f.directory, "outside");
    await mkdir(outside, { mode: 0o755 });
    const beforeMode = (await stat(outside)).mode;
    await symlink(outside, path.join(f.profile, "workspace"));
    await assert.rejects(f.start(), /앱 전용 작업 폴더/);
    assert.equal((await stat(outside)).mode, beforeMode);
    assert.equal(f.api.snapshot().runtimeApproved, false);
  },
);

for (const approved of [true, false]) {
  test(`choosing a folder preserves personal approval=${approved} and requires separate team approval`, async (t) => {
    const f = await fixture(t, {
      mode: "local",
      runtimeRoot: "/old-explicit-root",
      runtimeEnabled: approved,
    });
    await f.start();
    f.api.setApproval(approved, false);
    const selected = path.join(f.directory, "new-explicit-root");
    await mkdir(selected);
    f.choose([selected]);
    await f.settings("runtime-root");
    assert.equal(f.deviceRoot(), selected);
    assert.equal(f.api.snapshot().runtimeApproved, approved);
    assert.equal(f.api.snapshot().teamApprovalRequired, true);
    const saved = JSON.parse(
      await readFile(path.join(f.profile, "desktop.json")),
    );
    assert.equal(saved.runtimeRoot, selected);
    assert.equal(saved.runtimeEnabled, approved);
    assert.deepEqual(f.counters(), { closes: 1, spawns: 0, opens: 0 });
  });
}

test("cancelling folder selection leaves both approvals and the original config intact", async (t) => {
  const f = await fixture(t);
  await f.start();
  f.api.setApproval(true, false);
  const before = await readFile(path.join(f.profile, "desktop.json"), "utf8");
  f.choose([], true);
  await f.settings("runtime-root");
  assert.equal(
    await readFile(path.join(f.profile, "desktop.json"), "utf8"),
    before,
  );
  assert.equal(f.api.snapshot().runtimeApproved, true);
  assert.equal(f.api.snapshot().teamApprovalRequired, false);
  assert.equal(f.counters().closes, 0);
});

test("only the initialized main origin can open settings without owner secret or execution approval", async (t) => {
  const f = await fixture(t);
  const event = f.api.mainEvent();
  assert.equal((await f.personal(event, "openRuntimeSettings")).opened, true);
  assert.equal(f.counters().opens, 1);
  assert.equal(f.api.snapshot().runtimeApproved, false);
  assert.equal(f.api.snapshot().teamApprovalRequired, true);
  await assert.rejects(
    f.personal(event, "personalAuth"),
    /지원하지 않는 개인 저장 동작/,
  );
  const iframe = {
    sender: event.sender,
    senderFrame: { url: event.senderFrame.url },
  };
  await assert.rejects(
    f.personal(iframe, "openRuntimeSettings"),
    /앱의 기본 편집 화면/,
  );
  await assert.rejects(
    f.personal({ ...event, sender: { id: 99 } }, "openRuntimeSettings"),
    /앱의 기본 편집 화면/,
  );
  event.senderFrame.url = "https://outside.example.test/";
  await assert.rejects(
    f.personal(event, "openRuntimeSettings"),
    /앱의 기본 편집 화면/,
  );
  assert.deepEqual(f.counters(), { closes: 0, spawns: 0, opens: 1 });
});
