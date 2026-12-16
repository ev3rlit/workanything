import { Worker } from "node:worker_threads";
import { spawn } from "node:child_process";
import { mkdtemp, copyFile, rm, stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { revision } from "./policy.mjs";
import { comfy, raster } from "./images.mjs";

function simulate(input, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./simulation.mjs", import.meta.url), {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 32 },
      execArgv: [],
      env: {},
    });
    const abort = () => void worker.terminate();
    signal.addEventListener("abort", abort, { once: true });
    let output;
    worker.once("message", (m) => {
      output = m;
    });
    worker.once("error", () => reject(Error("WORKER")));
    worker.once("exit", (code) => {
      signal.removeEventListener("abort", abort);
      if (code || signal.aborted || !output) reject(Error("WORKER"));
      else resolve(output);
    });
  });
}
function runBlender(config, scene, output, frame, signal) {
  const args = [
    "-b",
    "--factory-startup",
    "--disable-autoexec",
    "--offline-mode",
    scene,
    "-t",
    String(config.threads),
    "-E",
    config.engine,
    "-o",
    output,
    "-F",
    "PNG",
    "-x",
    "1",
    "-f",
    String(frame),
  ];
  if (config.engine === "CYCLES")
    args.push("--", "--cycles-device", config.cyclesDevice);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(config.executable, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let log = "",
      failed = false;
    child.stdout.on("data", (data) => {
      if (log.length < 65536) log += data.toString().slice(0, 65536);
    });
    const abort = () => child.kill("SIGKILL");
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      const version = /Blender (\d+\.\d+(?:\.\d+)?)/.exec(log)?.[1];
      if (failed || code !== 0 || signal.aborted || !version)
        reject(Error("RENDER"));
      else resolve(version);
    });
  });
}
async function render(cfg, input, signal) {
  const { frame, engine } = input;
  const original = cfg.render.scenes.find((s) => s.name === input.scene);
  const dir = await mkdtemp(join(cfg.root, "render-"));
  try {
    const scene = join(dir, "input.blend");
    await copyFile(original.file, scene);
    const hash = await revision(scene);
    if (hash !== input.revision) throw Error("SOURCE_CHANGED");
    const version = await runBlender(
      cfg.render,
      scene,
      join(dir, "frame_####"),
      frame,
      signal,
    );
    const file = join(dir, "frame_" + String(frame).padStart(4, "0") + ".png");
    if ((await revision(original.file)) !== hash) throw Error("SOURCE_CHANGED");
    if ((await stat(file)).size > 9 * 1024 * 1024) throw Error("OUTPUT");
    return {
      kind: "render",
      version,
      engine,
      frame,
      revision: hash,
      image: raster(await readFile(file), 8192),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export function execute(cfg, id, input, signal) {
  signal.throwIfAborted();
  switch (input.kind) {
    case "simulation":
      return simulate(input, signal);
    case "render":
      return render(cfg, input, signal);
    case "image":
      return comfy(cfg.images, id, input, signal);
  }
  throw Error("WORKER");
}
