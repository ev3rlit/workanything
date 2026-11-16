import assert from "node:assert/strict";
import test from "node:test";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  desktopInstall,
  installBundle,
  preflight,
} from "../dev/desktop-install.mjs";

async function app(
  directory,
  payload,
  identifier = "dev.workanything.desktop",
) {
  await fs.mkdir(path.join(directory, "Contents/MacOS"), { recursive: true });
  await fs.writeFile(
    path.join(directory, "Contents/Info.plist"),
    JSON.stringify({ CFBundleIdentifier: identifier }),
  );
  await fs.writeFile(
    path.join(directory, "Contents/MacOS/WorkAnything"),
    payload,
  );
}
const payload = (directory) =>
  fs.readFile(path.join(directory, "Contents/MacOS/WorkAnything"), "utf8");
async function setup(t) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(tmpdir(), "wa-app-install-")),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "Applications"),
    source = path.join(root, "build/WorkAnything.app");
  await fs.mkdir(directory);
  await app(source, "new");
  return {
    root,
    directory,
    source,
    destination: path.join(directory, "WorkAnything.app"),
    manifest: {
      schemaVersion: 1,
      platform: "darwin",
      rustProfile: "release",
      version: "2.0.0",
      appPath: source,
    },
  };
}
function native({
  running = "",
  failCopy = false,
  failVerify = () => false,
  onCopy = () => {},
} = {}) {
  return async (command, args) => {
    if (command === "ps") return { stdout: running };
    if (command === "plutil")
      return {
        stdout: JSON.parse(await fs.readFile(args.at(-1), "utf8"))[args[1]],
      };
    if (command === "codesign") {
      if (failVerify(args.at(-1))) throw Error("signature failure");
      return { stdout: "" };
    }
    if (command === "ditto") {
      if (failCopy) throw Error("copy failure");
      await fs.cp(args[0], args[1], { recursive: true });
      onCopy();
      return { stdout: "" };
    }
    throw Error(`Unexpected native command: ${command}`);
  };
}
const context = (f, run) =>
  preflight({ directory: f.directory, platform: "darwin", run });

test("fresh install and replacement publish a complete bundle without stale files", async (t) => {
  const f = await setup(t),
    run = native();
  await fs.writeFile(path.join(f.root, "private-document.wa"), "user data");
  const result = await installBundle({
    manifest: f.manifest,
    context: await context(f, run),
    run,
  });
  assert.equal(result.replaced, false);
  assert.equal(await payload(f.destination), "new");
  await fs.writeFile(path.join(f.destination, "old-only.txt"), "stale");
  await installBundle({
    manifest: f.manifest,
    context: await context(f, run),
    run,
  });
  await assert.rejects(fs.stat(path.join(f.destination, "old-only.txt")), {
    code: "ENOENT",
  });
  assert.equal(
    await fs.readFile(path.join(f.root, "private-document.wa"), "utf8"),
    "user data",
  );
  assert.deepEqual(await fs.readdir(f.directory), ["WorkAnything.app"]);
});
test("copy/signature failures before replacement leave the installed app intact", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  for (const run of [
    native({ failCopy: true }),
    native({ failVerify: (file) => file !== f.source }),
  ]) {
    await assert.rejects(
      installBundle({
        manifest: f.manifest,
        context: await context(f, run),
        run,
      }),
      /failure/,
    );
    assert.equal(await payload(f.destination), "old");
    assert.deepEqual(await fs.readdir(f.directory), ["WorkAnything.app"]);
  }
});
test("promotion and post-install signature failures restore the previous bundle", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  const run = native();
  const rename = async (from, to) => {
    if (path.basename(from) === "WorkAnything.app" && from !== f.destination)
      throw Error("promotion failure");
    return fs.rename(from, to);
  };
  await assert.rejects(
    installBundle({
      manifest: f.manifest,
      context: await context(f, run),
      run,
      rename,
    }),
    /promotion failure/,
  );
  assert.equal(await payload(f.destination), "old");
  const invalid = native({ failVerify: (file) => file === f.destination });
  await assert.rejects(
    installBundle({
      manifest: f.manifest,
      context: await context(f, invalid),
      run: invalid,
    }),
    /signature failure/,
  );
  assert.equal(await payload(f.destination), "old");
});
test("rollback failure retains a recoverable old app instead of deleting it", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  const run = native();
  const rename = async (from, to) => {
    if (from !== f.destination) throw Error("rename failure");
    return fs.rename(from, to);
  };
  await assert.rejects(
    installBundle({
      manifest: f.manifest,
      context: await context(f, run),
      run,
      rename,
    }),
    AggregateError,
  );
  const recovery = (await fs.readdir(f.directory)).find((name) =>
    name.startsWith(".workanything-install-"),
  );
  assert.ok(recovery);
  assert.equal(
    await payload(path.join(f.directory, recovery, "previous.app")),
    "old",
  );
});
test("running, foreign and symlink destinations are rejected", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  await assert.rejects(
    context(
      f,
      native({
        running: `123 ${path.join(f.destination, "Contents/MacOS/WorkAnything")}\n`,
      }),
    ),
    /실행 중/,
  );
  const alias = path.join(f.root, "ApplicationsAlias");
  await fs.symlink(
    f.directory,
    alias,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(
    context(
      f,
      native({
        running: `124 ${path.join(alias, "WorkAnything.app/Contents/MacOS/WorkAnything")}\n`,
      }),
    ),
    /실행 중/,
  );
  await app(f.destination, "foreign", "org.example.other");
  await assert.rejects(context(f, native()), /WorkAnything 앱이 아닙니다/);
  await fs.rm(f.destination, { recursive: true });
  await fs.symlink(
    f.source,
    f.destination,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(context(f, native()), /일반 앱 번들/);
});
test("a destination changed while building is preserved; cancellation cannot publish", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  const run = native(),
    before = await context(f, run);
  await fs.rename(f.destination, path.join(f.directory, "external-backup.app"));
  await app(f.destination, "external");
  await assert.rejects(
    installBundle({ manifest: f.manifest, context: before, run }),
    /설치 대상이 바뀌었습니다/,
  );
  assert.equal(await payload(f.destination), "external");
  const controller = new AbortController(),
    cancel = native({ onCopy: () => controller.abort() });
  await assert.rejects(
    installBundle({
      manifest: f.manifest,
      context: await context(f, cancel),
      run: cancel,
      signal: controller.signal,
    }),
    { name: "AbortError" },
  );
  assert.equal(await payload(f.destination), "external");
});
test("pipeline uses ordered build tasks and exactly the new release manifest", async (t) => {
  const f = await setup(t),
    calls = [],
    run = native();
  await fs.writeFile(path.join(f.root, "stale-manifest.json"), "{}");
  const runTask = async (args, { env }) => {
    calls.push(args[0]);
    assert.equal(env.WA_DESKTOP_BINARY_PROFILE, "release");
    assert.notEqual(
      env.WA_DESKTOP_MANIFEST,
      path.join(f.root, "stale-manifest.json"),
    );
    if (args[0] === "desktop:package")
      await fs.writeFile(env.WA_DESKTOP_MANIFEST, JSON.stringify(f.manifest));
  };
  await desktopInstall({
    root: f.root,
    directory: f.directory,
    platform: "darwin",
    environment: {
      WA_DESKTOP_BINARY_PROFILE: "debug",
      WA_DESKTOP_MANIFEST: path.join(f.root, "stale-manifest.json"),
    },
    runTask,
    run,
  });
  assert.deepEqual(calls, [
    "browser:install",
    "build:services:release",
    "build:web",
    "desktop:package",
  ]);
  assert.equal(await payload(f.destination), "new");
  assert.deepEqual(await fs.readdir(f.directory), ["WorkAnything.app"]);
});
test("build failure and an existing lock never install an older package", async (t) => {
  const f = await setup(t);
  await app(f.destination, "old");
  let installs = 0,
    calls = 0;
  await assert.rejects(
    desktopInstall({
      root: f.root,
      directory: f.directory,
      platform: "darwin",
      run: native(),
      runTask: async () => {
        throw Error("build failed");
      },
      install: () => {
        installs++;
      },
    }),
    /build failed/,
  );
  assert.equal(installs, 0);
  assert.equal(await payload(f.destination), "old");
  await fs.mkdir(path.join(f.directory, ".workanything-install.lock"));
  await assert.rejects(
    desktopInstall({
      root: f.root,
      directory: f.directory,
      platform: "darwin",
      run: native(),
      runTask: async () => {
        calls++;
      },
    }),
    /잠금 폴더/,
  );
  assert.equal(calls, 0);
});
test("unsupported platforms fail before build or filesystem changes", async (t) => {
  const f = await setup(t);
  const directory = path.join(f.root, "absent");
  await assert.rejects(
    preflight({ directory, platform: "linux", run: native() }),
    /macOS/,
  );
  await assert.rejects(fs.stat(directory), { code: "ENOENT" });
});
