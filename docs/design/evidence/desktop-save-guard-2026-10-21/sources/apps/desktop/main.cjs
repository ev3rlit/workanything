const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  session,
  shell,
  clipboard,
} = require("electron");
const { spawn } = require("node:child_process");
const {
  mkdir,
  readFile,
  writeFile,
  rename,
  appendFile,
  chmod,
  stat,
} = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const net = require("node:net");
const { endpoint, navigable, cliCommand } = require("./policy.cjs");

app.setName("WorkAnything");
const testMode = process.env.WA_DESKTOP_TEST_MODE === "1";
if (testMode && process.env.WA_DESKTOP_TEST_PROFILE)
  app.setPath("userData", path.resolve(process.env.WA_DESKTOP_TEST_PROFILE));
app.enableSandbox();
if (process.platform === "darwin") {
  // Chromium 152 starts this experimental reporting DB as BLOCK_SHUTDOWN work.
  // Its SQLite open blocked a measured macOS quit. Keep GPU and the ordinary
  // PerformanceObserver API enabled; this app does not use the HTTP reporting feature.
  const disabledFeatures = new Set(
    app.commandLine
      .getSwitchValue("disable-features")
      .split(",")
      .filter(Boolean),
  );
  disabledFeatures.add("DeclarativePerformanceObserver");
  app.commandLine.appendSwitch(
    "disable-features",
    [...disabledFeatures].join(","),
  );
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
const userData = app.getPath("userData"),
  dataDir = path.join(userData, "server"),
  configPath = path.join(userData, "desktop.json"),
  logPath = path.join(userData, "server.log");
const resources = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, "resources");
const serverBinary = path.join(
    resources,
    "bin",
    process.platform === "win32" ? "wa-server.exe" : "wa-server",
  ),
  cliBinary = path.join(
    resources,
    "bin",
    process.platform === "win32" ? "wa.exe" : "wa",
  ),
  skillsPath = path.join(resources, "skills");
const settingsFile = path.join(__dirname, "settings.html"),
  settingsUrl = pathToFileURL(settingsFile).href;
let config = { mode: "local", endpoint: "", localPort: 0 },
  state = { status: "starting", endpoint: "", error: "" },
  mainWindow,
  settingsWindow,
  server,
  stopping = false,
  stoppingTask,
  quitting = false,
  quitRequest,
  quitShutdown,
  quitReady = false,
  restartTimer,
  restarts = 0,
  opening;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const webPreferences = {
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  nodeIntegrationInSubFrames: false,
  safeDialogs: true,
};
async function saveConfig() {
  const temporary = configPath + ".new";
  await writeFile(temporary, JSON.stringify(config, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(temporary, configPath);
  await chmod(configPath, 0o600);
}
async function log(value) {
  try {
    if ((await stat(logPath).catch(() => ({ size: 0 }))).size > 1024 * 1024)
      await rename(logPath, logPath + ".previous");
    await appendFile(logPath, String(value).slice(-16384), { mode: 0o600 });
  } catch {}
}
function update(patch) {
  state = { ...state, ...patch };
  if (settingsWindow && !settingsWindow.isDestroyed())
    settingsWindow.webContents.send("desktop:state", info());
}
function info() {
  return {
    ...state,
    mode: config.mode,
    configuredEndpoint: config.endpoint,
    dataDir,
    cliPath: cliBinary,
    skillsPath,
    serverPid: server?.pid ?? null,
    runtimeEnabled: false,
    versions: process.versions,
  };
}
function safeSession(target) {
  target.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  target.setPermissionCheckHandler(() => false);
}
function protect(window) {
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  for (const name of ["will-navigate", "will-redirect"])
    window.webContents.on(name, (event, url) => {
      if (!navigable(url)) event.preventDefault();
    });
  window.webContents.setWindowOpenHandler((details) => {
    if (navigable(details.url))
      void dialog
        .showMessageBox(window, {
          type: "question",
          message: "외부 브라우저에서 링크 열기",
          detail: details.url,
          buttons: ["취소", "링크 열기"],
          defaultId: 0,
          cancelId: 0,
        })
        .then((result) => {
          if (result.response === 1) void shell.openExternal(details.url);
        });
    return { action: "deny" };
  });
}
async function freePort(preferred = 0) {
  return await new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once("error", reject);
    listener.listen(preferred, "127.0.0.1", () => {
      const port = listener.address().port;
      listener.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}
function serverEnvironment() {
  const env = {};
  for (const name of [
    "PATH",
    "LANG",
    "LC_ALL",
    "SystemRoot",
    "WINDIR",
    "TMPDIR",
    "TEMP",
    "TMP",
  ])
    if (process.env[name]) env[name] = process.env[name];
  return { ...env, RUST_LOG: "error", WA_PUBLIC_SIGNUP: "true" };
}
async function stopServer() {
  clearTimeout(restartTimer);
  if (stoppingTask) return stoppingTask;
  if (!server) return;
  stopping = true;
  const child = server;
  server = undefined;
  stoppingTask = (async () => {
    child.stdin.end();
    for (
      let n = 0;
      n < 40 && child.exitCode === null && child.signalCode === null;
      n++
    )
      await delay(100);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGINT");
      for (
        let n = 0;
        n < 20 && child.exitCode === null && child.signalCode === null;
        n++
      )
        await delay(100);
    }
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  })();
  try {
    await stoppingTask;
  } finally {
    stopping = false;
    stoppingTask = undefined;
  }
}
async function startLocal() {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  let port;
  try {
    port = await freePort(config.localPort || 0);
  } catch {
    throw new Error(
      "이전에 사용한 로컬 포트가 사용 중입니다. 오프라인 복구 데이터를 유지하기 위해 포트를 바꾸지 않았습니다. 다른 서버를 종료한 뒤 다시 연결하세요.",
    );
  }
  config.localPort = port;
  await saveConfig();
  const url = `http://127.0.0.1:${port}`;
  update({ status: "starting", error: "", endpoint: url });
  const child = spawn(
    serverBinary,
    [
      "--bind",
      `127.0.0.1:${port}`,
      "--data-dir",
      dataDir,
      "--web-dir",
      path.join(resources, "web"),
      "--exit-on-stdin-close",
    ],
    {
      cwd: userData,
      env: serverEnvironment(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  server = child;
  let failure = "";
  child.stdout.on("data", (bytes) => void log(bytes));
  child.stderr.on("data", (bytes) => {
    failure = (failure + bytes).slice(-2000);
    void log(bytes);
  });
  child.once("error", (error) => {
    failure = error.message;
    update({
      status: "error",
      error:
        "로컬 서버를 시작하지 못했습니다. 설치 파일과 데이터 폴더 권한을 확인하세요.",
    });
  });
  child.on("exit", () => {
    if (stopping || quitting || server !== child) return;
    server = undefined;
    update({
      status: "offline",
      error:
        "로컬 서버가 중단되었습니다. 문서는 로컬 저장소에 남으며 다시 연결합니다.",
    });
    if (restarts++ < 3)
      restartTimer = setTimeout(
        () => {
          void connect().catch(showFailure);
        },
        1000 * Math.min(restarts, 3),
      );
    else openSettings();
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null || failure.includes("ENOENT"))
      throw new Error(failure || "로컬 서버가 시작되지 않았습니다.");
    try {
      const response = await fetch(url + "/api/ready", {
        signal: AbortSignal.timeout(300),
      });
      if (response.ok && attempt >= 2) {
        await delay(100);
        if (child.exitCode !== null) throw new Error(failure);
        update({ status: "ready", endpoint: url, error: "" });
        return url;
      }
    } catch {}
    await delay(100);
  }
  await stopServer();
  throw new Error(
    "로컬 서버 연결 시간이 초과되었습니다. 데이터 폴더를 다른 서버가 사용 중인지 확인하세요.",
  );
}
async function connect() {
  if (opening) return opening;
  opening = (async () => {
    const url =
      config.mode === "local" ? await startLocal() : endpoint(config.endpoint);
    if (config.mode === "remote")
      update({ status: "ready", endpoint: url, error: "" });
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
    await mainWindow.loadURL(url);
    mainWindow.show();
    return url;
  })();
  try {
    return await opening;
  } finally {
    opening = undefined;
  }
}
function showFailure(error) {
  void log(String(error) + "\n");
  update({
    status: "error",
    error: error.message || "서버에 연결할 수 없습니다.",
  });
  openSettings();
}
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 900,
    minHeight: 640,
    title: "WorkAnything",
    backgroundColor: "#f5f7fa",
    show: false,
    webPreferences: { ...webPreferences, partition: "persist:workanything" },
  });
  safeSession(mainWindow.webContents.session);
  protect(mainWindow);
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
  mainWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    void requestQuit();
  });
  mainWindow.webContents.on(
    "did-fail-load",
    (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3)
        update({
          status: "error",
          error: `화면을 열 수 없습니다: ${description}`,
        });
    },
  );
  mainWindow.webContents.on("render-process-gone", () => {
    update({
      status: "error",
      error:
        "화면 프로세스가 중단되었습니다. 다시 열면 저장된 문서를 복구합니다.",
    });
    openSettings();
  });
}
function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 680,
    height: 700,
    minWidth: 560,
    minHeight: 540,
    title: "WorkAnything 연결 설정",
    backgroundColor: "#f5f7fa",
    show: false,
    webPreferences: {
      ...webPreferences,
      partition: "desktop-settings",
      preload: path.join(__dirname, "settings-preload.cjs"),
    },
  });
  safeSession(settingsWindow.webContents.session);
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  settingsWindow.webContents.on("will-navigate", (event) =>
    event.preventDefault(),
  );
  void settingsWindow.loadFile(settingsFile);
  settingsWindow.once("ready-to-show", () => settingsWindow?.show());
  settingsWindow.on("closed", () => {
    settingsWindow = undefined;
    if (!mainWindow && !quitting) app.quit();
  });
}
function parseSaveState(raw) {
  try {
    if (typeof raw !== "string" || raw.length > 1024)
      return { kind: "unknown" };
    const state = JSON.parse(raw);
    if (state?.version !== 1) return { kind: "unknown" };
    if (state.kind === "none") return { kind: "none" };
    if (
      state.kind === "document" &&
      ["online", "offline", "connecting", "denied"].includes(
        state.connection,
      ) &&
      Number.isSafeInteger(state.pending) &&
      state.pending >= 0 &&
      [state.localReady, state.localStored, state.localError].every(
        (value) => typeof value === "boolean",
      )
    )
      return state;
  } catch {}
  return { kind: "unknown" };
}
function needsSaveConfirmation(state) {
  return (
    state.kind !== "none" &&
    (state.kind !== "document" ||
      state.connection !== "online" ||
      state.pending > 0 ||
      !state.localReady ||
      !state.localStored ||
      state.localError)
  );
}
async function currentSaveState() {
  if (!mainWindow || mainWindow.isDestroyed?.()) return { kind: "none" };
  try {
    return parseSaveState(
      await mainWindow.webContents.executeJavaScript(
        `(() => { const markers = document.querySelectorAll('[data-wa-save-state]');
        return markers.length === 1 ? markers[0].getAttribute('data-wa-save-state') : null; })()`,
      ),
    );
  } catch {
    return { kind: "unknown" };
  }
}
async function requestQuit() {
  if (quitting) return;
  if (quitRequest) return quitRequest;
  quitRequest = (async () => {
    const status = await currentSaveState();
    if (needsSaveConfirmation(status)) {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: "warning",
        message: "현재 문서의 저장 상태를 확인하세요.",
        detail:
          "서버 또는 기기 저장이 완료되지 않았거나 상태를 확인할 수 없습니다. 계속 작업하거나 앱을 종료할 수 있습니다.",
        buttons: ["계속 작업", "앱 종료"],
        defaultId: 0,
        cancelId: 0,
      });
      if (answer.response === 0) return;
    }
    quitting = true;
    app.quit();
  })();
  try {
    await quitRequest;
  } finally {
    quitRequest = undefined;
  }
}
async function unloadMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const status = await currentSaveState();
  if (needsSaveConfirmation(status)) {
    const answer = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      message: "현재 문서의 저장 상태를 확인하세요.",
      detail:
        "서버 또는 기기 저장이 완료되지 않았거나 상태를 확인할 수 없습니다. 연결을 바꿀까요?",
      buttons: ["계속 작업", "연결 변경"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response === 0)
      throw new Error(
        "현재 작업을 유지했습니다. 저장 상태를 확인한 뒤 다시 연결하세요.",
      );
  }
  await mainWindow.loadURL("about:blank");
}
function menu() {
  const template = [
    {
      label: "WorkAnything",
      submenu: [
        {
          label: "연결 설정…",
          accelerator: "CmdOrCtrl+,",
          click: openSettings,
        },
        {
          label: "같은 서버의 CLI 명령 복사",
          click: () => {
            if (state.endpoint)
              clipboard.writeText(cliCommand(cliBinary, state.endpoint));
          },
        },
        {
          label: "Agent Skills 폴더 열기",
          click: () => void shell.openPath(skillsPath),
        },
        { type: "separator" },
        {
          label: "앱 종료",
          accelerator: "CmdOrCtrl+Q",
          click: () => void requestQuit(),
        },
      ],
    },
    { role: "editMenu" },
    {
      label: "보기",
      submenu: [
        { role: "reload" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
ipcMain.handle("desktop:settings", async (event, action, value) => {
  if (
    !settingsWindow ||
    event.sender.id !== settingsWindow.webContents.id ||
    event.senderFrame?.url !== settingsUrl
  )
    throw new Error("설정 화면에서만 사용할 수 있습니다.");
  if (action === "get") return info();
  if (action === "save") {
    if (!value || !["local", "remote"].includes(value.mode))
      throw new Error("연결 모드를 확인하세요.");
    const remote =
      value.mode === "remote" ? endpoint(value.endpoint) : config.endpoint;
    await unloadMain();
    await stopServer();
    config = { ...config, mode: value.mode, endpoint: remote };
    await saveConfig();
    restarts = 0;
    try {
      await connect();
      return info();
    } catch (error) {
      showFailure(error);
      throw error;
    }
  }
  if (action === "restart") {
    await unloadMain();
    await stopServer();
    restarts = 0;
    await connect();
    return info();
  }
  if (action === "copy-cli") {
    if (state.endpoint)
      clipboard.writeText(cliCommand(cliBinary, state.endpoint));
    return info();
  }
  if (action === "open-data") {
    await shell.openPath(dataDir);
    return info();
  }
  if (action === "open-skills") {
    await shell.openPath(skillsPath);
    return info();
  }
  throw new Error("지원하지 않는 설정 동작입니다.");
});
app.on("second-instance", () => {
  const window = mainWindow ?? settingsWindow;
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
});
app.on("activate", () => {
  if (mainWindow) mainWindow.show();
  else void connect().catch(showFailure);
});
app.on("before-quit", (event) => {
  if (quitReady) return;
  event.preventDefault();
  if (!quitting) {
    void requestQuit();
    return;
  }
  quitting = true;
  if (quitShutdown) return;
  quitShutdown = Promise.resolve()
    .then(async () => {
      mainWindow?.destroy();
      settingsWindow?.destroy();
      await stopServer();
    })
    .finally(() => {
      quitReady = true;
      mainWindow?.destroy();
      settingsWindow?.destroy();
      app.quit();
    });
});
app.on("window-all-closed", () => {
  if (!quitting) app.quit();
});
app
  .whenReady()
  .then(async () => {
    await mkdir(userData, { recursive: true, mode: 0o700 });
    await chmod(userData, 0o700);
    try {
      const saved = JSON.parse(await readFile(configPath, "utf8"));
      if (!["local", "remote"].includes(saved.mode))
        throw new Error("Invalid configuration");
      if (saved.mode === "remote") endpoint(saved.endpoint);
      config = { ...config, ...saved };
    } catch {}
    menu();
    await connect();
  })
  .catch(showFailure);
