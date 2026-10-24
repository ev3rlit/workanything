#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const port = Number(process.env.WA_DEV_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("WA_DEV_PORT는 1~65535 포트 번호여야 합니다.");

let vite,
  child,
  closed,
  stoppingTask,
  stopping = false;
const cancellation = new AbortController();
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
    if (child && child.exitCode === null && child.signalCode === null) {
      // Keep Vite alive until the normal save/quit flow finishes. A pending
      // save confirmation must not turn into a timed forced termination.
      child.stdin.end();
      await closed.catch(() => {});
    }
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
    vite = await createServer({
      root: path.join(root, "apps/web"),
      configFile: path.join(root, "apps/web/vite.config.ts"),
      mode: "development",
      server: {
        host: "127.0.0.1",
        port,
        strictPort: true,
        hmr: { host: "127.0.0.1", port, protocol: "ws" },
      },
    });
    if (!stopping) await vite.listen();
    if (!stopping) {
      const env = {
        ...process.env,
        WA_DESKTOP_DEV_URL: `http://127.0.0.1:${port}`,
        WA_DESKTOP_DEV_SUPERVISED: "1",
      };
      delete env.ELECTRON_RUN_AS_NODE;
      const electron = launch(
        require("electron"),
        [path.join(root, "apps/desktop")],
        {
          env,
          stdio: ["pipe", "inherit", "inherit"],
          detached: process.platform !== "win32",
        },
      );
      child = electron.child;
      closed = electron.completion;
      child.stdin.on("error", () => {});
      console.log(
        `WorkAnything Dev · React 즉시 반영 · Vite ${env.WA_DESKTOP_DEV_URL}`,
      );
      console.log(
        `개발 데이터: ${env.WA_DESKTOP_DEV_PROFILE || path.join(root, ".analysis/desktop-dev/profile")}`,
      );
      console.log(
        "앱을 닫거나 Ctrl+C로 종료합니다. Rust·Electron 변경은 task desktop:dev를 다시 실행하세요.",
      );
      const result = await closed;
      if (!stopping && result.code !== 0)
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
