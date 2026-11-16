#!/usr/bin/env node
/** Build and install the native macOS app; application data is not an install input. */
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const execute = promisify(execFile);
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const APP = "WorkAnything.app";
const BUNDLE_ID = "dev.workanything.desktop";
const absent = (error) => {
  if (error.code === "ENOENT") return null;
  throw error;
};
const info = (file) => fs.lstat(file).catch(absent);
const stamp = (value) => value && `${value.dev}:${value.ino}:${value.mtimeMs}`;

async function native(command, args) {
  return execute(command, args, { encoding: "utf8", maxBuffer: 1024 * 1024 });
}
async function inspectBundle(bundle, run) {
  const metadata = await info(bundle);
  assert(
    metadata?.isDirectory() && !metadata.isSymbolicLink(),
    `일반 앱 번들이 아닙니다: ${bundle}`,
  );
  const plist = path.join(bundle, "Contents/Info.plist");
  const { stdout } = await run("plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    "-o",
    "-",
    plist,
  ]);
  assert.equal(
    stdout.trim(),
    BUNDLE_ID,
    `WorkAnything 앱이 아닙니다: ${bundle}`,
  );
}
async function verifyBundle(bundle, run) {
  await inspectBundle(bundle, run);
  assert(
    (await fs.stat(path.join(bundle, "Contents/MacOS/WorkAnything"))).isFile(),
    "앱 실행파일이 없습니다.",
  );
  await run("codesign", ["--verify", "--deep", "--strict", bundle]);
}
async function assertStopped(destination, run) {
  const { stdout } = await run("ps", ["-axo", "pid=,comm="]);
  let running = false;
  for (const line of stdout.split("\n")) {
    const executable = line.match(/^\s*\d+\s+(.+)$/)?.[1];
    if (!executable) continue;
    const resolved = path.isAbsolute(executable)
      ? await fs.realpath(executable).catch(() => null)
      : null;
    if (
      executable.startsWith(destination + path.sep) ||
      resolved?.startsWith(destination + path.sep)
    ) {
      running = true;
      break;
    }
  }
  assert(
    !running,
    "설치된 WorkAnything이 실행 중입니다. 앱을 종료한 뒤 task desktop:install을 다시 실행하세요.",
  );
}

export async function preflight({
  directory,
  platform = process.platform,
  run = native,
}) {
  assert.equal(
    platform,
    "darwin",
    "desktop:install은 macOS 응용 프로그램 설치용입니다.",
  );
  assert(
    path.isAbsolute(directory) && !directory.toLowerCase().endsWith(".app"),
    "WA_DESKTOP_INSTALL_DIR에는 절대 폴더 경로를 지정하세요.",
  );
  await fs.mkdir(directory, { recursive: true });
  const parent = await fs.realpath(directory);
  await fs.access(parent, fs.constants.W_OK);
  const destination = path.join(parent, APP);
  const previous = await info(destination);
  if (previous) await inspectBundle(destination, run);
  await assertStopped(destination, run);
  return { parent, destination, previousStamp: stamp(previous) };
}

export async function installBundle({
  manifest,
  context,
  run = native,
  rename = fs.rename,
  signal,
}) {
  assert.equal(
    manifest.schemaVersion,
    1,
    "지원하지 않는 desktop manifest입니다.",
  );
  assert.equal(manifest.platform, "darwin", "macOS 앱 빌드가 아닙니다.");
  assert(
    path.isAbsolute(manifest.appPath),
    "완성된 앱의 절대 경로가 필요합니다.",
  );
  const source = await fs.realpath(manifest.appPath);
  assert.notEqual(
    source,
    context.destination,
    "빌드 앱과 설치 대상이 같습니다.",
  );
  await verifyBundle(source, run);
  signal?.throwIfAborted();
  const staging = await fs.mkdtemp(
    path.join(context.parent, ".workanything-install-"),
  );
  const incoming = path.join(staging, APP);
  const previous = path.join(staging, "previous.app");
  let movedPrevious = false,
    published = false,
    keepRecovery = false,
    publishedStamp;
  try {
    // ditto preserves the signed Electron bundle's framework symlinks/xattrs.
    // Copy into an empty sibling; merging with an installed app leaves stale files.
    await run("ditto", [source, incoming]);
    await verifyBundle(incoming, run);
    await assertStopped(context.destination, run);
    signal?.throwIfAborted();
    assert.equal(
      stamp(await info(context.destination)),
      context.previousStamp,
      "빌드 중 설치 대상이 바뀌었습니다. 현재 앱을 보존했습니다.",
    );
    if (context.previousStamp) {
      await rename(context.destination, previous);
      movedPrevious = true;
    }
    await rename(incoming, context.destination);
    published = true;
    publishedStamp = stamp(await info(context.destination));
    await verifyBundle(context.destination, run);
    signal?.throwIfAborted();
    return {
      destination: context.destination,
      version: manifest.version,
      replaced: movedPrevious,
    };
  } catch (error) {
    try {
      if (published) {
        assert.equal(
          stamp(await info(context.destination)),
          publishedStamp,
          "교체 후 설치 대상이 외부에서 변경되었습니다.",
        );
        await rename(context.destination, path.join(staging, "failed.app"));
      }
      if (movedPrevious) await rename(previous, context.destination);
    } catch (recoveryError) {
      keepRecovery = true;
      throw new AggregateError(
        [error, recoveryError],
        `설치 복원에 실패했습니다. 이전 앱과 복구 파일을 보존했습니다: ${staging}`,
      );
    }
    throw error;
  } finally {
    if (!keepRecovery)
      await fs
        .rm(staging, { recursive: true, force: true })
        .catch((error) =>
          console.warn(
            `설치 임시 폴더를 정리하지 못해 보존했습니다: ${staging}: ${error.message}`,
          ),
        );
  }
}

async function task(args, { root, env, signal }) {
  const child = spawn("task", args, {
    cwd: root,
    env,
    stdio: "inherit",
    signal,
  });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, stopped) =>
      code === 0
        ? resolve()
        : reject(new Error(`task ${args.join(" ")} 실패 (${stopped ?? code})`)),
    );
  });
}

export async function desktopInstall({
  root = ROOT,
  directory = process.env.WA_DESKTOP_INSTALL_DIR ?? "/Applications",
  platform = process.platform,
  environment = process.env,
  run = native,
  runTask = task,
  install = installBundle,
  signal,
} = {}) {
  const context = await preflight({ directory, platform, run });
  const lock = path.join(context.parent, ".workanything-install.lock");
  try {
    await fs.mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST")
      throw new Error(
        `설치 잠금 폴더가 이미 있습니다. 진행 중인 작업이나 이전 중단 상태를 확인하세요: ${lock}`,
      );
    throw error;
  }
  try {
    const records = path.join(
      root,
      ".analysis/desktop-install",
      `${Date.now()}-${randomUUID().slice(0, 8)}`,
    );
    await fs.mkdir(records, { recursive: true });
    const manifestPath = path.join(records, "desktop-build.json");
    const env = {
      ...environment,
      WA_DESKTOP_BINARY_PROFILE: "release",
      WA_DESKTOP_MANIFEST: manifestPath,
    };
    for (const name of [
      "browser:install",
      "build:services:release",
      "build:web",
      "desktop:package",
    ]) {
      signal?.throwIfAborted();
      await runTask([name], { root, env, signal });
    }
    signal?.throwIfAborted();
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    assert.equal(
      manifest.rustProfile,
      "release",
      "release Rust 빌드가 아닙니다.",
    );
    const result = await install({ manifest, context, run, signal });
    await fs
      .writeFile(
        path.join(records, "install.json"),
        JSON.stringify({ ...result, manifestPath }, null, 2) + "\n",
        { flag: "wx" },
      )
      .catch((error) =>
        console.warn(
          `앱 설치는 완료했지만 실행 기록을 저장하지 못했습니다: ${error.message}`,
        ),
      );
    return result;
  } finally {
    await fs
      .rmdir(lock)
      .catch((error) =>
        console.warn(
          `설치 잠금 폴더 정리에 실패했습니다: ${lock}: ${error.message}`,
        ),
      );
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => controller.abort());
  try {
    const result = await desktopInstall({ signal: controller.signal });
    console.log(`Installed: ${result.destination}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
