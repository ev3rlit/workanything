import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** EOF uses Electron's ordinary save/quit flow. Never overlap or force a child. */
export function superviseDesktop({ launch, onRestart = () => {} }) {
  let current,
    requested = 0,
    stopping = false,
    finished = false;
  const closeCurrent = () => {
    if (!current || current.closing) return;
    current.closing = true;
    try {
      current.child.stdin.end();
    } catch {
      // The child may have exited between the request and the EOF write.
    }
  };
  const completion = (async () => {
    try {
      for (;;) {
        const generation = requested;
        current = { ...launch(), closing: false };
        current.child.stdin.on("error", () => {});
        let result;
        try {
          result = await current.completion;
        } finally {
          current = undefined;
        }
        if (stopping || requested === generation) return result;
      }
    } finally {
      finished = true;
    }
  })();
  void completion.catch(() => {});
  return {
    completion,
    restart() {
      if (stopping || finished) return false;
      requested++;
      if (current && !current.closing) onRestart();
      closeCurrent();
      return true;
    },
    async stop() {
      stopping = true;
      closeCurrent();
      await completion.catch(() => {});
    },
  };
}

const desktopSource = (name) => /\.(?:cjs|mjs|js|json|html|css)$/.test(name);
async function sourceFingerprint(directory) {
  const names = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && desktopSource(entry.name))
    .map((entry) => entry.name)
    .sort();
  const hash = createHash("sha256");
  for (const name of names) {
    hash.update(name + "\0");
    try {
      hash.update(await readFile(path.join(directory, name)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      hash.update("deleted-during-read");
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** Reuse Vite's watcher; duplicate fs events and identical saves do not restart. */
export async function watchDesktopSources(
  watcher,
  directory,
  onChange,
  { delayMs = 120, onError = console.error } = {},
) {
  directory = path.resolve(directory);
  let fingerprint = await sourceFingerprint(directory),
    timer,
    generation = 0,
    closed = false;
  const changed = (event, filename) => {
    if (
      closed ||
      !["add", "change", "unlink"].includes(event) ||
      typeof filename !== "string" ||
      path.dirname(path.resolve(filename)) !== directory ||
      !desktopSource(filename)
    )
      return;
    const version = ++generation;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const next = await sourceFingerprint(directory);
        if (closed || version !== generation || next === fingerprint) return;
        fingerprint = next;
        onChange();
      } catch (error) {
        if (!closed) onError(error);
      }
    }, delayMs);
  };
  watcher.on("all", changed);
  watcher.add(directory);
  return async () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    watcher.off("all", changed);
    await watcher.unwatch(directory);
  };
}
