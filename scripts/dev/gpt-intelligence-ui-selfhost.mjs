/** Run the generated UI in an isolated Linux image with outbound networking disabled. */
import { chromium, expect } from "@playwright/test";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const exec = promisify(execFile),
  root = process.cwd(),
  id = `wa-giu-${Date.now()}`;
const image = process.env.WA_GIU_IMAGE ?? "workanything:giu-20261115";
const output = path.join(root, ".analysis/gpt-intelligence-ui/selfhost", id);
await mkdir(output, { recursive: true });
const source = await readFile(
  "docs/features/evidence/gpt-intelligence-ui-2026-11-15/pricing.html",
  "utf8",
);
const docker = async (args) =>
  (
    await exec("docker", args, { timeout: 60000, maxBuffer: 4 * 1024 * 1024 })
  ).stdout.trim();
const evidence = {
  image,
  harnessSha256: createHash("sha256")
    .update(await readFile(import.meta.filename))
    .digest("hex"),
  sourceSha256: createHash("sha256").update(source).digest("hex"),
  checks: [],
  limitations: [
    "Linux ARM64 container on this macOS host; no public TLS domain, WAN or Windows installation test",
  ],
};
const mark = (text) => {
  evidence.checks.push(text);
  console.log(`PASS ${text}`);
};
let browser,
  origin,
  container,
  createdNetwork = false;
const volumes = [],
  containers = [];
const volume = async (suffix) => {
  const name = `${id}-${suffix}`;
  await docker(["volume", "create", name]);
  volumes.push(name);
  return name;
};
const start = async (data, suffix) => {
  const name = `${id}-${suffix}`;
  await docker([
    "run",
    "-d",
    "--name",
    name,
    "--network",
    id,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,size=64m",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges:true",
    "--mount",
    `type=volume,src=${data},dst=/data`,
    image,
  ]);
  containers.push(name);
  container = name;
  // Internal-only app containers have no host-published port on Docker Desktop.
  // A byte-forwarding ingress sidecar bridges only this loopback test port; the
  // application itself remains attached solely to the no-egress network.
  const ingress = `${name}-ingress`;
  const proxyCode = `require('node:net').createServer(client=>{const upstream=require('node:net').connect(4780,${JSON.stringify(name)});client.pipe(upstream);upstream.pipe(client);client.on('error',()=>upstream.destroy());upstream.on('error',()=>client.destroy());}).listen(4780,'0.0.0.0')`;
  await docker([
    "run",
    "-d",
    "--name",
    ingress,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges:true",
    "-p",
    "127.0.0.1::4780",
    "node:22.14.0-bookworm-slim",
    "node",
    "-e",
    proxyCode,
  ]);
  containers.push(ingress);
  await docker(["network", "connect", id, ingress]);
  assert.deepEqual(
    Object.keys(
      JSON.parse(await docker(["inspect", name]))[0].NetworkSettings.Networks,
    ),
    [id],
  );
  const port = await docker(["port", ingress, "4780/tcp"]);
  origin = `http://${port}`;
  await expect
    .poll(
      () =>
        fetch(`${origin}/api/health`)
          .then((r) => r.status)
          .catch(() => 0),
      { timeout: 30000 },
    )
    .toBe(200);
};
const api = async (endpoint, token, data) => {
  const r = await fetch(`${origin}/api${endpoint}`, {
    method: data ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  assert.ok(r.ok, await r.clone().text());
  return r.json();
};
const cli = async (token, args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      "docker",
      [
        "exec",
        "-i",
        "-e",
        "WA_TOKEN",
        container,
        "wa",
        "--server",
        "http://127.0.0.1:4780",
        ...args,
      ],
      {
        env: { ...process.env, WA_TOKEN: token },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stdout = "",
      stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(Error("container CLI timeout"));
    }, 30000);
    child.stdout.on("data", (b) => (stdout += b));
    child.stderr.on("data", (b) => (stderr += b));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code) reject(Error(`CLI ${code}: ${stdout} ${stderr}`));
      else resolve(JSON.parse(stdout).result);
    });
    child.stdin.end(input ? JSON.stringify(input) : "");
  });
const open = async (auth, canvas) => {
  const context = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    page = await context.newPage();
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(
    (auth) => {
      if (window === window.top)
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth));
    },
    { ...auth, scope: "team", serverUrl: origin },
  );
  await page.goto(`${origin}/#canvas=${canvas}`);
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
  return { context, page };
};
const play = async (page, id) => {
  const object = page.locator(`[data-object-id="${id}"]`);
  await object.click({ position: { x: 20, y: 20 } });
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  await page
    .locator(".html-object-inspector")
    .getByRole("button", { name: "실행", exact: true })
    .click();
  await page.getByRole("button", { name: "입력 시작", exact: true }).click();
  return object.frameLocator("iframe:not(.html-object-auto-preview)");
};
try {
  evidence.imageInspect = JSON.parse(
    await docker(["image", "inspect", image]),
  ).map((v) => ({ id: v.Id, architecture: v.Architecture, os: v.Os }));
  await docker(["network", "create", "--internal", id]);
  createdNetwork = true;
  evidence.internalNetwork = JSON.parse(
    await docker(["network", "inspect", id]),
  )[0].Internal;
  assert.equal(evidence.internalNetwork, true);
  const data = await volume("data"),
    backup = await volume("backup"),
    restored = await volume("restored");
  await start(data, "source");
  evidence.runtimeHashes = await docker([
    "exec",
    container,
    "sha256sum",
    "/usr/local/bin/wa-server",
    "/usr/local/bin/wa",
    "/app/web/index.html",
  ]);
  const auth = await api("/register", null, {
    name: "GIU Linux",
    email: `${id}@test.invalid`,
    password: randomUUID(),
  });
  const { project } = await api("/projects", auth.token, {
      title: "격리 Linux 생성 UI",
    }),
    { canvas } = await api(`/projects/${project.id}/canvases`, auth.token, {
      title: "외부 SaaS 없이 요금 비교",
    });
  const state = await cli(auth.token, ["context", "--canvas", canvas.id]);
  const object = {
    id: randomUUID(),
    kind: "html",
    title: "요금 비교",
    x: 20,
    y: 100,
    width: 800,
    height: 640,
    z: 1,
    color: "#ffffff",
    contentVersion: 1,
    text: source,
    data: {},
  };
  await cli(auth.token, ["apply", "--canvas", canvas.id, "--input", "-"], {
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    expectedRevision: state.revision,
    operations: [{ type: "create", object }],
  });
  browser = await chromium.launch();
  let { context, page } = await open(auth, canvas.id);
  await expect(page.locator(".html-object-preview")).toBeVisible({
    timeout: 30000,
  });
  let frame = await play(page, object.id);
  await frame.locator("#usage").fill("300");
  await expect(frame.locator("#result")).toContainText("26,000");
  await page.screenshot({ path: path.join(output, "linux-source.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const current = await cli(auth.token, ["context", "--canvas", canvas.id]);
  await cli(auth.token, ["apply", "--canvas", canvas.id, "--input", "-"], {
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    expectedRevision: current.revision,
    operations: [
      {
        type: "textInsert",
        id: object.id,
        index: source.length,
        text: "\n<!-- Linux owner saved -->",
      },
    ],
  });
  const saved = (
    await cli(auth.token, ["context", "--canvas", canvas.id])
  ).objects.find((o) => o.id === object.id).text;
  assert.equal(saved, source + "\n<!-- Linux owner saved -->");
  mark(
    "source-built Linux ARM64, internal network, actual CLI creation/edit/save and production UI input",
  );
  await context.close();
  await docker(["stop", container]);
  await docker([
    "run",
    "--rm",
    "--network",
    "none",
    "--user",
    "0",
    "--mount",
    `type=volume,src=${data},dst=/data`,
    "--mount",
    `type=volume,src=${backup},dst=/backup`,
    image,
    "--data-dir",
    "/data",
    "backup",
    "--output",
    "/backup/generated.zip",
  ]);
  await docker([
    "run",
    "--rm",
    "--network",
    "none",
    "--user",
    "0",
    "--mount",
    `type=volume,src=${restored},dst=/data`,
    "--mount",
    `type=volume,src=${backup},dst=/backup`,
    image,
    "--data-dir",
    "/data",
    "restore",
    "--input",
    "/backup/generated.zip",
  ]);
  await docker([
    "run",
    "--rm",
    "--network",
    "none",
    "--user",
    "0",
    "--entrypoint",
    "chown",
    "--mount",
    `type=volume,src=${restored},dst=/data`,
    image,
    "-R",
    "10001:10001",
    "/data",
  ]);
  await start(restored, "restored");
  const recovered = (
    await cli(auth.token, ["context", "--canvas", canvas.id])
  ).objects.find((o) => o.id === object.id);
  assert.equal(recovered.text, saved);
  ({ context, page } = await open(auth, canvas.id));
  await expect(
    page.locator(
      `[data-object-id="${object.id}"] iframe:not(.html-object-auto-preview)`,
    ),
  ).toHaveCount(0);
  frame = await play(page, object.id);
  await expect(frame.locator("#usage")).toHaveValue("100");
  await frame.locator("#usage").fill("1000");
  await expect(frame.locator("#result")).toContainText("40,000");
  await page.screenshot({ path: path.join(output, "linux-restored.png") });
  await context.setOffline(true);
  await frame.locator("#usage").fill("300");
  await expect(frame.locator("#result")).toContainText("26,000");
  await context.close();
  mark(
    "stopped Linux owner backup and fresh-volume restore, exact saved code, fresh browser explicit run, offline calculation",
  );
  const copier = `${id}-copy`;
  await docker([
    "create",
    "--name",
    copier,
    "--mount",
    `type=volume,src=${backup},dst=/backup`,
    image,
  ]);
  containers.push(copier);
  await docker([
    "cp",
    `${copier}:/backup/generated.zip`,
    path.join(output, "generated.zip"),
  ]);
  evidence.backupSha256 = createHash("sha256")
    .update(await readFile(path.join(output, "generated.zip")))
    .digest("hex");
  evidence.result = "pass";
} catch (error) {
  evidence.result = "fail";
  evidence.error = String(error.stack ?? error);
  if (container)
    await writeFile(
      path.join(output, "container.log"),
      await docker(["logs", "--tail", "100", container]).catch(String),
    );
  throw error;
} finally {
  await browser?.close();
  for (const name of containers.reverse())
    await docker(["rm", "-f", name]).catch(() => {});
  for (const name of volumes.reverse())
    await docker(["volume", "rm", name]).catch(() => {});
  if (createdNetwork) await docker(["network", "rm", id]).catch(() => {});
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log(`Evidence: ${output}`);
}
