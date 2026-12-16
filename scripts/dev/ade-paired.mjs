// Tests two explicitly paired, pre-authorized compute services. No discovery and no remote shell.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { computeHost } from "../../apps/compute-host/server.mjs";
import { revision, sha } from "../../apps/compute-host/policy.mjs";
import {
  alias,
  batch,
  capabilities,
  checksum,
  history,
  job,
  output,
  pulse,
  request,
  ticket,
} from "../../apps/compute-host/protocol.ts";

const dir = resolve(".analysis/canvas-ade", "paired-" + Date.now());
const absolute = z.string().min(1).refine(isAbsolute);
const device = z.strictObject({ pairFile: absolute, device: ticket });
const settings = z.strictObject({
  origin: z.string().refine((value) => {
    const u = URL.parse(value);
    return (
      u &&
      u.origin === value &&
      (u.protocol === "https:" ||
        (["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
          u.protocol === "http:"))
    );
  }),
  devices: z.tuple([device, device]),
  scene: alias,
  revision: checksum,
});
const servers = [];
const local = process.env.WA_TASK_ARGS?.trim() === "--local";
const report = {
  at: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  mode: local ? "local" : "owner-paired",
  physicalHostsVerified: false,
  steps: [],
};
const engine = "BLENDER_WORKBENCH";
const count = 100003;
const conditions = {
  kind: "simulation",
  height: 10,
  gravity: 9.81,
  seed: 7341,
  variation: 0.2,
};
let stage = "settings";

function privateFile(path, max) {
  const fd = openSync(
    absolute.parse(path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = fstatSync(fd);
    assert(st.isFile() && st.size > 0 && st.size <= max);
    if (process.getuid)
      assert(st.uid === process.getuid() && !(st.mode & 0o077));
    return readFileSync(fd, "utf8").trim();
  } finally {
    closeSync(fd);
  }
}
function load(file) {
  const cfg = settings.parse(JSON.parse(privateFile(file, 8192)));
  const endpoints = cfg.devices.map(({ pairFile, device }) => {
    const m = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})#([\w-]{43})$/.exec(
      privateFile(pairFile, 256),
    );
    if (!m || +m[1] < 1024 || +m[1] > 65535) throw Error("PAIR");
    return { port: +m[1], key: m[2], device, origin: cfg.origin };
  });
  const [a, b] = endpoints;
  if (a.port === b.port || a.key === b.key || a.device === b.device)
    throw Error("DUPLICATE");
  return { endpoints, scene: cfg.scene, revision: cfg.revision };
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) =>
    listener.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}
async function fixture() {
  const origin = "http://127.0.0.1:4780";
  const scene = "정원";
  const file = absolute.parse(process.env.WA_ADE_SCENE);
  const cfg = { origin, devices: [], scene, revision: await revision(file) };
  for (const name of ["A", "B"]) {
    const root = join(dir, name);
    const server = computeHost({
      origin,
      name,
      root,
      port: await freePort(),
      slots: 1,
      simulation: { maxSamples: 100000 },
      render: {
        executable: absolute.parse(process.env.WA_ADE_BLENDER),
        engine,
        threads: 2,
        scenes: [{ name: scene, file, first: 1, last: 4 }],
      },
    });
    servers.push(server);
    await server.start();
    cfg.devices.push({
      device: privateFile(join(root, "device.id"), 64),
      pairFile: join(root, "pair.txt"),
    });
  }
  const path = join(dir, "owners.json");
  const save = (value) =>
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  save({ ...cfg, devices: [cfg.devices[0], cfg.devices[0]] });
  assert.throws(() => load(path), /DUPLICATE/);
  save({
    ...cfg,
    devices: [
      cfg.devices[0],
      { ...cfg.devices[1], device: cfg.devices[0].device },
    ],
  });
  assert.throws(() => load(path), /DUPLICATE/);
  save(cfg);
  report.steps.push(
    "duplicate endpoints and device IDs rejected before dispatch",
  );
  return path;
}

// Deliberately use a new socket for each request. The lost receipt is discarded after the
// status line, so recovery must work against the service's actual durable job table.
function call(
  endpoint,
  path,
  { input, meta, anonymous = false, expect = 200, drop = false } = {},
) {
  return new Promise((resolve, reject) => {
    const headers = { Origin: endpoint.origin, "X-WA-Compute": "1" };
    if (!anonymous) headers.Authorization = "Bearer " + endpoint.key;
    if (meta) headers["X-WA-Batch"] = JSON.stringify(batch.parse(meta));
    const body = input ? JSON.stringify(request.parse(input)) : undefined;
    if (body) headers["Content-Type"] = "application/json";
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port: endpoint.port,
        path: "/v1/" + path,
        method: body ? "PUT" : "GET",
        agent: false,
        headers,
        signal: AbortSignal.timeout(60000),
      },
      (res) => {
        if (res.statusCode !== expect) {
          res.destroy();
          reject(Error("STATUS"));
          return;
        }
        if (drop) {
          res.destroy();
          resolve();
          return;
        }
        const buffers = [];
        let size = 0;
        res
          .on("error", reject)
          .on("data", (bytes) => {
            size += bytes.length;
            if (size > 13 * 1024 * 1024) {
              reject(Error("LIMIT"));
              res.destroy();
              return;
            }
            buffers.push(bytes);
          })
          .on("end", () => {
            try {
              resolve(JSON.parse(Buffer.concat(buffers).toString("utf8")));
            } catch {
              reject(Error("BODY"));
            }
          });
      },
    );
    req.on("error", reject).end(body);
  });
}
async function run(cfg) {
  const { endpoints, scene, revision } = cfg;
  const scope = sha(randomUUID());
  const tasks = [];
  const limits = [];
  const shards = [];
  const frames = [];
  stage = "device grant or capabilities";
  for (const target of endpoints) {
    await call(target, "pulse", { anonymous: true, expect: 401 });
    const info = capabilities.parse(await call(target, "capabilities"));
    assert.equal(info.device, target.device);
    assert(
      info.simulation?.maxSamples >= 25001 && info.render?.engine === engine,
    );
    assert(
      info.render.scenes.some(
        (s) =>
          s.name === scene &&
          s.revision === revision &&
          s.first === 1 &&
          s.last >= 4,
      ),
    );
    assert.equal(info.pending + info.busy, 0);
    limits.push(info.limitMs);
  }
  report.steps.push(
    "each origin denied anonymous access, matched its approved identity, scene hash and budgets",
  );
  async function submit(
    owner,
    group,
    index,
    raw,
    { lost = false, stale = false } = {},
  ) {
    const target = endpoints[owner];
    const meta = batch.parse({ scope, group, index, size: 4 });
    const input = request.parse(raw);
    const id = randomUUID();
    const path = "jobs/" + id;
    const digest = sha(JSON.stringify(input));
    if (lost) await call(target, path, { input, meta, drop: true });
    const first = job.parse(await call(target, path, { input, meta }));
    if (lost) {
      assert.equal(
        pulse.parse(await call(target, "pulse")).device,
        target.device,
      );
      await call(target, path, {
        input,
        meta: { ...meta, index: (index + 1) % 4 },
        expect: 409,
      });
    }
    let row = first;
    const end = Date.now() + limits[owner] + 30000;
    while (row.status === "running" || row.status === "queued") {
      assert(Date.now() < end);
      await delay(125);
      row = job.parse(await call(target, path));
    }
    assert(
      row.id === id &&
        row.digest === digest &&
        row.created === first.created &&
        row.kind === input.kind,
    );
    tasks.push({ owner, job: row, batch: meta, input });
    if (stale) {
      assert(row.status === "failed" && row.code === "SOURCE_CHANGED");
      await call(target, path + "/result", { expect: 404 });
      return;
    }
    assert.equal(row.status, "done");
    const result = output.parse(await call(target, path + "/result"));
    assert.equal(result.kind, input.kind);
    if (result.kind === "simulation") {
      assert(result.samples === input.samples && result.min <= result.max);
      shards[index] = { worker: owner + 1, offset: input.offset, ...result };
    } else {
      assert(
        result.frame === input.frame &&
          result.revision === revision &&
          result.engine === engine,
      );
      const { bytes, sha256, width, height } = result.image;
      const png = Buffer.from(bytes, "base64");
      assert(png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")));
      assert(
        png.readUInt32BE(16) === width &&
          png.readUInt32BE(20) === height &&
          sha(png) === sha256,
      );
      frames[index] = {
        worker: owner + 1,
        frame: result.frame,
        version: result.version,
        sha256,
        width,
        height,
      };
    }
  }
  const simulation = randomUUID(),
    render = randomUUID();
  stage = "sample distribution and receipt loss";
  for (const base of [0, 2]) {
    await Promise.all(
      endpoints.map((_, i) => {
        const index = base + i,
          offset = Math.floor((index * count) / 4);
        return submit(
          i,
          simulation,
          index,
          {
            ...conditions,
            offset,
            samples: Math.floor(((index + 1) * count) / 4) - offset,
          },
          { lost: index === 0 },
        );
      }),
    );
  }
  const samples = shards.reduce((sum, s) => sum + s.samples, 0);
  const mean = shards.reduce((sum, s) => sum + s.sum, 0) / samples;
  const { height, gravity, variation: v } = conditions;
  const exact =
    (Math.sqrt((2 * height) / gravity) * ((1 + v) ** 1.5 - (1 - v) ** 1.5)) /
    (3 * v);
  assert(samples === count && Math.abs(mean - exact) < 0.001);
  report.simulation = { conditions, samples, mean, exact, shards };
  report.steps.push(
    "dropped a PUT receipt, resubmitted the same key on a fresh connection, rejected a conflicting batch and checked the analytical mean",
  );
  stage = "reject stale scene and reassign";
  const frame = (index) => ({
    kind: "render",
    engine,
    scene,
    revision,
    frame: index + 1,
  });
  const invalid = (revision[0] === "0" ? "1" : "0") + revision.slice(1);
  await submit(
    1,
    render,
    0,
    { ...frame(0), revision: invalid },
    { stale: true },
  );
  stage = "frame distribution and recovery";
  for (const base of [0, 2])
    await Promise.all(
      endpoints.map((_, i) =>
        submit(i, render, base + i, frame(base + i), { lost: base + i === 1 }),
      ),
    );
  report.render = { revision, engine, frames };
  report.steps.push(
    "source mismatch failed on worker 2 without output, recovered on worker 1, reconnected after discarding a render receipt and checked four PNGs",
  );
  stage = "durable history";
  for (const [i, target] of endpoints.entries()) {
    const rows = history.parse(await call(target, "history/" + scope));
    const expected = tasks.filter((t) => t.owner === i);
    assert.equal(rows.length, expected.length);
    for (const { owner, ...task } of expected)
      assert.deepEqual(
        rows.find((t) => t.job.id === task.job.id),
        task,
      );
  }
  report.steps.push(
    "matched nine distinct durable receipts with eight completed results and one rejected input",
  );
}

try {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (
    !local &&
    (process.env.WA_TASK_ARGS?.trim() || !process.env.WA_ADE_PAIR_CONFIG)
  )
    throw Error("CONFIG");
  const cfg = load(local ? await fixture() : process.env.WA_ADE_PAIR_CONFIG);
  await run(cfg);
  report.ok = true;
} catch {
  report.ok = false;
  report.failedStage = stage;
  process.exitCode = 1;
} finally {
  await Promise.all(servers.map((server) => server.close()));
  writeFileSync(
    join(dir, "result.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600, flag: "wx" },
  );
  console.log(dir, report.ok ? "passed" : "failed at " + stage);
}
