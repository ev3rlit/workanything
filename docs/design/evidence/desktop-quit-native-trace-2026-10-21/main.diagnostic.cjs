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
  quitting = false,
  quitReady = false,
  restartTimer,
  restarts = 0,
  opening;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// WA_QUIT_TRACE_BEGIN:helper

const quitTraceEnabled = testMode && process.env.WA_DESKTOP_QUIT_TRACE === "1" &&
  !!process.env.WA_DESKTOP_TEST_PROFILE && path.resolve(process.env.WA_DESKTOP_TEST_PROFILE) === userData &&
  path.basename(userData) === "profile" && path.basename(path.dirname(userData)).startsWith("wa-gpu-quit-");
let quitTraceSequence = 0, quitTraceRequests = 0, quitTraceStops = 0, quitTraceBeforeQuits = 0;
function quitTrace(event, details = {}) {
  if (!quitTraceEnabled || quitTraceSequence >= 512) return;
  try {
    const read = callback => { try { return callback(); } catch { return null; } };
    require("node:fs").writeSync(2, "[WA_QUIT_TRACE]" + JSON.stringify({ event, sequence: ++quitTraceSequence, at: Date.now(), pid: process.pid,
      requestSequence: quitTraceRequests, stopSequence: quitTraceStops, beforeQuitSequence: quitTraceBeforeQuits,
      quitting, quitReady, stopping, serverPid: server?.pid ?? null,
      serverExitCode: server?.exitCode ?? null, mainPresent: !!mainWindow,
      mainDestroyed: read(() => mainWindow?.isDestroyed() ?? true), settingsPresent: !!settingsWindow,
      windowCount: read(() => BrowserWindow.getAllWindows().length), resourceTypes: process.getActiveResourcesInfo().slice(0,64), ...details }) + "\n");
  } catch {}
}
function quitTraceStatus(status, queryCompleted) {
  return { queryCompleted, statusPresent: !!status, guardWouldWarn: /저장 중|오프라인|로컬에/.test(status),
    offline: /오프라인/.test(status), saving: /저장 중/.test(status), serverSaved: /서버에 저장됨/.test(status),
    deviceStored: /기기에 저장됨/.test(status), deviceBusy: /기기 저장 중/.test(status) };
}
if (quitTraceEnabled) {
  quitTrace("trace-enabled");
  for (const event of ["will-quit", "quit"]) app.on(event, (value, code) => quitTrace(event, { defaultPreventedAtObserver: !!value.defaultPrevented, code }));
  process.once("beforeExit", code => quitTrace("node-before-exit", { code }));
  process.once("exit", code => quitTrace("node-exit", { code }));
  app.on("render-process-gone", (_event, contents, value) => quitTrace("render-process-gone", { webContentsId: contents.id, reason: value.reason, exitCode: value.exitCode }));
  app.on("child-process-gone", (_event, value) => quitTrace("child-process-gone", { type: value.type, reason: value.reason, exitCode: value.exitCode }));
  app.on("browser-window-created", (_event, window) => {
    const windowId=window.id;
    quitTrace("window-created", { windowId });
    window.on("close", event => quitTrace("window-close-observer", { windowId, defaultPreventedAtObserver: event.defaultPrevented }));
    window.on("closed", () => quitTrace("window-closed-observer", { windowId }));
    window.webContents.on("destroyed", () => quitTrace("webcontents-destroyed", { windowId }));
    window.webContents.on("will-prevent-unload", () => quitTrace("will-prevent-unload", { windowId }));
  });
}
// WA_QUIT_TRACE_END:helper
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
// WA_QUIT_TRACE_BEGIN:stop-start
  const quitTraceStopId = quitTraceEnabled ? ++quitTraceStops : null;
  quitTrace("stop-server-start", { stopId: quitTraceStopId });
// WA_QUIT_TRACE_END:stop-start
  clearTimeout(restartTimer);
  if (!server) return;
  stopping = true;
  const child = server;
// WA_QUIT_TRACE_BEGIN:child-exit-observer
  if (quitTraceEnabled) child.once("exit", (code, signal) => quitTrace("server-child-exit", { stopId: quitTraceStopId, childPid: child.pid, code, signal }));
// WA_QUIT_TRACE_END:child-exit-observer
  server = undefined;
  child.stdin.end();
// WA_QUIT_TRACE_BEGIN:child-eof
  quitTrace("server-child-stdin-ended", { stopId: quitTraceStopId, childPid: child.pid });
// WA_QUIT_TRACE_END:child-eof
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
  stopping = false;
// WA_QUIT_TRACE_BEGIN:stop-done
  quitTrace("stop-server-done", { stopId: quitTraceStopId, childPid: child.pid, code: child.exitCode, signal: child.signalCode });
// WA_QUIT_TRACE_END:stop-done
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
// WA_QUIT_TRACE_BEGIN:main-closed
    quitTrace("main-window-closed");
// WA_QUIT_TRACE_END:main-closed
    mainWindow = undefined;
  });
  mainWindow.on("close", (event) => {
// WA_QUIT_TRACE_BEGIN:main-close
    quitTrace("main-window-close", { defaultPreventedAtHandler: event.defaultPrevented });
// WA_QUIT_TRACE_END:main-close
    if (quitting) return;
    event.preventDefault();
// WA_QUIT_TRACE_BEGIN:main-close-prevented
    quitTrace("main-window-close-prevented");
// WA_QUIT_TRACE_END:main-close-prevented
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
async function requestQuit() {
// WA_QUIT_TRACE_BEGIN:request-start
  const quitTraceRequestId = quitTraceEnabled ? ++quitTraceRequests : null;
  quitTrace("request-quit-start", { requestId: quitTraceRequestId });
// WA_QUIT_TRACE_END:request-start
  if (quitting) return;
  let status = "";
// WA_QUIT_TRACE_BEGIN:query-start
  let quitTraceQueryCompleted = false;
  quitTrace("save-query-start", { requestId: quitTraceRequestId });
// WA_QUIT_TRACE_END:query-start
  try {
    status = await mainWindow?.webContents.executeJavaScript(
      "document.querySelector('.save-status')?.textContent || ''",
    );
// WA_QUIT_TRACE_BEGIN:query-completed
    quitTraceQueryCompleted = true;
// WA_QUIT_TRACE_END:query-completed
  } catch {}
// WA_QUIT_TRACE_BEGIN:query-result
  quitTrace("save-query-result", { requestId: quitTraceRequestId, ...quitTraceStatus(status, quitTraceQueryCompleted) });
// WA_QUIT_TRACE_END:query-result
  if (/저장 중|오프라인|로컬에/.test(status)) {
// WA_QUIT_TRACE_BEGIN:dialog-open
    quitTrace("save-guard-dialog-open", { requestId: quitTraceRequestId });
// WA_QUIT_TRACE_END:dialog-open
    const answer = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      message: "아직 서버에 반영되지 않은 변경이 있습니다.",
      detail:
        "브라우저의 로컬 복구 데이터는 이 기기에 남습니다. 연결 상태를 확인하거나 앱을 종료할 수 있습니다.",
      buttons: ["계속 작업", "앱 종료"],
      defaultId: 0,
      cancelId: 0,
    });
// WA_QUIT_TRACE_BEGIN:dialog-response
    quitTrace("save-guard-dialog-result", { requestId: quitTraceRequestId, response: answer.response });
// WA_QUIT_TRACE_END:dialog-response
    if (answer.response === 0) return;
  }
  quitting = true;
// WA_QUIT_TRACE_BEGIN:request-accepted
  quitTrace("request-quit-accepted", { requestId: quitTraceRequestId });
// WA_QUIT_TRACE_END:request-accepted
  app.quit();
}
async function unloadMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const status = await mainWindow.webContents
    .executeJavaScript(
      "document.querySelector('.save-status')?.textContent || ''",
    )
    .catch(() => "");
  if (/저장 중|오프라인|로컬에/.test(status)) {
    const answer = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      message: "서버에 반영되지 않은 변경이 있습니다.",
      detail: "이 기기의 로컬 복구 데이터는 유지됩니다. 연결을 바꿀까요?",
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
// WA_QUIT_TRACE_BEGIN:before-quit
  const quitTraceBeforeId = quitTraceEnabled ? ++quitTraceBeforeQuits : null;
  quitTrace("before-quit", { beforeQuitId: quitTraceBeforeId, defaultPreventedAtHandler: event.defaultPrevented });
// WA_QUIT_TRACE_END:before-quit
  if (quitReady) return;
  event.preventDefault();
// WA_QUIT_TRACE_BEGIN:before-quit-prevented
  quitTrace("before-quit-prevented", { beforeQuitId: quitTraceBeforeId });
// WA_QUIT_TRACE_END:before-quit-prevented
  if (!quitting) {
    void requestQuit();
    return;
  }
  quitting = true;
  mainWindow?.destroy();
  settingsWindow?.destroy();
  void stopServer().finally(() => {
// WA_QUIT_TRACE_BEGIN:stop-finally
    quitTrace("before-quit-stop-finally", { beforeQuitId: quitTraceBeforeId });
// WA_QUIT_TRACE_END:stop-finally
    quitReady = true;
// WA_QUIT_TRACE_BEGIN:ready
    quitTrace("quit-ready", { beforeQuitId: quitTraceBeforeId });
// WA_QUIT_TRACE_END:ready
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
