// Runs inside the disconnected test container. Only the fixed owner service is reachable.
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";

const home = "/home/node";
if (process.platform !== "linux" || process.env.WA_DISCONNECTED_FIXTURE !== "1")
  throw Error("Use the isolated compute fixture");
const origin = process.argv[2];
const config = {
  name: "리눅스",
  root: home + "/data",
  origin,
  port: 4786,
  limitMs: 180000,
  simulation: { maxSamples: 50000000 },
  render: {
    engine: "BLENDER_WORKBENCH",
    threads: 2,
    executable: home + "/blender/blender",
    scenes: [
      { name: "정원", file: home + "/studio.blend", first: 1, last: 24 },
    ],
  },
};
await writeFile(home + "/config.json", JSON.stringify(config), { mode: 0o600 });
let child;
async function start() {
  child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "compute-host/main.mjs",
      "--config",
      home + "/config.json",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("worker exit");
    }),
  ]);
  const text = await readFile(config.root + "/pair.txt", "utf8");
  return text.trim();
}
function write(value) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
async function forward({ id, method, path, headers, body }) {
  if (method === "restart") {
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
    await start();
    write({ id, status: 200, body: "{}" });
    return;
  }
  if (
    !/^\/v1\/(jobs\/[a-f0-9-]{36}(\/result)?|capabilities|pulse|history\/[a-f0-9]{64})$/.test(
      path,
    )
  )
    throw Error("route");
  const response = await fetch("http://127.0.0.1:4786" + path, {
    method,
    headers,
    body,
    redirect: "error",
  });
  const result = await response.text();
  write({
    id,
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: result,
  });
}
write({
  ready: await start(),
  arch: process.arch,
  platform: process.platform,
  node: process.version,
});
const input = createInterface({ input: process.stdin });
input.on("line", (raw) => {
  const msg = JSON.parse(raw);
  void forward(msg).catch(() => write({ id: msg.id, status: 503, body: "{}" }));
});
input.on("close", () => child.kill("SIGTERM"));
