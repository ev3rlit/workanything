// Forward only test requests via stdio. No port, volume or desktop socket is exposed by Docker.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const exec = promisify(execFile);
const sha256 =
  "2fd14c50987426897ba60237ee996edf2b4151f4b1a72a460ca20be58c1d2d86";
const command = (...args) =>
  exec("docker", args, { timeout: 220000, maxBuffer: 1000000 });
export async function linuxHost({ page, mark, evidence }) {
  const archive = process.env.WA_ADE_BLENDER_LINUX;
  const image = process.env.WA_ADE_COMPUTE_IMAGE;
  const scene = process.env.WA_ADE_SCENE;
  const origin = new URL(page.url()).origin;
  assert.ok(archive && scene && image);
  const hash = createHash("sha256");
  for await (const block of createReadStream(archive)) hash.update(block);
  assert.equal(hash.digest("hex"), sha256);
  const name = "wa-ade-render-" + randomUUID();
  let active = false,
    relay,
    runner;
  const home = "/home/node";
  const waiting = new Map();
  const stop = async () => {
    if (relay?.listening) {
      relay.close();
      relay.closeAllConnections();
    }
    for (const pending of waiting.values())
      pending({ status: 503, body: "{}" });
    waiting.clear();
    runner?.stdin.end();
    if (active) {
      await command("rm", "-f", name);
      active = false;
    }
  };
  try {
    await command(
      "run",
      "--platform",
      "linux/amd64",
      "-d",
      "-i",
      "--network",
      "none",
      "--cpus",
      "2",
      "--memory",
      "4g",
      "--init",
      "--name",
      name,
      image,
    );
    active = true;
    mark(
      "isolated Linux x64 container started with two virtual CPUs, no external network, desktop mount or published port",
    );
    const copy = (path, dest) =>
      command("cp", resolve(path), name + ":" + home + "/" + dest);
    const inside = (...args) => command("exec", name, ...args);
    await inside("mkdir", "-p", "blender", "node_modules");
    await copy("apps/compute-host", "compute-host");
    await copy("node_modules/zod", "node_modules/zod");
    await copy("scripts/dev/ade-linux-runtime.mjs", "pipe.mjs");
    await copy(scene, "studio.blend");
    await copy(archive, "tool.tar.xz");
    await inside(
      "tar",
      "-xf",
      "tool.tar.xz",
      "--no-same-owner",
      "-C",
      "blender",
      "--strip-components=1",
    );
    const version = (
      await inside(home + "/blender/blender", "--version")
    ).stdout.split("\n")[0];
    assert.match(version, /5\.2\.4/);
    runner = spawn(
      "docker",
      [
        "exec",
        "-i",
        "-e",
        "WA_DISCONNECTED_FIXTURE=1",
        name,
        "xvfb-run",
        "-a",
        "--server-args=-screen 0 1280x800x24 -nolisten tcp",
        "node",
        "pipe.mjs",
        origin,
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const lines = createInterface({ input: runner.stdout });
    let ready;
    const boot = new Promise((resolve, reject) => {
      lines.on("line", (line) => {
        const result = JSON.parse(line);
        if (result.ready) {
          resolve(result);
          return;
        }
        waiting.get(result.id)?.(result);
        waiting.delete(result.id);
      });
      runner.on("exit", () => reject(Error("Linux worker stopped")));
      runner.on("error", reject);
    });
    ready = await boot;
    evidence.worker = {
      platform: ready.platform,
      arch: ready.arch,
      node: ready.node,
      version,
      archive: sha256,
    };
    mark("authenticated Linux worker ready · " + version);
    const forward = (message) =>
      new Promise((resolve, reject) => {
        const id = randomUUID();
        const timeout = setTimeout(() => {
          waiting.delete(id);
          reject(Error("Linux port timed out"));
        }, 40000);
        waiting.set(id, (value) => {
          clearTimeout(timeout);
          resolve(value);
        });
        runner.stdin.write(JSON.stringify({ id, ...message }) + "\n");
      });
    let interrupt = false;
    relay = createServer(async (req, res) => {
      try {
        if (
          req.headers.origin !== origin ||
          !["GET", "PUT", "DELETE", "OPTIONS"].includes(req.method)
        )
          throw Error("scope");
        const chunks = [];
        for await (const part of req) chunks.push(part);
        const headers = Object.fromEntries(
          [
            "content-type",
            "authorization",
            "x-wa-batch",
            "x-wa-compute",
            "origin",
          ]
            .filter((k) => req.headers[k])
            .map((k) => [k, req.headers[k]]),
        );
        const reply = await forward({
          path: req.url,
          method: req.method,
          headers,
          body: chunks.length ? Buffer.concat(chunks).toString() : undefined,
        });
        if (interrupt && req.method === "PUT" && reply.status === 200) {
          interrupt = false;
          if (JSON.parse(reply.body).status !== "running")
            throw Error("need active job");
          await forward({ method: "restart" });
        }
        const outgoing = Object.fromEntries(
          Object.entries(reply.headers ?? {}).filter(
            ([k]) => k.startsWith("access-control-") || k === "content-type",
          ),
        );
        res.writeHead(reply.status, outgoing);
        res.end(reply.body);
      } catch {
        res.writeHead(503);
        res.end();
      }
    });
    relay.listen(0, "127.0.0.1");
    await once(relay, "listening");
    const port = relay.address().port;
    const token = ready.ready.split("#")[1];
    const pair = async (panel) => {
      await panel
        .getByLabel("연결 코드", { exact: true })
        .fill("http://127.0.0.1:" + port + "#" + token);
      await panel
        .getByRole("button", { name: "기기 연결", exact: true })
        .click();
    };
    return {
      name: "리눅스",
      pair,
      stop,
      port,
      interruptNext: () => {
        interrupt = true;
      },
      restart: () => forward({ method: "restart" }),
      audit: async (doc) => {
        const raw = JSON.stringify(doc);
        assert.ok(
          !raw.includes(token) &&
            !raw.includes(home) &&
            !raw.includes("127.0.0.1:" + port),
        );
      },
      request: async (path, body, id) => {
        const reply = await forward({
          method: body ? "PUT" : "GET",
          path,
          body: body ? JSON.stringify(body) : undefined,
          headers: {
            origin,
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
        });
        assert.equal(reply.status, 200);
        return JSON.parse(reply.body);
      },
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
