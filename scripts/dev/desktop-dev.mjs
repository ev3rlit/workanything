#!/usr/bin/env node
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createServer as createTcpServer } from "node:net";
import { createServer } from "vite";
import { buildSolstice } from "./solstice-build.mjs";
import {
  superviseDesktop,
  watchDesktopSources,
} from "./desktop-supervisor.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const templates = process.argv[2] === "templates";
const demo = templates || process.argv[2] === "solstice";
const demoName = templates ? "canvas-templates" : "solstice";
// Keep already edited Metal demo files and their profile available.
const demoDir = path.join(
  root,
  ".analysis",
  demoName,
  templates ? "demo-three" : "demo",
);
const project = path.join(demoDir, templates ? "Studio.wa" : "천문항.wa");
if (demo) {
  if (!templates && process.platform !== "darwin")
    throw Error("천문항 실시간 탐색에는 macOS와 Metal이 필요합니다.");
  await mkdir(demoDir, { recursive: true, mode: 0o700 });
  try {
    await copyFile(
      path.join(
        root,
        "examples",
        demoName,
        templates ? "Templates.wa" : "Solstice.wa",
      ),
      project,
      constants.COPYFILE_EXCL,
    );
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  console.log((templates ? "직군별 캔버스" : "천문항") + " 예제 · " + project);
}
const port = Number(process.env.WA_DEV_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("WA_DEV_PORT는 1~65535 포트 번호여야 합니다.");

let vite,
  supervisor,
  stopSourceWatch,
  stoppingTask,
  stopping = false;
const cancellation = new AbortController();
function availablePort(candidate) {
  return new Promise((resolve, reject) => {
    const probe = createTcpServer();
    probe.once("error", (error) => {
      if (error.code === "EADDRINUSE" && candidate < 65535)
        resolve(availablePort(candidate + 1));
      else reject(error);
    });
    probe.listen(candidate, "127.0.0.1", () => {
      probe.close((error) => (error ? reject(error) : resolve(candidate)));
    });
  });
}
function launch(binary, args, options = {}) {
  const processChild = spawn(binary, args, {
    cwd: root,
    shell: false,
    ...options,
  });
  const completion = new Promise((resolve, reject) => {
    processChild.once("error", reject);
    processChild.once("close", (code, signal) => resolve({ code, signal }));
  });
  // Startup cancellation must never leave an unobserved spawn error.
  void completion.catch(() => {});
  return { child: processChild, completion };
}
function stop() {
  if (stoppingTask) return stoppingTask;
  stopping = true;
  cancellation.abort();
  stoppingTask = (async () => {
    await stopSourceWatch?.().catch((error) =>
      console.error(`Electron 소스 감시 종료 실패: ${error.message}`),
    );
    // Keep Vite alive while an ordinary save/quit confirmation is pending.
    await supervisor?.stop();
    await vite?.close();
  })();
  return stoppingTask;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void stop();
  });

try {
  console.log("Rust 서버·CLI 증분 빌드 (debug)…");
  const build = launch(
    "cargo",
    ["build", "--locked", "-p", "wa-server", "-p", "wa-cli"],
    {
      stdio: "inherit",
      signal: cancellation.signal,
    },
  );
  const result = await build.completion;
  if (stopping) process.exitCode = 0;
  else if (result.code !== 0)
    throw new Error(`Rust 빌드 실패 (${result.code ?? result.signal})`);
  else {
    if (!templates) buildSolstice();
    const selectedPort =
      process.env.WA_DEV_PORT === undefined ? await availablePort(port) : port;
    vite = await createServer({
      root: path.join(root, "apps/web"),
      configFile: path.join(root, "apps/web/vite.config.ts"),
      mode: "development",
      server: {
        host: "127.0.0.1",
        port: selectedPort,
        strictPort: true,
        hmr: { host: "127.0.0.1", port: selectedPort, protocol: "ws" },
      },
    });
    if (!stopping) await vite.listen();
    if (!stopping) {
      const address = vite.httpServer?.address();
      if (!address || typeof address === "string")
        throw new Error("Vite 개발 서버의 실제 포트를 확인할 수 없습니다.");
      const env = {
        ...process.env,
        WA_DESKTOP_DEV_URL: `http://127.0.0.1:${address.port}`,
        WA_DESKTOP_DEV_SUPERVISED: "1",
        ...(demo
          ? { WA_DESKTOP_DEV_PROFILE: path.join(demoDir, "profile") }
          : {}),
      };
      delete env.ELECTRON_RUN_AS_NODE;
      stopSourceWatch = await watchDesktopSources(
        vite.watcher,
        path.join(root, "apps/desktop"),
        () => supervisor?.restart(),
        {
          onError: (error) =>
            console.error(`Electron 소스 감시 실패: ${error.message}`),
        },
      );
      if (stopping) await stopSourceWatch();
      else
        supervisor = superviseDesktop({
          launch: () =>
            launch(
              require("electron"),
              [path.join(root, "apps/desktop"), ...(demo ? [project] : [])],
              {
                env,
                stdio: ["pipe", "inherit", "inherit"],
                detached: process.platform !== "win32",
              },
            ),
          onRestart: () =>
            console.log(
              "Electron 소스 변경 · 저장/종료를 기다린 뒤 같은 프로필로 다시 엽니다.",
            ),
        });
      console.log(
        `WorkAnything Dev · React 즉시 반영 · Vite ${env.WA_DESKTOP_DEV_URL}`,
      );
      console.log(
        `개발 데이터: ${env.WA_DESKTOP_DEV_PROFILE || path.join(root, ".analysis/desktop-dev/profile")}`,
      );
      console.log(
        "앱을 닫거나 Ctrl+C로 종료합니다. Electron 소스는 저장 후 자동 재시작하며 Rust 변경은 task desktop:dev를 다시 실행하세요.",
      );
      const result = await supervisor?.completion;
      if (!stopping && result?.code !== 0)
        throw new Error(`Electron 종료 (${result.code ?? result.signal})`);
    }
  }
} catch (error) {
  if (!stopping) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  await stop();
  // A signal may arrive while Vite is still starting.
  await vite?.close();
}
