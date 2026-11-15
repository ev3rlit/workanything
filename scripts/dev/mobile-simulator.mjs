import { execFileSync, spawn } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  writeFile,
  copyFile,
  open,
} from "node:fs/promises";
import path from "node:path";
const root = process.cwd();
const output = path.join(
  root,
  ".analysis/mobile-app",
  `simulator-${Date.now()}`,
);
await mkdir(output, { recursive: true });
const run = (command, args) =>
  execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
const runtimes = JSON.parse(
  run("xcrun", ["simctl", "list", "runtimes", "-j"]),
).runtimes;
const runtime =
  runtimes.find((r) => r.isAvailable && r.version === "26.5") ??
  runtimes.find((r) => r.isAvailable && r.name.startsWith("iOS"));
if (!runtime) throw Error("iOS Simulator runtime이 필요합니다");
const devices =
  JSON.parse(run("xcrun", ["simctl", "list", "devices", "available", "-j"]))
    .devices[runtime.identifier] ?? [];
let device =
  process.env.WA_MOBILE_SIMULATOR ||
  devices.find((d) => d.name === "WorkAnything MA-01b")?.udid;
if (!device)
  device = run("xcrun", [
    "simctl",
    "create",
    "WorkAnything MA-01b",
    "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-8GB",
    runtime.identifier,
  ]);
try {
  run("xcrun", ["simctl", "boot", device]);
} catch (error) {
  if (!String(error.stderr).includes("Booted")) throw error;
}
run("xcrun", ["simctl", "bootstatus", device, "-b"]);
async function findApps(folder) {
  const result = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const next = path.join(folder, entry.name);
    if (entry.name.endsWith(".app")) result.push(next);
    else result.push(...(await findApps(next)));
  }
  return result;
}
const apple = path.join(root, "apps/mobile/src-tauri/gen/apple");
const apps = await findApps(path.join(apple, "build"));
const app =
  apps.find(
    (p) =>
      p.includes(".xcarchive/") &&
      p.endsWith("WorkAnything Mobile Experiment.app"),
  ) ?? apps.find((p) => p.endsWith("WorkAnything Mobile Experiment.app"));
if (!app)
  throw Error(
    "task mobile:ios -- build --debug --target aarch64-sim --no-sign --ci를 먼저 실행하세요",
  );
run("xcrun", ["simctl", "install", device, app]);
const id = "com.workanything.mobile.experiment";
function forceStop() {
  const processes = run("xcrun", [
    "simctl",
    "spawn",
    device,
    "launchctl",
    "list",
  ]);
  const line = processes
    .split("\n")
    .find((line) => line.includes(`UIKitApplication:${id}[`));
  const pid = line?.split(/\s+/)[0];
  if (pid && /^\d+$/.test(pid)) process.kill(Number(pid), "SIGKILL");
}
const container = run("xcrun", [
  "simctl",
  "get_app_container",
  device,
  id,
  "data",
]);
const file = path.join(
  container,
  "Library/Application Support",
  id,
  "experiment.wa",
);
if (process.env.WA_MOBILE_IMPORT) {
  // Test-only file transfer. Never a product Files-app import implementation.
  forceStop();
  await copyFile(file, path.join(output, "before-import.wa"));
  await copyFile(process.env.WA_MOBILE_IMPORT, file);
}
run("xcrun", ["simctl", "launch", device, id]);
const project = path.join(output, "uitests");
await mkdir(project);
await copyFile(
  path.join(root, "apps/mobile/tests/MobileExperimentTests.swift"),
  path.join(project, "MobileExperimentTests.swift"),
);
run("xcodegen", [
  "generate",
  "--spec",
  path.join(root, "apps/mobile/tests/project.yml"),
  "--project",
  project,
]);
const log = await open(path.join(output, "xctest.log"), "w");
const child = spawn(
  "xcodebuild",
  [
    "test",
    "-project",
    path.join(project, "MobileExperimentTests.xcodeproj"),
    "-scheme",
    "MobileExperimentTests",
    "-destination",
    `platform=iOS Simulator,id=${device}`,
    "-derivedDataPath",
    path.join(output, "derived"),
    "-resultBundlePath",
    path.join(output, "result.xcresult"),
    "CODE_SIGNING_ALLOWED=NO",
  ],
  { stdio: ["ignore", log.fd, log.fd] },
);
const code = await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", resolve);
});
await log.close();
run("xcrun", [
  "simctl",
  "io",
  device,
  "screenshot",
  path.join(output, "reopened.png"),
]);
forceStop();
await copyFile(file, path.join(output, "simulator.wa"));
const result = {
  ok: code === 0,
  device,
  runtime: runtime.identifier,
  app,
  container,
  projectFile: path.join(output, "simulator.wa"),
  importedFrom: process.env.WA_MOBILE_IMPORT ?? null,
  finalStop:
    "SIGKILL of the exact experiment app PID from this simulator launchctl",
  scope:
    "iPad Simulator only; XCTest text insertion is not Korean IME; real iPad untested",
  exitCode: code,
};
await writeFile(
  path.join(output, "result.json"),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify({ output, ...result }, null, 2));
if (code !== 0) {
  console.error(
    (await readFile(path.join(output, "xctest.log"), "utf8")).slice(-6000),
  );
  process.exitCode = 1;
}
