const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { desktopDevelopment } = require("../development.cjs");

test("packaged apps ignore development paths and source runs opt in explicitly", () => {
  const env = {
    WA_DESKTOP_DEV_URL: "http://untrusted.test",
    WA_DESKTOP_DEV_PROFILE: "/unused",
  };
  assert.equal(desktopDevelopment(true, env, __dirname), null);
  assert.equal(desktopDevelopment(false, {}, __dirname), null);
});

test("development uses current debug binaries and a stable separate profile", () => {
  const root = path.resolve(__dirname, "../../.."),
    directory = path.join(root, "apps/desktop");
  const dev = desktopDevelopment(
    false,
    { WA_DESKTOP_DEV_URL: "http://127.0.0.1:5173/" },
    directory,
  );
  assert.equal(dev.origin, "http://127.0.0.1:5173");
  assert.equal(dev.profile, path.join(root, ".analysis/desktop-dev/profile"));
  assert.equal(
    dev.server,
    path.join(
      root,
      "target/debug",
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    ),
  );
  assert.equal(
    dev.cli,
    path.join(
      root,
      "target/debug",
      process.platform === "win32" ? "wa.exe" : "wa",
    ),
  );
  assert.equal(dev.web, path.join(root, "apps/web"));
  assert.equal(dev.skills, path.join(root, "skills"));
  const profile = path.join(root, ".analysis/desktop-dev/explicit profile");
  assert.equal(
    desktopDevelopment(
      false,
      { WA_DESKTOP_DEV_URL: dev.origin, WA_DESKTOP_DEV_PROFILE: profile },
      directory,
    ).profile,
    profile,
  );
});

test("development cannot load remote code, file URLs or hidden URL credentials", () => {
  for (const url of [
    "https://example.test",
    "http://0.0.0.0:5173",
    "file:///tmp/index.html",
    "http://user:secret@127.0.0.1:5173",
    "http://127.0.0.1:5173/path",
    "http://127.0.0.1:5173/?token=secret",
    "http://127.0.0.1:5173/#fragment",
  ])
    assert.throws(() =>
      desktopDevelopment(false, { WA_DESKTOP_DEV_URL: url }, __dirname),
    );
});
