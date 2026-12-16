const {
  app,
  BrowserWindow,
  Menu,
  Notification,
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
  lstat,
  stat,
  rm,
} = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const net = require("node:net");
const { randomBytes } = require("node:crypto");
const {
  endpoint,
  navigable,
  cliCommand,
  personalCliCommand,
} = require("./policy.cjs");
const {
  installSessionGateway,
  personalDeviceMethod,
  deviceFailureMessage,
} = require("./gateway.cjs");
const { createDeviceProcess } = require("./device-relay.cjs");
const { desktopDevelopment } = require("./development.cjs");
const { createProgressiveStreams } = require("./progressive-stream.cjs");
const { checkForUpdate } = require("./updates.cjs");
let availableUpdate = null;
let updateCheck = null;
let updateMessage = "";
let updateNotice;
let pendingProjectPath =
  process.argv.find(
    (value) => /\.wa$/i.test(value) && path.isAbsolute(value),
  ) ?? null;
let solsticeInstalled = false;
app.on("open-file", (event, file) => {
  event.preventDefault();
  pendingProjectPath = file;
  mainWindow?.webContents.send("desktop:project-open");
});

async function refreshUpdate() {
  if (updateCheck) return updateCheck;
  updateCheck = (async () => {
    updateMessage = "업데이트 확인 중…";
    update({});
    try {
      const found = await checkForUpdate(app.getVersion());
      const changed = found && found.version !== availableUpdate?.version;
      availableUpdate = found;
      updateMessage = found ? "" : "새 정식 버전이 없습니다.";
      menu();
      if (changed && Notification.isSupported()) {
        updateNotice = new Notification({
          title: "WorkAnything 업데이트",
          body: `${found.version} 다운로드`,
        });
        updateNotice.on("click", () => void shell.openExternal(found.url));
        updateNotice.show();
      }
    } catch {
      updateMessage =
        "업데이트를 확인하지 못했습니다. 잠시 후 다시 시도하세요.";
    } finally {
      updateCheck = null;
      update({});
    }
  })();
  return updateCheck;
}

const development = desktopDevelopment(app.isPackaged, process.env, __dirname);
app.setName(development ? "WorkAnything Dev" : "WorkAnything");
if (development) app.setPath("userData", development.profile);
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
const personalSecretPath = path.join(userData, "personal-owner.key");
let personalSecret;
const resources = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, "resources");
const serverBinary =
    development?.server ??
    path.join(
      resources,
      "bin",
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    ),
  cliBinary =
    development?.cli ??
    path.join(resources, "bin", process.platform === "win32" ? "wa.exe" : "wa"),
  skillsPath = development?.skills ?? path.join(resources, "skills");
const webDir = development?.web ?? path.join(resources, "web");
const settingsFile = path.join(__dirname, "settings.html"),
  settingsUrl = pathToFileURL(settingsFile).href;
let config = {
    mode: "local",
    endpoint: "",
    localPort: 0,
    runtimeRoot: "",
    runtimeEnabled: true,
  },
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
let runtimeApproved = false,
  teamApprovalRequired = true,
  contentGateway,
  uiOrigin = "";
const agentWorkers = new Map();
const agentConfigPath = path.join(userData, "agents.json");
let runtimeEpoch = 0;
const progressiveStreams = createProgressiveStreams({
  cli: cliBinary,
  config: agentConfigPath,
  directory: userData,
  authority: () => state.endpoint,
  enabled: () => runtimeApproved && !stopping && state.status === "ready",
  send: (chunk) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send("desktop:progressive-chunk", chunk);
  },
});
const deviceProcess = createDeviceProcess({
  cli: cliBinary,
  profile: path.join(userData, "device"),
  cwd: userData,
  authority: () => state.endpoint,
  workspaceRoot: () => config.runtimeRoot,
  environment: serverEnvironment,
  enabled: (authority, authorization) =>
    runtimeApproved &&
    (!teamApprovalRequired ||
      (authority === state.endpoint &&
        authorization === `Bearer ${personalSecret}`)),
  ready: () => update({ runtimeError: "" }),
  stopped: (error) => {
    runtimeApproved = false;
    update({ runtimeError: error });
  },
});
const adeTools = require("./ade-tools.cjs").localTools({
  dialog,
  window: () => mainWindow,
  cli: () => cliBinary,
  enabled: () => runtimeApproved && !stopping && state.status === "ready",
});
async function stopDevice() {
  adeTools.revoke();
  runtimeEpoch++;
  runtimeApproved = false;
  teamApprovalRequired = true;
  progressiveStreams.stopAll();
  for (const child of agentWorkers.values()) child.stdin.end();
  agentWorkers.clear();
  await deviceProcess.close();
  update({ runtimeError: "" });
}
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
async function prepareRuntimeRoot() {
  if (config.runtimeRoot) return;
  const workspace = path.join(userData, "workspace");
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const entry = await lstat(workspace);
  if (!entry.isDirectory() || entry.isSymbolicLink())
    throw new Error(
      "앱 전용 작업 폴더를 사용할 수 없습니다. 기존 파일을 보존하고 연결 설정을 확인하세요.",
    );
  await chmod(workspace, 0o700);
  config.runtimeRoot = workspace;
  await saveConfig();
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
    runtimeEnabled: runtimeApproved,
    runtimeTeamApprovalRequired: teamApprovalRequired,
    runtimeConnected: !!deviceProcess.descriptor(),
    runtimeDeviceId: deviceProcess.descriptor()?.deviceId ?? "",
    runtimeDescriptorPath: deviceProcess.descriptorPath() ?? "",
    runtimePid: deviceProcess.pid(),
    runtimeRoot: config.runtimeRoot,
    personalAgentConfig: agentConfigPath,
    runtimeError: state.runtimeError ?? "",
    versions: process.versions,
    appVersion: app.getVersion(),
    availableUpdate,
    updateMessage,
  };
}
const htmlInput = require("./html-input.cjs").createHtmlInputGate({
  window: () => mainWindow,
  origin: () => uiOrigin,
});
function safeSession(target) {
  target.setPermissionRequestHandler(
    (contents, permission, callback, details) =>
      callback(htmlInput.allows(contents, permission, details)),
  );
  target.setPermissionCheckHandler((contents, permission, _origin, details) =>
    htmlInput.allows(contents, permission, details),
  );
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
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ])
    if (process.env[name]) env[name] = process.env[name];
  if (process.platform === "linux")
    for (const name of ["DISPLAY", "XAUTHORITY"])
      if (process.env[name]) env[name] = process.env[name];
  if (process.platform === "win32") {
    const candidates = [
      [process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"],
      [
        process.env["ProgramFiles(x86)"],
        "Microsoft/Edge/Application/msedge.exe",
      ],
    ];
    for (const [root, relative] of candidates) {
      if (root && require("node:fs").existsSync(path.join(root, relative))) {
        env.WA_CHROMIUM_BINARY = path.join(root, relative);
        break;
      }
    }
  }
  // One operator-selected source origin is configuration, never a renderer
  // grant. Device startup still requires the existing runtime approval/key.
  if (process.env.WA_IDE_HOST_ORIGIN) {
    try {
      const selected = new URL(process.env.WA_IDE_HOST_ORIGIN);
      if (
        selected.protocol === "http:" &&
        selected.hostname === "localhost" &&
        !selected.username &&
        !selected.password &&
        selected.pathname === "/" &&
        !selected.search &&
        !selected.hash &&
        selected.origin === process.env.WA_IDE_HOST_ORIGIN
      )
        env.WA_IDE_HOST_ORIGIN = selected.origin;
    } catch {
      /* Invalid optional configuration leaves the adapter disabled. */
    }
  }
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
  if (!personalSecret) {
    try {
      personalSecret = (await readFile(personalSecretPath, "utf8")).trim();
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      personalSecret = randomBytes(32).toString("hex");
      await writeFile(personalSecretPath, personalSecret, {
        mode: 0o600,
        flag: "wx",
      });
    }
    if (!/^[a-f0-9]{64}$/.test(personalSecret))
      throw new Error(
        "개인 저장소 인증 파일을 읽을 수 없습니다. 원본을 보존했습니다.",
      );
  }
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
      webDir,
      "--exit-on-stdin-close",
      "--personal-secret-file",
      personalSecretPath,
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
    void stopDevice();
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
        const record = JSON.parse(
          await readFile(path.join(dataDir, "owner.json"), "utf8"),
        );
        const live = await (
          await fetch(url + "/api/owner", { signal: AbortSignal.timeout(500) })
        ).json();
        if (
          record.pid !== child.pid ||
          record.endpoint !== url ||
          record.instanceId !== live.instanceId ||
          live.writerExclusive !== true
        )
          continue;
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
    const local = await startLocal();
    // Keep the pre-existing origin so its valid team credentials and offline
    // caches stay accessible. Personal data always uses the private Rust owner.
    const url = endpoint(
      config.uiOrigin || (config.mode === "remote" ? config.endpoint : local),
    );
    if (!config.uiOrigin) {
      config.uiOrigin = url;
      await saveConfig();
    }
    uiOrigin = url;
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
    contentGateway?.close();
    contentGateway = installSessionGateway(mainWindow.webContents.session, {
      authority: () => uiOrigin,
      webDir,
      developmentOrigin: development?.origin,
      ideHostOrigin: serverEnvironment().WA_IDE_HOST_ORIGIN,
      enabled: () => runtimeApproved,
      ensure: (authorization, authority) =>
        deviceProcess.ensure(authorization, authority),
      logout: stopDevice,
    });
    // An owner restart must not discard a renderer's unsaved in-memory edits.
    if (
      !mainWindow.webContents.getURL().startsWith(url + "/") &&
      mainWindow.webContents.getURL() !== url
    )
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
  if (process.platform === "darwin" && !solsticeInstalled) {
    require("./solstice.cjs").installSolstice(
      require("electron"),
      () => mainWindow,
      () => uiOrigin,
    );
    solsticeInstalled = true;
  }
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 900,
    minHeight: 640,
    title: development ? "WorkAnything Dev" : "WorkAnything",
    backgroundColor: "#f5f7fa",
    show: false,
    webPreferences: {
      ...webPreferences,
      partition: "persist:workanything",
      preload: path.join(__dirname, "personal-preload.cjs"),
    },
  });
  safeSession(mainWindow.webContents.session);
  protect(mainWindow);
  const ownedWindow = mainWindow;
  let lastHidden;
  const reportVisibility = () => {
    if (mainWindow !== ownedWindow || ownedWindow.isDestroyed()) return;
    const hidden = !ownedWindow.isVisible() || ownedWindow.isMinimized();
    if (hidden) htmlInput.clear();
    if (hidden === lastHidden) return;
    lastHidden = hidden;
    ownedWindow.webContents.send("desktop:window-visibility", hidden);
  };
  for (const event of ["hide", "minimize", "show", "restore"])
    ownedWindow.on(event, reportVisibility);
  // Some macOS window-manager transitions change the native state without a
  // BrowserWindow event or a renderer visibilitychange. Only emit the bool on change.
  const visibilityTimer = setInterval(reportVisibility, 500);
  visibilityTimer.unref();
  mainWindow.on("closed", () => {
    htmlInput.clear();
    clearInterval(visibilityTimer);
    progressiveStreams.stopAll();
    mainWindow = undefined;
  });
  mainWindow.webContents.on(
    "did-start-navigation",
    (_event, _url, inPlace, isMainFrame) => {
      if (isMainFrame && !inPlace) {
        htmlInput.clear();
        progressiveStreams.stopAll();
      }
    },
  );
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
      (state.mode !== "personal" && state.connection !== "online") ||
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
        `(() => { const markers = [...document.querySelectorAll('[data-wa-save-state]')].filter(marker => !marker.closest('[hidden]'));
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
      label: availableUpdate ? "WorkAnything · 새 버전" : "WorkAnything",
      submenu: [
        {
          label: availableUpdate
            ? `${availableUpdate.version} 다운로드…`
            : "업데이트 확인…",
          click: () => {
            if (availableUpdate) void shell.openExternal(availableUpdate.url);
            else {
              openSettings();
              void refreshUpdate();
            }
          },
        },
        {
          label: "연결 설정…",
          accelerator: "CmdOrCtrl+,",
          click: openSettings,
        },
        {
          label: "개인 작업의 CLI 명령 복사",
          click: () => {
            if (state.endpoint)
              clipboard.writeText(
                personalCliCommand(cliBinary, dataDir, personalSecretPath),
              );
          },
        },
        {
          label: "설정된 협업 서버 CLI 명령 복사",
          click: () => {
            const target = config.endpoint || uiOrigin;
            if (target) clipboard.writeText(cliCommand(cliBinary, target));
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
const personalActions = new Set([
  "readPersonalWorkspace",
  "uiDesignSelection",
  "personalAuth",
  "ensurePersonalWorkspace",
  "listPersonalProjects",
  "createPersonalProject",
  "renamePersonalProject",
  "registerWebScreen",
  "listPersonalCanvases",
  "createPersonalCanvas",
  "renamePersonalCanvas",
  "deletePersonalCanvas",
  "deletePersonalProject",
  "getPersonalLastCanvas",
  "setPersonalLastCanvas",
  "getPersonalView",
  "setPersonalView",
  "putPersonalAsset",
  "readPersonalAsset",
  "deletePersonalAsset",
  "listPersonalAssets",
  "readDocument",
  "saveDocument",
  "command",
  "getPersonalTransfer",
  "setPersonalTransfer",
  "deletePersonalTransfer",
  "savePersonalRecovery",
]);
async function personalOwnerRequest(action, payload = {}) {
  const response = await fetch(state.endpoint + "/api/personal", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${personalSecret}`,
    },
    body: JSON.stringify({ action, payload }),
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.message || "프로젝트 저장에 실패했습니다.");
  return result;
}
const { LocalProjects, projectActions } = require("./local-projects.cjs");
const localProjects = new LocalProjects({
  directory: userData,
  request: personalOwnerRequest,
  dialog,
  window: () => mainWindow,
  shell,
});
ipcMain.handle("desktop:project-files", async (event, action, payload) => {
  if (
    !mainWindow ||
    event.sender.id !== mainWindow.webContents.id ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    new URL(event.senderFrame.url).origin !== uiOrigin
  )
    throw Error("파일 연결은 앱의 기본 편집 화면에서만 사용할 수 있습니다.");
  if (action === "attach" || action === "reconnect") {
    const selected = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory"],
    });
    if (selected.canceled) return null;
    if (action === "reconnect") {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: "question",
        message: "선택한 폴더로 원본 연결을 바꿀까요?",
        detail:
          "같은 상대 경로의 파일을 새 원본으로 읽습니다. 기존 파일을 수정하거나 옮기지 않습니다.",
        buttons: ["취소", "다시 연결"],
        defaultId: 0,
        cancelId: 0,
      });
      if (answer.response !== 1) return null;
    }
    return localProjects.fileAction(action, {
      project: payload.project,
      projectSession: payload.projectSession,
      folderId: payload.folderId,
      path: selected.filePaths[0],
    });
  }
  if (
    ![
      "folders",
      "detach",
      "list",
      "create",
      "bind",
      "read",
      "history",
      "proposal",
      "recovery",
      "resource",
      "draft",
      "save",
    ].includes(action)
  )
    throw Error("지원하지 않는 파일 연결 동작입니다.");
  return localProjects.fileAction(action, payload);
});
ipcMain.handle("desktop:html-input", (event, nonce, active) =>
  htmlInput.set(event, nonce, active),
);
ipcMain.handle("desktop:window-visibility-state", async (event) => {
  if (
    !mainWindow ||
    event.sender.id !== mainWindow.webContents.id ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    new URL(event.senderFrame.url).origin !== uiOrigin
  )
    throw new Error("창 상태는 앱의 기본 편집 화면에서만 읽을 수 있습니다.");
  return !mainWindow.isVisible() || mainWindow.isMinimized();
});
ipcMain.handle("desktop:personal", async (event, action, payload) => {
  if (
    !mainWindow ||
    event.sender.id !== mainWindow.webContents.id ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    !state.endpoint ||
    new URL(event.senderFrame.url).origin !== uiOrigin
  )
    throw new Error(
      "개인 저장소는 앱의 기본 편집 화면에서만 사용할 수 있습니다.",
    );
  if (
    (!personalActions.has(action) &&
      !projectActions.has(action) &&
      !["getProjectBindings", "setProjectBindings"].includes(action) &&
      ![
        "deviceRequest",
        "pluginRequest",
        "startAgentWorker",
        "stopAgentWorker",
        "registerAgentProfile",
        "checkLeanProof",
        "progressiveProfiles",
        "progressiveStart",
        "progressiveStop",
        "collaborationChanged",
        "openRuntimeSettings",
      ].includes(action)) ||
    (!personalSecret && action !== "openRuntimeSettings")
  )
    throw new Error("지원하지 않는 개인 저장 동작입니다.");
  if (action === "openRuntimeSettings") {
    openSettings();
    return { opened: true };
  }
  if (action === "takeProjectOpen" && pendingProjectPath) {
    const selected = pendingProjectPath;
    pendingProjectPath = null;
    return localProjects.prepare(
      await personalOwnerRequest("openProjectFile", { path: selected }),
    );
  }
  if (projectActions.has(action)) return localProjects.run(action, payload);
  if (action === "collaborationChanged") {
    teamApprovalRequired = true;
    const personal = deviceProcess.isBoundTo(
      `Bearer ${personalSecret}`,
      state.endpoint,
    );
    if (!personal) {
      await deviceProcess.close();
      update({
        runtimeError: runtimeApproved
          ? "협업 계정이 바뀌어 팀 기기 실행을 종료했습니다. 개인 작업의 실행 승인은 유지하며, 팀 실행은 다시 승인하세요."
          : "",
      });
    }
    return { personalPreserved: personal, teamApprovalRequired: true };
  }
  if (
    !server ||
    stopping ||
    state.status !== "ready" ||
    server.exitCode !== null ||
    server.signalCode !== null
  )
    throw new Error(
      "개인 저장 owner에 연결할 수 없습니다. 현재 편집은 유지되며 다시 연결한 뒤 저장을 재시도하세요.",
    );
  if (action === "checkLeanProof") return adeTools.prove(payload);
  if (action === "registerAgentProfile") {
    if (!runtimeApproved)
      throw new Error("연결 설정에서 내 기기의 개인 실행을 승인하세요.");
    const generation = runtimeEpoch;
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: "개인 모델 프로필 선택",
      properties: ["openFile"],
      filters: [{ name: "모델 프로필 JSON", extensions: ["json"] }],
    });
    if (selected.canceled || !selected.filePaths[0]) return { cancelled: true };
    if ((await stat(selected.filePaths[0])).size > 65536)
      throw new Error("모델 프로필은 64KiB 이하여야 합니다.");
    const bytes = await readFile(selected.filePaths[0]);
    if (bytes.length > 65536) throw new Error("모델 프로필 크기 제한 초과");
    let profile;
    try {
      profile = JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new Error("모델 프로필 JSON을 확인하세요.");
    }
    const consent = await dialog.showMessageBox(mainWindow, {
      type: "question",
      message: "이 개인 모델을 연결할까요?",
      detail: `${String(profile.label ?? profile.id ?? "모델").slice(0, 160)}\n${profile.transport === "stdio" ? "내 기기 프로세스: " + String(profile.command ?? "") : "모델 endpoint: " + String(profile.endpoint ?? "외부 도구")}\n이 프로필은 앱에만 저장합니다. 실제 모델 호출은 작업별 실행 버튼에서 시작하며 다른 유료 모델로 자동 전환하지 않습니다.`,
      buttons: ["취소", "프로필 연결"],
      defaultId: 0,
      cancelId: 0,
    });
    if (consent.response !== 1) return { cancelled: true };
    if (!runtimeApproved || generation !== runtimeEpoch)
      throw new Error("기기 실행 승인이 해제되었습니다.");
    const file = path.join(
      userData,
      "agent-register-" + randomBytes(8).toString("hex") + ".json",
    );
    await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    try {
      const env = { ...process.env };
      delete env.WA_TOKEN;
      delete env.WA_SERVER;
      delete env.WA_DEVICE_DESCRIPTOR;
      const child = spawn(
        cliBinary,
        [
          "--local-owner",
          dataDir,
          "--personal-secret-file",
          personalSecretPath,
          "--config",
          agentConfigPath,
          "agent",
          "adapter-register",
          "--input",
          file,
          ...(profile.transport === "stdio" ? ["--allow-process"] : []),
        ],
        {
          cwd: userData,
          env,
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
        },
      );
      let output = "";
      child.stdout.on("data", (bytes) => {
        output += bytes;
        if (output.length > 262144) child.kill();
      });
      const code = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("모델 프로필 연결 시간이 초과되었습니다."));
        }, 15000);
        child.once("error", () => {
          clearTimeout(timer);
          reject(new Error("개인 CLI를 시작하지 못했습니다."));
        });
        child.once("close", (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
      let result;
      try {
        result = JSON.parse(output);
      } catch {
        throw new Error("모델 프로필 연결 응답을 확인할 수 없습니다.");
      }
      if (code !== 0 || result.ok !== true)
        throw new Error(result.error?.message || "모델 프로필을 확인하세요.");
      return { registered: true, id: profile.id };
    } finally {
      await rm(file, { force: true });
    }
  }
  if (action === "progressiveProfiles")
    return { profiles: await progressiveStreams.list() };
  if (action === "progressiveStart") return progressiveStreams.start(payload);
  if (action === "progressiveStop") {
    if (
      !payload ||
      typeof payload.runId !== "string" ||
      !/^[-a-zA-Z0-9_.:]{1,128}$/.test(payload.runId)
    )
      throw new Error("중지할 UI 생성 실행 ID를 확인하세요.");
    return progressiveStreams.stop(payload.runId);
  }
  if (action === "startAgentWorker" || action === "stopAgentWorker") {
    if (!runtimeApproved)
      throw new Error("연결 설정에서 내 기기의 개인 실행을 승인하세요.");
    if (
      !payload ||
      typeof payload.adapterId !== "string" ||
      typeof payload.runId !== "string" ||
      !/^[-a-zA-Z0-9_.:]{1,128}$/.test(payload.adapterId) ||
      !/^[-a-zA-Z0-9_.:]{1,128}$/.test(payload.runId)
    )
      throw new Error("실행할 에이전트와 작업을 확인하세요.");
    const generation = runtimeEpoch;
    const previous = agentWorkers.get(payload.runId);
    if (action === "stopAgentWorker") {
      previous?.stdin.end();
      agentWorkers.delete(payload.runId);
      return { stopped: true };
    }
    if (previous) return { started: true };
    const projectSession =
      payload.projectSession === undefined
        ? localProjects.selected
        : payload.projectSession;
    const projectArgs = projectSession
      ? ["--project-file", (await localProjects.record(projectSession)).path]
      : [];
    const response = await fetch(
      state.endpoint + "/api/agents/runs/" + encodeURIComponent(payload.runId),
      {
        headers: {
          Authorization: `Bearer ${personalSecret}`,
          ...(projectSession ? { "X-WA-Project-Session": projectSession } : {}),
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok)
      throw new Error("개인 에이전트 작업을 확인할 수 없습니다.");
    const run = await response.json();
    if (run.adapterId !== payload.adapterId || run.status !== "queued")
      throw new Error("검토한 대기 작업과 에이전트가 일치하지 않습니다.");
    if (!runtimeApproved || generation !== runtimeEpoch)
      throw new Error("기기 실행 승인이 해제되었습니다.");
    const env = { ...process.env, WA_WORKER_PARENT_PIPE: "1" };
    delete env.WA_TOKEN;
    delete env.WA_SERVER;
    delete env.WA_DEVICE_DESCRIPTOR;
    const child = spawn(
      cliBinary,
      [
        "--local-owner",
        dataDir,
        "--personal-secret-file",
        personalSecretPath,
        ...projectArgs,
        "--config",
        agentConfigPath,
        "agent",
        "worker",
        "--adapter",
        payload.adapterId,
        "--run",
        payload.runId,
        "--once",
      ],
      {
        cwd: userData,
        env,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      },
    );
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", () =>
        reject(new Error("등록한 에이전트 worker를 시작하지 못했습니다.")),
      );
    });
    if (!runtimeApproved || generation !== runtimeEpoch) {
      child.stdin.end();
      throw new Error("기기 실행 승인이 해제되었습니다.");
    }
    agentWorkers.set(payload.runId, child);
    child.stdin.on("error", () => {});
    child.once("exit", () => {
      if (agentWorkers.get(payload.runId) === child)
        agentWorkers.delete(payload.runId);
    });
    return { started: true };
  }
  if (action === "deviceRequest") {
    if (!runtimeApproved)
      throw new Error("연결 설정에서 내 기기의 개인 실행을 승인하세요.");
    if (
      !payload ||
      typeof payload.path !== "string" ||
      typeof payload.method !== "string"
    )
      throw new Error("실행 요청 형식 오류");
    const url = new URL(payload.path, "http://localhost");
    if (!personalDeviceMethod(payload.method, url.pathname))
      throw new Error("이 경로에서 허용하지 않는 실행 메서드입니다.");
    const encodedAgentPath =
      url.pathname.startsWith("/agents/") &&
      url.pathname
        .split("/")
        .slice(2)
        .every((part) => /^[-a-zA-Z0-9_.:]+$/.test(decodeURIComponent(part)));
    if (
      url.origin !== "http://localhost" ||
      url.hash ||
      (url.pathname.includes("%") && !encodedAgentPath) ||
      !/^\/(?:runtime(?:\/|$)|canvases\/[a-zA-Z0-9-]+\/(?:runtime|agents|media)(?:\/|$)|agents(?:\/|$)|media(?:\/|$))/.test(
        url.pathname,
      )
    )
      throw new Error("개인 기기에서 허용하지 않는 요청입니다.");
    const personalAgents =
      url.pathname === "/agents" || url.pathname.startsWith("/agents/");
    const device = personalAgents
      ? null
      : await deviceProcess.ensure(`Bearer ${personalSecret}`, state.endpoint);
    const body =
      payload.body === undefined ? undefined : JSON.stringify(payload.body);
    if (body && Buffer.byteLength(body) > 20 * 1024 * 1024)
      throw new Error("실행 요청 크기 제한 초과");
    const response = await fetch(
      (device?.endpoint ?? state.endpoint) + "/api" + url.pathname + url.search,
      {
        method: payload.method,
        headers: {
          Authorization: `Bearer ${personalSecret}`,
          ...((
            payload.projectSession === undefined
              ? localProjects.selected
              : payload.projectSession
          )
            ? {
                "X-WA-Project-Session":
                  payload.projectSession === undefined
                    ? localProjects.selected
                    : payload.projectSession,
              }
            : {}),
          ...(device ? { "X-WA-Device-Key": device.key } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body,
        signal: AbortSignal.timeout(35000),
        redirect: "error",
      },
    );
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(deviceFailureMessage(failure, response.status));
    }
    if (payload.responseType === "blob")
      return {
        base64: Buffer.from(await response.arrayBuffer()).toString("base64"),
        mime:
          response.headers.get("content-type") || "application/octet-stream",
        status: response.status,
        headers: Object.fromEntries(
          [
            "x-wa-frame-width",
            "x-wa-frame-height",
            "x-wa-frame-zoom",
            "x-wa-frame-revision",
          ].flatMap((name) => {
            const value = response.headers.get(name);
            return value === null ? [] : [[name, value]];
          }),
        ),
      };
    return response.json();
  }
  const body = JSON.stringify({ action, payload });
  if (Buffer.byteLength(body) > 40 * 1024 * 1024)
    throw new Error("개인 저장 요청의 크기 제한을 초과했습니다.");
  const response = await fetch(state.endpoint + "/api/personal", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${personalSecret}`,
    },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.message || "개인 저장에 실패했습니다.");
  return result;
});
ipcMain.handle("desktop:settings", async (event, action, value) => {
  if (
    !settingsWindow ||
    event.sender.id !== settingsWindow.webContents.id ||
    event.senderFrame?.url !== settingsUrl
  )
    throw new Error("설정 화면에서만 사용할 수 있습니다.");
  if (action === "get") return info();
  if (action === "check-update") {
    await refreshUpdate();
    return info();
  }
  if (action === "download-update") {
    if (availableUpdate) await shell.openExternal(availableUpdate.url);
    return info();
  }
  if (action === "save") {
    if (!value || !["local", "remote"].includes(value.mode))
      throw new Error("연결 모드를 확인하세요.");
    const remote =
      value.mode === "remote" ? endpoint(value.endpoint) : config.endpoint;
    await stopDevice();
    config = { ...config, mode: value.mode, endpoint: remote };
    await saveConfig();
    mainWindow?.webContents.send("desktop:account-settings", remote);
    return info();
  }
  if (action === "restart") {
    await unloadMain();
    await stopDevice();
    contentGateway?.close();
    await stopServer();
    restarts = 0;
    await connect();
    return info();
  }
  if (action === "copy-cli") {
    if (state.endpoint)
      clipboard.writeText(
        personalCliCommand(cliBinary, dataDir, personalSecretPath),
      );
    return info();
  }
  if (action === "runtime-root") {
    const selected = await dialog.showOpenDialog(settingsWindow, {
      title: "개인 실행에 허용할 작업 폴더",
      properties: ["openDirectory"],
    });
    if (!selected.canceled && selected.filePaths?.length) {
      const approved = runtimeApproved;
      await stopDevice();
      config.runtimeRoot = selected.filePaths[0];
      await saveConfig();
      runtimeApproved = approved;
      update({ runtimeError: "" });
    }
    return info();
  }
  if (action === "runtime-enable") {
    await stopDevice();
    runtimeApproved = value?.enabled === true;
    config.runtimeEnabled = runtimeApproved;
    await saveConfig();
    teamApprovalRequired = false;
    update({ runtimeError: "" });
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
app.on("second-instance", (_event, argv) => {
  const file = argv.find(
    (value) => /\.wa$/i.test(value) && path.isAbsolute(value),
  );
  if (file) {
    pendingProjectPath = file;
    mainWindow?.webContents.send("desktop:project-open");
  }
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
      contentGateway?.close();
      await stopDevice();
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
if (development && process.env.WA_DESKTOP_DEV_SUPERVISED === "1") {
  process.stdin.resume();
  process.stdin.once("end", () => app.quit());
  app.once("will-quit", () => process.stdin.pause());
}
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
    await prepareRuntimeRoot();
    runtimeApproved = config.runtimeEnabled !== false;
    menu();
    await connect();
    if (app.isPackaged && !testMode) {
      void refreshUpdate();
      const timer = setInterval(() => void refreshUpdate(), 6 * 60 * 60 * 1000);
      timer.unref();
    }
  })
  .catch(showFailure);
