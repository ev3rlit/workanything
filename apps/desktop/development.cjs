const path = require("node:path");

function desktopDevelopment(packaged, env, appDirectory) {
  if (packaged || !env.WA_DESKTOP_DEV_URL) return null;
  const url = new URL(env.WA_DESKTOP_DEV_URL);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("개발 화면은 127.0.0.1의 HTTP 기본 URL이어야 합니다.");
  const root = path.resolve(appDirectory, "../..");
  return {
    origin: url.origin,
    profile: path.resolve(
      env.WA_DESKTOP_DEV_PROFILE ||
        path.join(root, ".analysis/desktop-dev/profile"),
    ),
    server: path.join(
      root,
      "target/debug",
      process.platform === "win32" ? "wa-server.exe" : "wa-server",
    ),
    cli: path.join(
      root,
      "target/debug",
      process.platform === "win32" ? "wa.exe" : "wa",
    ),
    web: path.join(root, "apps/web"),
    skills: path.join(root, "skills"),
  };
}

module.exports = { desktopDevelopment };
