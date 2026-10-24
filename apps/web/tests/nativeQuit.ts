import type { ElectronApplication } from "@playwright/test";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
const execute = promisify(execFile);
async function bounded<T>(work: Promise<T>, ms: number, stage: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${stage}: ${ms}ms deadline`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
/** Exercise real before-quit/save/child shutdown and separately observe SDK transport cleanup. */
export async function quitNative(
  app: ElectronApplication,
  options: {
    onDiagnostic?: (value: unknown) => Promise<void>;
    strategy?: "direct" | "sdk";
    samplePath?: string;
  } = {},
): Promise<void> {
  const child = app.process();
  if (child.exitCode !== null || child.signalCode !== null) return;
  const started = performance.now(),
    events: { event: string; elapsedMs: number; detail?: unknown }[] = [];
  const mark = (event: string, detail?: unknown) =>
    events.push({ event, elapsedMs: performance.now() - started, detail });
  const exited = () =>
    mark("child-exit", {
      exitCode: child.exitCode,
      signalCode: child.signalCode,
    });
  const onClosed = () => mark("child-close");
  let line = "";
  const stdout = (bytes: Buffer) => {
    line += bytes.toString();
    let end: number;
    while ((end = line.indexOf("\n")) >= 0) {
      const value = line.slice(0, end);
      line = line.slice(end + 1);
      const prefix = "[wa-quit-probe]";
      if (value.startsWith(prefix))
        try {
          mark("main", JSON.parse(value.slice(prefix.length)));
        } catch {}
    }
    if (line.length > 8192) line = line.slice(-8192);
  };
  child.on("exit", exited);
  child.on("close", onClosed);
  child.stdout?.on("data", stdout);
  const closed = once(child, "close"); // Register before requesting quit; fast exits must not be missed.
  void closed.catch(() => {});
  let failure: unknown;
  try {
    const page = app
      .context()
      .pages()
      .find((page) => page.url().startsWith("http"));
    if (page && (await page.locator(".save-status").count())) {
      await bounded(
        page.waitForFunction(
          () =>
            document
              .querySelector(".save-status")
              ?.textContent?.includes("서버에 저장됨") &&
            document
              .querySelector(".save-detail")
              ?.textContent?.includes("기기에 저장됨"),
        ),
        8000,
        "native durable save before quit",
      );
      mark("durable-save", await page.locator(".save-status").textContent());
    }
    await bounded(
      app.evaluate(({ app, BrowserWindow }) => {
        const log = (event: string) =>
          console.log(
            "[wa-quit-probe]" +
              JSON.stringify({
                event,
                at: Date.now(),
                windows: BrowserWindow.getAllWindows().length,
              }),
          );
        app.prependListener("before-quit", () => log("before-quit"));
        app.on("will-quit", () => log("will-quit"));
        app.on("quit", () => log("quit"));
      }),
      2000,
      "install native quit diagnostics",
    );
    mark("request");
    if (options.strategy === "sdk") {
      // 1.64.1's supported custom close handler invokes app.quit(), closes its
      // own Node-inspector transport, then awaits the application process.
      await bounded(
        app.close(),
        12000,
        "supported SDK app.quit/transport close",
      );
      mark("sdk-close-complete");
    } else
      await bounded(
        app.evaluate(({ app }) => {
          setImmediate(() => app.quit());
          return true;
        }),
        3000,
        "native app.quit request",
      );
    await bounded(closed, 12000, "native owned process exit");
  } catch (error) {
    failure = error;
    mark("failure", error instanceof Error ? error.message : String(error));
    mark("child-state", {
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      killed: child.killed,
    });
    if (
      process.platform === "darwin" &&
      options.samplePath &&
      child.exitCode === null &&
      child.signalCode === null
    ) {
      try {
        await execute(
          "/usr/bin/sample",
          [String(child.pid), "1", "1", "-file", options.samplePath],
          { timeout: 4000, maxBuffer: 256 * 1024 },
        );
        mark("owned-stack-sampled");
      } catch (error) {
        mark(
          "owned-stack-sample-unavailable",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    try {
      const { stdout: status } = await execute(
        "/bin/ps",
        ["-p", String(child.pid), "-o", "pid=,stat=,etime=,comm="],
        { timeout: 1000 },
      );
      mark("owned-pid", status.trim());
    } catch {
      mark("owned-pid-absent");
    }
    try {
      mark(
        "main-state",
        await bounded(
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((window) => ({
              destroyed: window.isDestroyed(),
              visible: window.isVisible(),
              loading: window.webContents.isLoading(),
            })),
          ),
          1000,
          "native quit diagnostic ping",
        ),
      );
    } catch {
      mark("main-not-responsive-or-exited");
    }
    // Failure cleanup is limited to the child spawned by this fixture and its verified own group.
    let ownsGroup = false;
    if (process.platform !== "win32") {
      try {
        const { stdout } = await execute(
          "/bin/ps",
          ["-p", String(child.pid), "-o", "pgid="],
          { timeout: 1000 },
        );
        ownsGroup = Number(stdout.trim()) === child.pid;
      } catch {}
    }
    if (child.exitCode === null && child.signalCode === null) {
      try {
        if (ownsGroup) process.kill(-child.pid!, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {}
    }
    await bounded(closed, 2000, "native cleanup").catch(() => {});
    throw error;
  } finally {
    child.off("exit", exited);
    child.off("close", onClosed);
    child.stdout?.off("data", stdout);
    await options.onDiagnostic?.({
      status: failure ? "failed" : "passed",
      elapsedMs: performance.now() - started,
      events,
      final: { exitCode: child.exitCode, signalCode: child.signalCode },
      strategy: options.strategy ?? "direct",
      scope:
        "Actual app.quit with durable-save precondition. Child exit and stdio-close are distinct; only the spawned child/verified group is cleaned on failure.",
    });
  }
}
