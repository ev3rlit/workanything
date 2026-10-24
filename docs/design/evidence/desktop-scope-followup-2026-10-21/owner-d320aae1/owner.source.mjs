#!/usr/bin/env node
/** Real packaged desktop owner + authenticated CLI contenders. Does not open or write SQLite. */
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  rm,
  stat,
  appendFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, chromium, expect } from "playwright/test";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
let build;
if (process.env.WA_OWNER_PACKAGE_MANIFEST)
  build = JSON.parse(
    await readFile(process.env.WA_OWNER_PACKAGE_MANIFEST, "utf8"),
  );
else
  for (const name of (await readdir(path.join(root, "apps/desktop/dist")))
    .sort()
    .reverse()) {
    try {
      build = JSON.parse(
        await readFile(
          path.join(root, "apps/desktop/dist", name, "desktop-build.json"),
          "utf8",
        ),
      );
      break;
    } catch {}
  }
assert(build, "Package the current server/CLI first");
const resources =
    process.platform === "darwin"
      ? path.join(build.appPath, "Contents/Resources")
      : path.join(build.appPath, "resources"),
  binary = path.join(
    resources,
    "bin",
    process.platform === "win32" ? "wa.exe" : "wa",
  ),
  serverBinary = path.join(
    resources,
    "bin",
    process.platform === "win32" ? "wa-server.exe" : "wa-server",
  );
const temporary = await mkdtemp(path.join(tmpdir(), "wa-owner-")),
  profile = path.join(temporary, "desktop"),
  dataDir = path.join(profile, "server"),
  runDir = path.join(
    root,
    ".analysis/product-runs",
    new Date().toISOString().replace(/[:.]/g, "-") +
      "-owner-" +
      randomUUID().slice(0, 8),
  );
await mkdir(runDir, { recursive: true, mode: 0o700 });
const report = {
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    status: "running",
    cases: [],
    build,
    scope:
      "Actual packaged desktop-managed single server owner; real independent CLI processes; no direct DB writer",
  },
  secrets = new Set(),
  passwords = new Map();
let desktop,
  page,
  base,
  browser,
  browserServer,
  peer,
  a,
  b,
  project,
  canvas,
  closed,
  aborted = false;
const ownedChildren = new Set(),
  deadline = Date.now() + 240000;
const nativeLifecycle = new WeakMap();
let nativeLifecycleSequence = 0;
const execute = promisify(execFile);
const quitSampleOptIn = process.env.WA_OWNER_SAMPLE_QUIT_FAILURE;
assert(quitSampleOptIn === undefined || quitSampleOptIn === "1");
const sampleQuitFailure = quitSampleOptIn === "1";
report.quitSamplePolicy = {
  enabled: sampleQuitFailure,
  onlyAfterRecordedFailure: true,
  normalExitDeadlineMs: 12000,
  collectionSeconds: 1,
  toolDeadlineMs: 15000,
};
function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}
async function observeNativeLifecycle(application, child) {
  const id = ++nativeLifecycleSequence,
    mainFile = path.join(runDir, `native-${id}-main.jsonl`),
    sdkFile = path.join(runDir, `native-${id}-sdk.jsonl`),
    context = application.context(),
    sdkBrowser = context.browser(),
    entry = {
      id,
      appPid: child.pid,
      mainJournal: path.basename(mainFile),
      sdkJournal: path.basename(sdkFile),
      events: [],
    };
  await writeFile(mainFile, "", { flag: "wx", mode: 0o600 });
  await writeFile(sdkFile, "", { flag: "wx", mode: 0o600 });
  const emit = (event, details = {}) => {
    const item = {
      event,
      time: Date.now(),
      monotonicNs: process.hrtime.bigint().toString(),
      ...details,
    };
    entry.events.push(item);
    try {
      appendFileSync(sdkFile, scrub(JSON.stringify(item)) + "\n");
    } catch (error) {
      entry.sdkJournalError = error.message;
    }
  };
  const localState = () => {
    const value = {
      pidAlive: processExists(child.pid),
      exitCode: child.exitCode,
      signal: child.signalCode,
      stdoutEnded: child.stdout?.readableEnded,
      stdoutDestroyed: child.stdout?.destroyed,
      stderrEnded: child.stderr?.readableEnded,
      stderrDestroyed: child.stderr?.destroyed,
    };
    try {
      value.contextClosed = context.isClosed();
      value.rendererConnected = sdkBrowser?.isConnected() ?? null;
      value.sdkWindows = application.windows().length;
    } catch (error) {
      value.sdkStateError = error.message;
    }
    return value;
  };
  const observation = { entry, emit, localState, mainFile };
  nativeLifecycle.set(child, observation);
  (report.nativeLifecycle ??= []).push(entry);
  for (const stream of ["stdout", "stderr"]) {
    child[stream]?.on("data", (bytes) => {
      const text = scrub(bytes.toString());
      entry[`${stream}Tail`] = ((entry[`${stream}Tail`] ?? "") + text).slice(
        -16000,
      );
      emit(`child-${stream}`, { text: text.slice(-8000) });
    });
    child[stream]?.on("end", () => emit(`${stream}-end`));
    child[stream]?.on("close", () => emit(`${stream}-close`));
  }
  child.on("exit", (code, signal) => emit("child-exit", { code, signal }));
  child.on("close", (code, signal) =>
    emit("child-stdio-close", { code, signal }),
  );
  application.on("close", () => emit("sdk-electron-close"));
  context.on("close", () => emit("sdk-context-close"));
  sdkBrowser?.on("disconnected", () => emit("sdk-renderer-disconnected"));
  const metadata = await bounded(
    application.evaluate(
      ({ app, BrowserWindow }, { file, pid, expectedProfile }) => {
        const fs = process.getBuiltinModule("fs"),
          inspector = process.getBuiltinModule("inspector");
        const canonicalPath = (value) => {
          try {
            return fs.realpathSync(value);
          } catch {
            return value;
          }
        };
        if (
          process.pid !== pid ||
          canonicalPath(app.getPath("userData")) !==
            canonicalPath(expectedProfile)
        )
          throw Error("Lifecycle observer must target this exact private app");
        const windowState = (window) => {
          const value = { id: window.id };
          try {
            value.destroyed = window.isDestroyed();
            if (!value.destroyed) {
              value.visible = window.isVisible();
              value.url = window.webContents.isDestroyed()
                ? "destroyed"
                : window.webContents.getURL();
              value.loading = window.webContents.isLoading();
            }
          } catch (error) {
            value.error = error.message;
          }
          return value;
        };
        const write = (event, details = {}) => {
          try {
            fs.appendFileSync(
              file,
              JSON.stringify({
                event,
                time: Date.now(),
                monotonicNs: process.hrtime.bigint().toString(),
                ...details,
              }) + "\n",
            );
          } catch {
            // An observer must not prevent or replace the app's lifecycle.
          }
        };
        const attach = (window) => {
          try {
            const id = window.id,
              contents = window.webContents;
            write("window-observed", windowState(window));
            window.on("close", (event) => {
              const before = windowState(window);
              queueMicrotask(() =>
                write("window-close", {
                  ...before,
                  defaultPrevented: event.defaultPrevented,
                }),
              );
            });
            window.on("closed", () => write("window-closed", { id }));
            contents.on("destroyed", () =>
              write("webcontents-destroyed", { id }),
            );
            contents.on("render-process-gone", (_event, details) =>
              write("render-process-gone", {
                id,
                reason: details.reason,
                exitCode: details.exitCode,
              }),
            );
          } catch (error) {
            write("window-observer-error", { error: error.message });
          }
        };
        for (const window of BrowserWindow.getAllWindows()) attach(window);
        app.on("browser-window-created", (_event, window) => attach(window));
        for (const name of ["before-quit", "will-quit", "quit"])
          app.on(name, (event, code) => {
            try {
              write(name, {
                defaultPrevented: event.defaultPrevented,
                code,
                inspectorActive: Boolean(inspector.url()),
                resources: process.getActiveResourcesInfo(),
                windows: BrowserWindow.getAllWindows().map(windowState),
              });
            } catch (error) {
              write(name, { observerError: error.message });
            }
          });
        process.on("beforeExit", (code) => write("node-before-exit", { code }));
        process.on("exit", (code) => write("node-exit", { code }));
        write("observers-installed", { pid: process.pid });
        return { versions: process.versions, inspectorUrl: inspector.url() };
      },
      { file: mainFile, pid: child.pid, expectedProfile: profile },
    ),
    3000,
    "install own native lifecycle observers",
  );
  entry.runtimeVersions = metadata.versions;
  if (metadata.inspectorUrl) {
    secrets.add(metadata.inspectorUrl);
    const url = new URL(metadata.inspectorUrl);
    assert.equal(url.hostname, "127.0.0.1");
    observation.inspectorEndpoint = url.origin.replace("ws:", "http:");
  }
  emit("observers-installed", localState());
}
async function persistQuitFailure(observation, child, owner, error) {
  if (!observation) return;
  const snapshot = {
    recordedBeforeFailureCleanup: true,
    error: scrub(error.message),
    time: Date.now(),
    app: observation.localState(),
    serverPid: owner.pid,
    serverAlive: processExists(owner.pid),
  };
  observation.entry.quitFailure = snapshot;
  observation.emit("normal-close-failed-before-cleanup", snapshot);
  try {
    const raw = await readFile(observation.mainFile, "utf8");
    snapshot.mainEvents = raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { incompleteJournalLine: true };
        }
      });
    for (const [name, pid] of [
      ["app", child.pid],
      ["server", owner.pid],
    ]) {
      const value = await execute(
        "/bin/ps",
        ["-p", String(pid), "-o", "pid=,ppid=,stat=,time=,etime=,comm="],
        { timeout: 500 },
      ).catch((cause) => ({ stdout: "", error: cause.code }));
      snapshot[`${name}Process`] = value.stdout.trim();
    }
    snapshot.ownerFileExists = await stat(path.join(dataDir, "owner.json"))
      .then(() => true)
      .catch(() => false);
    if (observation.inspectorEndpoint) {
      snapshot.inspectorHttp = await fetch(
        observation.inspectorEndpoint + "/json/list",
        { headers: { Connection: "close" }, signal: AbortSignal.timeout(500) },
      )
        .then(async (response) => ({
          status: response.status,
          targets: (await response.json()).map((target) => ({
            type: target.type,
            hasDebuggerWebSocket: Boolean(target.webSocketDebuggerUrl),
          })),
        }))
        .catch((cause) => ({ error: cause.name }));
    }
  } catch (cause) {
    snapshot.collectionError = cause.message;
  }
  await writeFile(
    path.join(runDir, `native-${observation.entry.id}-quit-deadline.json`),
    scrub(JSON.stringify(snapshot, null, 2)) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  if (
    sampleQuitFailure &&
    child.exitCode === null &&
    child.signalCode === null &&
    processExists(child.pid)
  ) {
    const file = path.join(
      runDir,
      `native-${observation.entry.id}-quit-sample.txt`,
    );
    const sample = {
      onlyAfterRecordedFailure: true,
      appPid: child.pid,
      startedAt: Date.now(),
      collectionSeconds: 1,
      toolDeadlineMs: 15000,
    };
    observation.entry.quitFailureSample = sample;
    try {
      await execute(
        "/usr/bin/sample",
        [String(child.pid), "1", "1", "-file", file],
        { timeout: 15000, maxBuffer: 65536 },
      );
      const bytes = await readFile(file);
      Object.assign(sample, {
        status: "collected",
        file: path.basename(file),
        bytes: bytes.length,
        sha256: sha(bytes),
      });
    } catch (cause) {
      Object.assign(sample, {
        status: "unavailable",
        error: scrub(cause.message),
        stderr: scrub(cause.stderr ?? ""),
      });
    }
    sample.finishedAt = Date.now();
  }
}
async function bounded(promise, milliseconds, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error(`Bounded timeout: ${label}`)),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function guard(object, method, milliseconds) {
  const original = object[method].bind(object);
  object[method] = (...args) => {
    if (aborted && method !== "screenshot")
      throw Error("Fixture already aborted");
    return bounded(original(...args), milliseconds, method);
  };
}
function guardPage(value) {
  value.setDefaultTimeout(10000);
  value.setDefaultNavigationTimeout(15000);
  for (const method of ["evaluate", "screenshot"]) guard(value, method, 6000);
  guard(value, "close", 5000);
  return value;
}
async function stopOwned(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  nativeLifecycle.get(child)?.emit("failure-cleanup-signal-request", {
    pid: child.pid,
  });
  let group = false;
  try {
    const { stdout } = await execute(
      "/bin/ps",
      ["-p", String(child.pid), "-o", "pgid="],
      { timeout: 1000 },
    );
    group = Number(stdout.trim()) === child.pid;
  } catch {}
  try {
    if (group && process.platform !== "win32")
      process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {}
}
async function normalClose() {
  if (await page.locator(".save-status").count()) {
    await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
    await expect(page.locator(".save-detail")).toContainText("기기에 저장됨");
  }
  const child = desktop.process();
  const owner = JSON.parse(
    await readFile(path.join(dataDir, "owner.json"), "utf8"),
  );
  const closeEvent = once(child, "close"),
    started = performance.now(),
    alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        if (error.code === "ESRCH") return false;
        throw error;
      }
    };
  const observation = nativeLifecycle.get(child);
  if (observation) {
    observation.entry.normalCloseAttempt = {
      status: "running",
      startedAt: new Date().toISOString(),
      deadlineMs: 12000,
      existingCloseGuardMs: 12000,
    };
    observation.emit("normal-close-start", {
      ...observation.localState(),
      serverPid: owner.pid,
    });
  }
  const sampler = setInterval(
    () => observation?.emit("normal-close-state", observation.localState()),
    500,
  );
  let quitFailed = false;
  // Installed Playwright's public close invokes the app's normal app.quit,
  // closes its Node-inspector connection, then waits for actual process close.
  // Preserve the product's save/quit guards and one 12s deadline; no app.exit.
  try {
    await bounded(
      (async () => {
        const sdkClose = desktop.close().then(
          () => observation?.emit("public-sdk-close-resolved"),
          (error) => {
            observation?.emit("public-sdk-close-rejected", {
              error: scrub(error.message),
              note: "The existing close guard may reject at12s before the underlying SDK promise settles.",
            });
            throw error;
          },
        );
        const [[exitCode, signal]] = await Promise.all([closeEvent, sdkClose]);
        if (quitFailed) {
          observation?.emit("late-close-after-original-failure", {
            milliseconds: performance.now() - started,
            exitCode,
            signal,
          });
          return;
        }
        assert.equal(exitCode, 0);
        assert.equal(signal, null);
        assert.equal(alive(child.pid), false);
        assert.equal(alive(owner.pid), false);
        await assert.rejects(readFile(path.join(dataDir, "owner.json")), {
          code: "ENOENT",
        });
        if (quitFailed) return;
        (report.normalCloses ??= []).push({
          publicSdkClose: true,
          milliseconds: performance.now() - started,
          exitCode,
          signal,
          appGone: true,
          serverGone: true,
          ownerRecordRemoved: true,
        });
        if (observation) {
          observation.entry.normalCloseAttempt.status = "passed";
          observation.emit("normal-close-passed", observation.localState());
        }
      })(),
      12000,
      "native public SDK quit and owner cleanup",
    );
  } catch (error) {
    quitFailed = true;
    if (observation) {
      observation.entry.normalCloseAttempt.status = "failed";
      observation.entry.normalCloseAttempt.error = scrub(error.message);
      await bounded(
        persistQuitFailure(observation, child, owner, error),
        sampleQuitFailure ? 18000 : 2500,
        "save quit deadline diagnostics before cleanup",
      ).catch((cause) => {
        observation.entry.diagnosticError = cause.message;
      });
    }
    throw error;
  } finally {
    clearInterval(sampler);
  }
  desktop = undefined;
}
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex"),
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanEnv = (extra) => {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.startsWith("WA_") || key === "ELECTRON_RUN_AS_NODE")
      delete env[key];
  return { ...env, ...extra };
};
function scrub(value) {
  let text = String(value);
  for (const token of secrets)
    text = text.replaceAll(token, "[private-fixture]");
  return text;
}
async function eventually(check, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      if (await check()) return;
    } catch {}
    await pause(40);
  }
  throw Error("Timed out waiting for actual owner state");
}
async function request(route, token, method = "GET", body) {
  const response = await fetch(base + "/api" + route, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  const value = await response.json();
  assert(response.ok, value.code ?? "REQUEST_FAILED");
  return value;
}
async function cli(args, { user = a, code = 0, local = true, input } = {}) {
  if (aborted) throw Error("Fixture already aborted");
  const child = spawn(
    binary,
    [
      ...(local ? ["--local-owner", dataDir] : ["--server", base]),
      "--config",
      path.join(temporary, "cli.json"),
      ...args,
    ],
    {
      cwd: temporary,
      env: cleanEnv(user ? { WA_TOKEN: user.token } : {}),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  ownedChildren.add(child);
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (bytes) => (stdout += bytes));
  child.stderr.on("data", (bytes) => (stderr += bytes));
  child.stdin.end(input);
  let status;
  try {
    [status] = await bounded(once(child, "close"), 10000, "CLI process");
  } catch (error) {
    await stopOwned(child);
    throw error;
  }
  assert.equal(status, code, scrub(stdout || stderr));
  assert.equal(stderr, "", scrub(stderr));
  const value = JSON.parse(stdout);
  assert(
    ![...secrets].some((secret) => stdout.includes(secret)),
    "Credential echoed by CLI",
  );
  return value;
}
async function jsonFile(name, value) {
  const file = path.join(temporary, name);
  await writeFile(file, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  return file;
}
async function apply(
  id,
  operations,
  user = a,
  expectedRevision = null,
  key = randomUUID(),
  code = 0,
) {
  return cli(
    [
      "apply",
      "--canvas",
      id,
      "--input",
      await jsonFile(key + ".json", {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: key,
        expectedRevision,
        operations,
      }),
    ],
    { user, code },
  );
}
async function step(name, action) {
  if (Date.now() >= deadline) throw Error("Overall fixture deadline exceeded");
  const started = Date.now();
  const details = await bounded(
    action(),
    Math.min(45000, Math.max(1, deadline - Date.now())),
    name,
  );
  report.cases.push({
    name,
    result: "passed",
    milliseconds: Date.now() - started,
    ...(details ? { details } : {}),
  });
  console.log("PASS owner " + name);
  await appendFile(
    path.join(runDir, "progress.jsonl"),
    JSON.stringify(report.cases.at(-1)) + "\n",
    { mode: 0o600 },
  );
}
async function start() {
  desktop = await bounded(
    _electron.launch({
      executablePath: build.executable,
      args: [],
      env: cleanEnv({
        WA_DESKTOP_TEST_MODE: "1",
        WA_DESKTOP_TEST_PROFILE: profile,
      }),
      timeout: 30000,
    }),
    30000,
    "Electron launch",
  );
  const child = desktop.process();
  ownedChildren.add(child);
  await observeNativeLifecycle(desktop, child);
  guard(desktop, "evaluate", 20000);
  guard(desktop, "close", 12000);
  page = guardPage(
    await bounded(desktop.firstWindow(), 10000, "First native window"),
  );
  await page.waitForURL((url) =>
    /^http:\/\/127\.0\.0\.1:\d+\//.test(url.toString()),
  );
  base = new URL(page.url()).origin;
  await eventually(async () => {
    const record = JSON.parse(
      await readFile(path.join(dataDir, "owner.json"), "utf8"),
    );
    return record.endpoint === base && record.mode === "parent-managed";
  });
}
try {
  await step(
    "native desktop publishes private live owner; CLI instance handshake never grants account access",
    async () => {
      await start();
      const performanceObserver = await bounded(
        page.evaluate(
          () =>
            new Promise((resolve, reject) => {
              const marker = `wa-owner-performance-${crypto.randomUUID()}`;
              let observer,
                finished = false;
              const finish = (error, entry) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                observer?.disconnect();
                performance.clearMarks(marker);
                if (error) reject(error);
                else
                  resolve({
                    marker,
                    observedName: entry.name,
                    entryType: entry.entryType,
                    startTime: entry.startTime,
                    duration: entry.duration,
                    disconnectCalled: true,
                    ownMarkCleared:
                      performance.getEntriesByName(marker, "mark").length === 0,
                  });
              };
              // Cleanup runs inside the public renderer API before the outer2s bound.
              const timer = setTimeout(
                () =>
                  finish(Error("PerformanceObserver mark was not delivered")),
                1500,
              );
              try {
                if (typeof PerformanceObserver !== "function")
                  throw Error("Public PerformanceObserver is unavailable");
                observer = new PerformanceObserver((list) => {
                  const entries = list.getEntriesByName(marker, "mark");
                  if (entries.length === 1) finish(null, entries[0]);
                });
                observer.observe({ entryTypes: ["mark"] });
                performance.mark(marker);
              } catch (error) {
                finish(error);
              }
            }),
        ),
        2000,
        "public PerformanceObserver actual mark delivery",
      );
      assert.equal(
        performanceObserver.observedName,
        performanceObserver.marker,
      );
      assert.equal(performanceObserver.entryType, "mark");
      assert(Number.isFinite(performanceObserver.startTime));
      assert.equal(performanceObserver.disconnectCalled, true);
      assert.equal(performanceObserver.ownMarkCleared, true);
      const record = JSON.parse(
        await readFile(path.join(dataDir, "owner.json"), "utf8"),
      );
      assert.equal(
        (await stat(path.join(dataDir, "owner.json"))).mode & 0o777,
        0o600,
      );
      const status = await cli(["owner", "status", "--data-dir", dataDir], {
        user: null,
        local: false,
      });
      assert.equal(status.result.mode, "parent-managed");
      assert.equal(status.result.instanceId, record.instanceId);
      assert.equal(status.result.databaseOpenedByCLI, false);
      const publicInfo = await request("/owner");
      assert(!JSON.stringify(publicInfo).includes(dataDir));
      assert(!("pid" in publicInfo));
      const denied = await cli(["project", "list"], { user: null, code: 3 });
      assert.equal(denied.ok, false);
      return {
        performanceObserver,
        instanceVerified: true,
        ownerFileMode: "0600",
        authenticationBypass: false,
        publicLocalPathOrPID: false,
      };
    },
  );
  await step(
    "project and multiple canvas CRUD use same ACL from CLI and live native/second GUI",
    async () => {
      const register = async (name) => {
        const password = "Owner-" + randomUUID();
        secrets.add(password);
        const value = await request("/register", null, "POST", {
          name,
          email: `owner-${randomUUID()}@example.test`,
          password,
        });
        secrets.add(value.token);
        passwords.set(value.user.id, password);
        return value;
      };
      a = await register("Owner Alice");
      b = await register("Owner Bob");
      project = (await cli(["project", "create", "--title", "저장 owner 검증"]))
        .result.project;
      await cli([
        "project",
        "member",
        project.id,
        "--email",
        b.user.email,
        "--role",
        "editor",
      ]);
      canvas = (
        await cli([
          "canvas",
          "create",
          "--project",
          project.id,
          "--title",
          "열린 문서",
        ])
      ).result.canvas;
      closed = (
        await cli([
          "canvas",
          "create",
          "--project",
          project.id,
          "--title",
          "닫힌 문서",
        ])
      ).result.canvas;
      const extra = (
        await cli([
          "canvas",
          "create",
          "--project",
          project.id,
          "--title",
          "삭제 fixture",
        ])
      ).result.canvas;
      await cli([
        "canvas",
        "rename",
        closed.id,
        "--title",
        "닫힌 문서의 실제 경합",
      ]);
      await cli(["canvas", "delete", extra.id]);
      assert.equal(
        (await cli(["canvas", "list", "--project", project.id])).result.canvases
          .length,
        2,
      );
      await cli([
        "project",
        "rename",
        project.id,
        "--title",
        "공통 owner·권한",
      ]);
      await page.evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        a,
      );
      await page.goto(base + "/#canvas=" + canvas.id);
      await page.reload();
      browserServer = await bounded(
        chromium.launchServer({ headless: true }),
        15000,
        "Observer browser launch",
      );
      ownedChildren.add(browserServer.process());
      browser = await chromium.connect(browserServer.wsEndpoint());
      peer = guardPage(await browser.newPage());
      await peer.goto(base);
      await peer.evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        b,
      );
      await peer.goto(base + "/#canvas=" + canvas.id);
      await peer.reload();
      for (const p of [page, peer])
        await expect(p.locator(".save-status")).toContainText("서버에 저장됨");
      await apply(canvas.id, [
        {
          type: "create",
          object: {
            id: "shared",
            kind: "sticky",
            title: "owner 공통 경로",
            text: "실제 CLI 전달",
            x: 50,
            y: 50,
            width: 300,
            height: 180,
          },
        },
      ]);
      for (const p of [page, peer])
        await expect(p.locator('[data-object-id="shared"]')).toContainText(
          "실제 CLI 전달",
        );
      await page.screenshot({
        path: path.join(runDir, "owner-native-and-cli.png"),
      });
      return {
        multipleCanvases: 2,
        deletedCanvas: true,
        projectRename: true,
        independentGuiUsers: 2,
        actualCliMutationReflected: true,
      };
    },
  );
  await step(
    "closed canvas stays under same directory owner; two real CLI writers converge and stale CAS fails",
    async () => {
      await page
        .getByRole("button", { name: "문서함으로", exact: true })
        .click();
      await peer.close();
      await eventually(
        async () => (await request("/owner")).websocketConnections === 0,
      );
      const ownerBefore = await request("/owner");
      await apply(closed.id, [
        {
          type: "create",
          object: {
            id: "closed-shared",
            kind: "markdown",
            title: "닫힌 문서 원본",
            text: "baseline",
            x: 0,
            y: 0,
            width: 300,
            height: 180,
          },
        },
      ]);
      const results = await Promise.all([
        apply(
          closed.id,
          [
            { type: "patch", id: "closed-shared", changes: { x: 111 } },
            {
              type: "create",
              object: {
                id: "alice-cli",
                kind: "sticky",
                title: "독립 CLI A",
                text: "A",
                x: 50,
                y: 50,
                width: 200,
                height: 120,
              },
            },
          ],
          a,
        ),
        apply(
          closed.id,
          [
            { type: "patch", id: "closed-shared", changes: { y: 222 } },
            {
              type: "create",
              object: {
                id: "bob-cli",
                kind: "sticky",
                title: "독립 CLI B",
                text: "B",
                x: 300,
                y: 50,
                width: 200,
                height: 120,
              },
            },
          ],
          b,
        ),
      ]);
      assert.notEqual(results[0].result.revision, results[1].result.revision);
      const state = (await cli(["canvas", "show", closed.id])).result,
        object = state.objects.find((o) => o.id === "closed-shared");
      assert.equal(object.x, 111);
      assert.equal(object.y, 222);
      assert.equal(state.objects.length, 3);
      const history = (await cli(["canvas", "history", closed.id])).result;
      assert(JSON.stringify(history).includes(a.user.id));
      assert(JSON.stringify(history).includes(b.user.id));
      const old = state.revision;
      await apply(
        closed.id,
        [
          {
            type: "patch",
            id: "closed-shared",
            changes: { title: "CAS owner" },
          },
        ],
        a,
        old,
      );
      const stale = await apply(
        closed.id,
        [{ type: "delete", id: "closed-shared" }],
        b,
        old,
        randomUUID(),
        4,
      );
      assert.equal(stale.ok, false);
      assert.equal(
        (await request("/owner")).instanceId,
        ownerBefore.instanceId,
      );
      return {
        activeWebsocketConnections: 0,
        closedCanvasOwned: true,
        independentCliWriters: 2,
        distinctFieldsPreserved: true,
        actorsInHistory: true,
        staleCASRejected: true,
      };
    },
  );
  await step(
    "another server same data directory cannot replace owner or touch closed documents",
    async () => {
      const record = await readFile(path.join(dataDir, "owner.json"));
      const competing = spawn(
        serverBinary,
        [
          "--bind",
          "127.0.0.1:0",
          "--data-dir",
          dataDir,
          "--web-dir",
          path.join(resources, "web"),
        ],
        { env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] },
      );
      let output = "";
      competing.stdout.on("data", (b) => (output += b));
      competing.stderr.on("data", (b) => (output += b));
      const [code] = await once(competing, "close");
      assert.notEqual(code, 0);
      assert.match(output, /DOCUMENT_BUSY/);
      assert.deepEqual(
        await readFile(path.join(dataDir, "owner.json")),
        record,
      );
      return { secondServerRejected: true, existingOwnerRecordUnchanged: true };
    },
  );
  await step(
    "headless/server/gui-target capabilities verify actual private JSON files; no imaginary CLI renderer",
    async () => {
      for (const environment of ["headless", "server", "gui"]) {
        const directory = path.join(temporary, "output-" + environment),
          result = (
            await cli(
              [
                "capabilities",
                "--environment",
                environment,
                "--canvas",
                closed.id,
                "--verify-output",
                directory,
              ],
              { local: environment !== "server" },
            )
          ).result;
        assert.equal(result.outputs.cliRender.supported, false);
        assert.equal(result.outputs.guiExports.guiPresenceVerifiedByCLI, false);
        assert.equal(result.verifiedOutputs[0].crdtStateVerified, true);
        const bytes = await readFile(path.join(directory, "document.wa.json")),
          value = JSON.parse(bytes);
        assert.equal(value.canvasId, closed.id);
        assert.equal(value.objects.length, 3);
        assert.equal(sha(bytes), result.verifiedOutputs[0].sha256);
        assert.equal(
          (await stat(path.join(directory, "document.wa.json"))).mode & 0o777,
          0o600,
        );
        await writeFile(
          path.join(runDir, `capabilities-${environment}.json`),
          JSON.stringify(
            {
              ...result,
              verifiedOutputs: result.verifiedOutputs.map((f) => ({
                ...f,
                path: path.basename(f.path),
              })),
              reportFile: {
                ...result.reportFile,
                path: path.basename(result.reportFile.path),
              },
            },
            null,
            2,
          ),
          { flag: "wx", mode: 0o600 },
        );
      }
      return {
        requestedEnvironments: ["headless", "server", "gui"],
        actualDocumentOutputs: 3,
        crdtMatchesObjects: true,
        fileModes: "0600",
        headlessDomRenderer: false,
        guiPresenceNotAssumed: true,
      };
    },
  );
  await step(
    "permission revocation applies equally to local discovery and configured server endpoint",
    async () => {
      await cli([
        "project",
        "member",
        project.id,
        "--email",
        b.user.email,
        "--role",
        "viewer",
      ]);
      for (const local of [true, false]) {
        const input = await jsonFile("denied-" + local + ".json", {
          title: "must not change",
        });
        const result = await cli(
          [
            "object",
            "patch",
            "closed-shared",
            "--canvas",
            closed.id,
            "--input",
            input,
          ],
          { user: b, code: 3, local },
        );
        assert.equal(result.ok, false);
      }
      assert.equal(
        (await cli(["canvas", "show", closed.id])).result.objects.find(
          (o) => o.id === "closed-shared",
        ).title,
        "CAS owner",
      );
      return { viewerWriteDeniedThroughBothDeliveries: true };
    },
  );
  await step(
    "killed owner leaves stale descriptor but CLI refuses offline direct writes; native supervisor recovers same document",
    async () => {
      const record = JSON.parse(
        await readFile(path.join(dataDir, "owner.json"), "utf8"),
      );
      const guiReload = page.waitForEvent("framenavigated", {
        predicate: (frame) =>
          frame === page.mainFrame() && frame.url() === base + "/",
        timeout: 20000,
      });
      process.kill(record.pid, "SIGKILL");
      const denied = await apply(
        closed.id,
        [
          {
            type: "create",
            object: {
              id: "offline-not-written",
              kind: "sticky",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              title: "must not be written offline",
            },
          },
        ],
        a,
        null,
        randomUUID(),
        5,
      );
      assert(
        ["OWNER_NOT_RUNNING", "OWNER_UNREACHABLE"].includes(denied.error.code),
      );
      await eventually(async () => {
        const current = JSON.parse(
          await readFile(path.join(dataDir, "owner.json"), "utf8"),
        );
        return (
          current.instanceId !== record.instanceId &&
          (await request("/owner")).instanceId === current.instanceId
        );
      });
      const current = (await cli(["canvas", "show", closed.id])).result;
      assert.equal(current.objects.length, 3);
      await guiReload;
      await page.waitForLoadState("load");
      await expect(
        page.getByRole("region", { name: "문서함", exact: true }),
      ).toBeVisible();
      return {
        staleRecordNotTrusted: true,
        offlineWrites: false,
        sameOrigin:
          JSON.parse(await readFile(path.join(dataDir, "owner.json"), "utf8"))
            .endpoint === base,
        newInstance: true,
        closedDocumentRecovered: true,
      };
    },
  );
  await step(
    "actual GUI exports HTML and PNG on same owner; CLI reports renderer limitation correctly",
    async () => {
      await page.goto(base + "/#canvas=" + closed.id);
      await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
      await page
        .getByRole("button", { name: "가져오기/내보내기", exact: true })
        .click();
      const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
      for (const format of ["html", "png"]) {
        await panel
          .getByLabel("출력 형식", { exact: true })
          .selectOption(format);
        const output = path.join(runDir, "gui-owner-export." + format);
        const pending = desktop.evaluate(
          ({ BrowserWindow }, destination) =>
            new Promise((resolve, reject) => {
              const window = BrowserWindow.getAllWindows().find((w) =>
                w.webContents.getURL().startsWith("http://127.0.0.1:"),
              );
              if (!window) {
                reject(Error("Actual app window not found"));
                return;
              }
              const session = window.webContents.session;
              const listener = (_event, item) => {
                clearTimeout(timer);
                item.setSavePath(destination);
                item.once("done", (_e, state) =>
                  state === "completed"
                    ? resolve({
                        bytes: item.getReceivedBytes(),
                        mime: item.getMimeType(),
                        filename: item.getFilename(),
                      })
                    : reject(Error("Native download " + state)),
                );
              };
              const timer = setTimeout(() => {
                session.removeListener("will-download", listener);
                reject(Error("Native download was not emitted"));
              }, 15000);
              session.once("will-download", listener);
            }),
          output,
        );
        await panel
          .getByRole("button", { name: "파일 내보내기", exact: true })
          .click();
        const download = await pending;
        const bytes = await readFile(output);
        assert.equal(download.bytes, bytes.length);
        if (format === "png") {
          assert.equal(
            bytes.subarray(0, 8).toString("hex"),
            "89504e470d0a1a0a",
          );
          assert(bytes.readUInt32BE(16) > 200);
          assert(bytes.readUInt32BE(20) > 100);
        } else {
          assert(bytes.toString().includes("CAS owner"));
          assert(bytes.toString().includes("script-src"));
        }
        assert(![...secrets].some((s) => bytes.includes(Buffer.from(s))));
      }
      return {
        actualGuiFormats: ["html", "png"],
        pngMagicAndDimensions: true,
        htmlContainsActualDocument: true,
      };
    },
  );
  await step(
    "native parent death releases storage lock and record; explicit restart preserves server session and canvas",
    async () => {
      await page
        .getByRole("button", { name: "입출력 닫기", exact: true })
        .click();
      const original = base;
      desktop.process().kill("SIGKILL");
      desktop = undefined;
      await eventually(async () => {
        try {
          await request("/owner");
          return false;
        } catch {
          return true;
        }
      }, 10000);
      await cli(["project", "list"], { code: 5 });
      await start();
      assert.equal(base, original);
      assert.equal(
        (await cli(["canvas", "show", closed.id])).result.objects.length,
        3,
      );
      return {
        parentStdinEOF: true,
        ownerLockReacquired: true,
        endpointStable: true,
        serverSessionAndDocumentPreserved: true,
        abruptDeathUiCredentialCacheNotAssumed: true,
      };
    },
  );
  await step(
    "normal desktop restart automatically restores last canvas with its authenticated device preference",
    async () => {
      const login = page.getByRole("button", { name: "로그인", exact: true });
      if (await login.isVisible()) {
        await page.getByLabel("이메일", { exact: true }).fill(a.user.email);
        await page
          .getByLabel("비밀번호", { exact: true })
          .fill(passwords.get(a.user.id));
        await login.click();
        await expect(
          page.getByRole("button", { name: "문서함", exact: true }),
        ).toBeVisible();
        const token = await page.evaluate(
          () => JSON.parse(localStorage.getItem("workanything.auth.v1")).token,
        );
        secrets.add(token);
        a.token = token;
      }
      await page.goto(base + "/#canvas=" + closed.id);
      await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
      const origin = base;
      await normalClose();
      await eventually(async () => {
        try {
          await request("/owner");
          return false;
        } catch {
          return true;
        }
      });
      await start();
      assert.equal(base, origin);
      await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
      await expect(
        page.locator('[data-object-id="closed-shared"]'),
      ).toContainText("CAS owner");
      await page.screenshot({
        path: path.join(runDir, "owner-last-canvas-restored.png"),
      });
      return {
        normalRestartLastCanvasRestored: true,
        actualGuiReauthenticationIfNeeded: true,
        serverAndUserScopedPreference: true,
      };
    },
  );
  await step(
    "explicit dashboard choice survives native restart without forgetting cached canvas",
    async () => {
      await page
        .getByRole("button", { name: "문서함으로", exact: true })
        .click();
      await expect(
        page.getByRole("region", { name: "문서함", exact: true }),
      ).toBeVisible();
      const origin = base;
      await normalClose();
      await eventually(async () => {
        try {
          await request("/owner");
          return false;
        } catch {
          return true;
        }
      });
      await start();
      assert.equal(base, origin);
      await expect(
        page.getByRole("region", { name: "문서함", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".save-status")).toHaveCount(0);
      const saved = await page.evaluate(
        (userId) => ({
          key: `workanything.landing.v1.${encodeURIComponent(location.origin)}.${encodeURIComponent(userId)}`,
          entries: Object.entries(localStorage).filter(([k]) =>
            k.startsWith("workanything.landing.v1."),
          ),
        }),
        a.user.id,
      );
      assert(
        saved.entries.some(
          ([key, value]) => key === saved.key && value === '"dashboard"',
        ),
      );
      await page.screenshot({
        path: path.join(runDir, "owner-explicit-dashboard-restored.png"),
      });
      return {
        explicitDashboardRestored: true,
        serverAndUserScopedKey: true,
        cachedCanvasStillReadable:
          (await cli(["canvas", "show", closed.id])).result.id === closed.id,
      };
    },
  );
  report.status = "passed";
} catch (error) {
  aborted = true;
  report.status = "failed";
  report.error = scrub(error.message);
  process.exitCode = 1;
  console.error("FAIL owner " + report.error);
  if (page && !page.isClosed())
    await bounded(
      page.screenshot({ path: path.join(runDir, "owner-failure.png") }),
      3000,
      "failure screenshot",
    ).catch(() => {});
} finally {
  aborted = true;
  if (browser)
    await bounded(browser.close(), 3000, "observer cleanup").catch(() => {});
  // Cleanup never waits for a native modal or a hung Electron RPC.
  for (const child of ownedChildren) await stopOwned(child);
  await bounded(
    Promise.all(
      [...ownedChildren].map((child) =>
        child.exitCode === null && child.signalCode === null
          ? once(child, "close").catch(() => {})
          : Promise.resolve(),
      ),
    ),
    3000,
    "owned process exit",
  ).catch(() => {});
  if (browserServer)
    await bounded(browserServer.close(), 2000, "observer server cleanup").catch(
      () => {},
    );
  report.cleanup = {
    bounded: true,
    trackedChildren: [...ownedChildren].length,
    remaining: [...ownedChildren]
      .filter((child) => child.exitCode === null && child.signalCode === null)
      .map((child) => child.pid),
  };
  // Inspect only this unique disposable profile; never enumerate or terminate other app instances.
  try {
    let found = [];
    try {
      const { stdout } = await execute(
        "/usr/bin/pgrep",
        ["-f", temporary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")],
        { timeout: 1000 },
      );
      found = stdout.trim().split(/\s+/).map(Number).filter(Number.isInteger);
    } catch (error) {
      if (error.code !== 1) throw error;
    }
    for (const pid of found) {
      const { stdout } = await execute(
        "/bin/ps",
        ["-p", String(pid), "-o", "command="],
        { timeout: 1000 },
      ).catch(() => ({ stdout: "" }));
      if (stdout.includes(temporary) && stdout.includes(build.appPath)) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
    report.cleanup.profileProcessesTerminated = found.length;
  } catch (error) {
    report.cleanup.profileCleanupUnconfirmed = true;
    report.cleanup.error = scrub(error.message);
    report.status = "failed";
    process.exitCode = 1;
  }
  if (
    !report.cleanup.remaining.length &&
    !report.cleanup.profileCleanupUnconfirmed
  ) {
    try {
      await bounded(
        rm(temporary, { recursive: true, force: true }),
        3000,
        "private fixture removal",
      );
      report.cleanup.privateFixtureRemoved = true;
    } catch (error) {
      report.status = "failed";
      report.cleanup.error = scrub(error.message);
      process.exitCode = 1;
    }
  } else {
    report.status = "failed";
    report.cleanup.privateFixturePreserved = true;
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  report.testSha256 = sha(await readFile(fileURLToPath(import.meta.url)));
  await writeFile(
    path.join(runDir, "owner.json"),
    scrub(JSON.stringify(report, null, 2)) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "Evidence: " + path.relative(root, path.join(runDir, "owner.json")),
  );
}
