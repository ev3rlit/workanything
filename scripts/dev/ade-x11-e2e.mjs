// Linux-only runtime exercise inside a throwaway private X server. No host mounts.
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, readFile, mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const exec = promisify(execFile);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
if (process.env.WA_ADE_DISPLAY === "test") {
  assert.equal(process.platform, "linux");
  assert.equal(process.env.DISPLAY, ":84");
  const processes = [];
  const spawnChild = (command, ...args) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    child.stderr.on("data", (b) => {
      if (command === "wa-server") process.stderr.write(b);
    });
    processes.push(child);
    return child;
  };
  const checks = [];
  function mark(name) {
    checks.push(name);
    process.stderr.write(name + "\n");
  }
  const path = await mkdtemp("/data/ade-display-");
  await mkdir(join(path, "workspace"));
  async function wait(run) {
    let last;
    for (let i = 0; i < 140; i++) {
      try {
        const result = await run();
        if (result) return result;
      } catch (e) {
        last = e;
      }
      await delay(100);
    }
    throw last ?? Error("timeout");
  }
  try {
    const wm = spawnChild("openbox", "--sm-disable");
    const xdo = async (...args) =>
      (await exec("xdotool", args, { timeout: 5000 })).stdout.trim();
    const title = "Lab-" + randomUUID().slice(0, 6);
    const terminal = spawnChild(
      "xterm",
      "-fa",
      "fixed",
      "-T",
      title,
      "-geometry",
      "68x12",
      "-e",
      "tee",
      join(path, "written"),
    );
    const windowId = Number(
      await wait(() =>
        xdo("search", "--onlyvisible", "--name", "^" + title + "$"),
      ),
    );
    assert.equal(wm.exitCode, null);
    const pid = Number(await xdo("getwindowpid", String(windowId)));
    assert.equal(pid, terminal.pid);
    const props = (
      await exec("xprop", [
        "-id",
        String(windowId),
        "_NET_WM_NAME",
        "WM_NAME",
        "_NET_WM_PID",
      ])
    ).stdout;
    process.stderr.write(
      props.replaceAll(title, "ADE_APP").replaceAll(String(pid), "APP_PID"),
    );
    const origin = "http://127.0.0.1:4780/api";
    spawnChild(
      "wa-server",
      "--bind",
      "127.0.0.1:4780",
      "--data-dir",
      join(path, "storage"),
      "--web-dir",
      "/app/web",
    );
    await wait(async () => (await fetch(origin + "/health")).ok);
    let token = "",
      endpoint,
      key = randomUUID();
    const rpc = async (route, body, options = {}) => {
      const result = await fetch((options.device ? endpoint : origin) + route, {
        method: options.method ?? (body ? "POST" : "GET"),
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(options.device ? { "X-WA-Device-Key": options.key ?? key } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (options.reject) {
        assert.ok(
          result.status >= 400 && result.status < 500,
          "expected a refusal at " + route + " got " + result.status,
        );
        return;
      }
      if (!result.ok)
        throw Error(
          route +
            " " +
            result.status +
            " " +
            (await result.text()).slice(0, 300),
        );
      if (options.bytes) return Buffer.from(await result.arrayBuffer());
      return result.json();
    };
    const account = await rpc("/register", {
      name: "studio",
      email: "display@ade.test",
      password: randomUUID() + "!Y0",
    });
    token = account.token;
    const { project } = await rpc("/projects", { title: "X11" });
    const { canvas } = await rpc("/projects/" + project.id + "/canvases", {
      title: "Display",
    });
    const object = {
      id: randomUUID(),
      kind: "native-window",
      x: 140,
      y: 230,
      title: "External app",
      text: "",
      height: 380,
      width: 570,
      z: 10,
      color: "#ffffff",
      contentVersion: 1,
      data: {},
    };
    await rpc("/canvases/" + canvas.id + "/commands", {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      operations: [{ type: "create", object }],
    });
    const descriptor = join(path, "descriptor");
    const secret = join(path, "key"),
      bearer = join(path, "bearer");
    await writeFile(secret, key, { mode: 0o600 });
    await writeFile(bearer, token, { mode: 0o600 });
    spawnChild(
      "wa-server",
      "--bind",
      "127.0.0.1:0",
      "--device-id",
      randomUUID(),
      "--device-authority",
      "http://127.0.0.1:4780",
      "--workspace-root",
      join(path, "workspace"),
      "--device-secret-file",
      secret,
      "--device-token-file",
      bearer,
      "--device-descriptor",
      descriptor,
    );
    endpoint =
      (await wait(
        async () => JSON.parse(await readFile(descriptor, "utf8")).endpoint,
      )) + "/api";
    const root = "/canvases/" + canvas.id + "/runtime/native-windows";
    const dev = (path, body, options = {}) =>
      rpc(root + path, body, { device: true, ...options });
    const cap = await rpc("/runtime/native-window", undefined, {
      device: true,
    });
    assert.ok(cap.enabled && cap.localOwner && cap.explicitRegistration);
    await dev("", undefined, { key: randomUUID(), reject: true });
    const reg = {
      title,
      pid,
      windowId,
      label: "Input monitor",
      confirmation: "register-exact-window",
    };
    for (const changed of [
      { title: "different" },
      { pid: pid + 10000 },
      { confirmation: "" },
    ]) {
      await dev("/registrations", { ...reg, ...changed }, { reject: true });
    }
    const registration = await dev("/registrations", reg);
    const create = { registrationId: registration.id, objectId: object.id };
    const { session } = await dev("", create);
    assert.ok(
      session.canManage &&
        session.canControl &&
        !session.shared &&
        session.status === "live",
    );
    const sessionPath = "/" + session.id;
    await dev("", create, { reject: true });
    assert.deepEqual((await dev("/registrations")).registrations, []);
    mark(
      "exact X11 window selected once, rejected invalid key, mismatch, missing confirmation and registration reuse",
    );
    const capture = () =>
      dev(sessionPath + "/frame", undefined, { bytes: true });
    const before = await capture();
    assert.equal(before.readUInt16BE(0), 0xffd8);
    const act = (type, fields = {}) =>
      dev(sessionPath + "/actions", { type, ...fields });
    await act("click", { x: 72, y: 32 });
    const text = "Canvas Channel 108";
    await act("text", { text });
    await act("key", { key: "Return" });
    await wait(
      async () =>
        (await readFile(join(path, "written"), "utf8")).trim() === text,
    );
    const after = await wait(async () => {
      const frame = await capture();
      return hash(frame) !== hash(before) ? frame : null;
    });
    const { capture: png } = await act("snapshot");
    assert.equal(png.mime, "image/png");
    const bytes = Buffer.from(png.image, "base64");
    assert.equal(bytes.readUInt32BE(0), 0x89504e47);
    assert.equal(bytes.readUInt32BE(16), session.width);
    assert.equal(bytes.readUInt32BE(20), session.height);
    const result = JSON.stringify(await rpc("/canvases/" + canvas.id));
    for (const privateValue of [text, session.id, title, key, token])
      assert.ok(!result.includes(privateValue));
    mark(
      "real X11 input verified by an independent file and changing JPEG, captured a matching PNG; no session or text in the document",
    );
    await dev(sessionPath, undefined, { method: "DELETE" });
    assert.equal(terminal.exitCode, null);
    await dev(sessionPath + "/frame", undefined, { reject: true });
    const { runWindow } = await import("/app/ade-x11-browser.mjs");
    const browser = await runWindow({
      account,
      device: { endpoint: new URL(endpoint).origin, key },
      authority: new URL(origin).origin,
      canvas,
      object,
      registration: await dev("/registrations", reg),
      path,
      wait,
      mark,
      hash,
      first: text,
      documentText: async () =>
        JSON.stringify(await rpc("/canvases/" + canvas.id)),
    });
    const second = await dev("/registrations", reg);
    const again = await dev("", { ...create, registrationId: second.id });
    terminal.kill("SIGTERM");
    await wait(() => terminal.exitCode !== null || terminal.signalCode);
    await wait(
      async () =>
        (await dev("/" + again.session.id + "/state")).session.status ===
        "ended",
    );
    await dev(
      "/" + again.session.id + "/actions",
      { type: "text", text: "discard" },
      { reject: true },
    );
    mark(
      "detaching preserved the app, explicit re-registration succeeded, process termination revoked input",
    );
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        display:
          "Xvfb private :84, Openbox, xterm, x11rb, xdotool, no host display or external network",
        ...browser,
        web: hash(await readFile("/app/web/index.html")),
        server: hash(await readFile("/usr/local/bin/wa-server")),
        checks,
        passed: true,
        first: hash(before),
        second: hash(after),
        pngHash: hash(bytes),
        width: session.width,
        height: session.height,
        image: png.image,
      }),
    );
  } finally {
    for (const child of processes.reverse())
      if (child.exitCode === null) child.kill("SIGTERM");
  }
} else {
  const base = process.env.WA_ADE_IMAGE ?? "workanything:local";
  assert.match(base, /^[a-z0-9_./:-]+$/);
  const image = "workanything:ade-x11-" + Date.now();
  const folder = ".analysis/canvas-ade/x11-" + Date.now();
  await mkdir(folder, { recursive: true, mode: 0o700 });
  console.log(folder);
  const docker = async (args, input) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "inherit"] });
    const output = [];
    child.stdout.on("data", (b) => output.push(b));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error("Docker exit " + code)),
      );
    });
    return Buffer.concat(output).toString().trim();
  };
  const spec = "scripts/dev/ade-x11.Dockerfile";
  // Send only the test harness, gateway, and the installed Playwright driver.
  const { stdout: inputs } = await exec(
    "tar",
    [
      "-czf",
      "-",
      spec,
      "scripts/dev/ade-x11-browser.mjs",
      "apps/desktop/gateway.cjs",
      "node_modules/playwright-core",
    ],
    {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
      encoding: "buffer",
      maxBuffer: 48 * 1024 * 1024,
    },
  );
  await docker(
    [
      "build",
      "-q",
      "--build-arg",
      "RUNTIME=" + base,
      "-f",
      spec,
      "-t",
      image,
      "-",
    ],
    inputs,
  );
  try {
    const run = await docker(
      [
        "run",
        "--rm",
        "--network",
        "none",
        "--init",
        "-i",
        "-e",
        "WA_ADE_DISPLAY=test",
        image,
        "node",
        "--input-type=module",
        "-",
      ],
      await readFile(new URL(import.meta.url)),
    );
    const outcome = JSON.parse(run.split("\n").at(-1));
    const bytes = Buffer.from(outcome.image, "base64");
    const ui = Buffer.from(outcome.ui, "base64");
    assert.equal(hash(ui), outcome.uiHash);
    await writeFile(join(folder, "window-browser.png"), ui);
    delete outcome.image;
    delete outcome.ui;
    assert.equal(hash(bytes), outcome.pngHash);
    await writeFile(join(folder, "window-linux.png"), bytes);
    await writeFile(
      join(folder, "result.json"),
      JSON.stringify(outcome, null, 2) + "\n",
    );
    console.log("X11 passed", outcome.width, outcome.height);
  } finally {
    await docker(["image", "rm", image]);
  }
}
