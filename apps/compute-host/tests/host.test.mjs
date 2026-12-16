import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { identity, policy, profile } from "../policy.mjs";
import { Queue } from "../queue.mjs";
import { computeHost } from "../server.mjs";
import { simulate } from "../simulation.mjs";
import { graph, raster } from "../images.mjs";
import { request } from "../protocol.ts";

const origin = "http://127.0.0.1:4553";
function local(t, extras = {}) {
  const root = mkdtempSync(join(tmpdir(), "wa-queue-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return policy.parse({
    name: "작업실",
    root,
    origin,
    simulation: { maxSamples: 10000 },
    ...extras,
  });
}
const input = {
  kind: "simulation",
  samples: 200,
  seed: 5,
  offset: 0,
  gravity: 9.81,
  height: 10,
  variation: 0.4,
};
const waitFor = async (check) => {
  for (let i = 0; i < 500; i++) {
    const value = await check();
    if (value) return value;
    await sleep(10);
  }
  assert.fail("task did not reach the expected state");
};

test("private identity excludes paths and keys, refuses rotation and missing owner files", async (t) => {
  const root = local(t).root;
  const cfg = policy.parse({
    root,
    origin,
    name: "스튜디오",
    render: {
      executable: join(root, "tool"),
      engine: "CYCLES",
      scenes: [
        { file: join(root, "private.blend"), name: "구름", first: 1, last: 5 },
      ],
    },
  });
  const owner = identity(cfg);
  const key = readFileSync(join(root, "pair.txt"), "utf8").trim().split("#")[1];
  assert.equal(owner.authorize("Bearer " + key), owner.fingerprint());
  assert.equal(owner.authorize("Bearer " + "a".repeat(43)), undefined);
  const get = () => profile(cfg, owner.id, { running: 0, waiting: 0 });
  assert.deepEqual((await get()).render.scenes, []);
  writeFileSync(cfg.render.scenes[0].file, "fixture");
  const result = await get();
  assert.equal(result.render.scenes[0].revision.length, 64);
  assert.ok(
    !JSON.stringify(result).includes(root) &&
      !JSON.stringify(result).includes(key),
  );
  unlinkSync(join(root, "pair.txt"));
  assert.equal(owner.authorize("Bearer " + key), undefined);
  assert.equal(identity(cfg).id, owner.id);
  assert.equal(owner.authorize("Bearer " + key), undefined);
  for (const origin of [
    "*",
    "null",
    "https://me.invalid/project",
    "http://host.invalid",
  ])
    assert.equal(policy.safeParse({ ...cfg, origin }).success, false);
  for (const invalid of [
    { ...input, command: "extra" },
    { ...input, gravity: 0 },
    { kind: "render", file: "other.blend", frame: 1 },
  ])
    assert.equal(request.safeParse(invalid).success, false);
});

test("one slot, bounded pending work, duplicate delivery, cancel, revoke and interruption", async (t) => {
  const cfg = local(t, { queue: 1 });
  let calls = 0,
    grant = "local";
  const executor = async (c, id, task, signal) => {
    calls++;
    await sleep(10000, null, { signal });
    return simulate(task);
  };
  const q = new Queue(cfg, () => grant, executor);
  const [a, b, c] = Array.from({ length: 3 }, () => randomUUID());
  assert.equal(q.submit(grant, a, input).status, "running");
  assert.equal(q.submit(grant, a, input).status, "running");
  assert.equal(calls, 1);
  assert.throws(() => q.submit(grant, a, { ...input, offset: 5 }), /CONFLICT/);
  assert.equal(q.submit(grant, b, input).status, "queued");
  assert.throws(() => q.submit(grant, c, input), /BUSY/);
  assert.equal(q.cancel(grant, b).status, "cancelled");
  q.submit(grant, c, input);
  grant = "other";
  await waitFor(() => q.find("local", a).status === "cancelled");
  assert.equal(q.find("local", c).code, "REVOKED");
  assert.equal(calls, 1);
  assert.equal(q.find(grant, a), undefined);
  assert.throws(() => q.result(grant, a), /MISSING/);
  const last = randomUUID();
  q.submit(grant, last, input);
  await q.close();
  const restarted = new Queue(cfg, () => grant, executor);
  assert.equal(restarted.submit(grant, last, input).status, "interrupted");
  assert.equal(calls, 2);
  await restarted.close();
});

test("expired and failed jobs never return a result or a local error path", async (t) => {
  const cfg = local(t, { limitMs: 120 });
  const q = new Queue(
    cfg,
    () => "a",
    async (c, id, task, signal) => {
      if (task.offset === 0) await sleep(800, null, { signal });
      throw Error(cfg.root);
    },
  );
  const [a, b] = [randomUUID(), randomUUID()];
  q.submit("a", a, input);
  q.submit("a", b, { ...input, offset: 1 });
  await waitFor(() => q.find("a", b).status === "failed");
  assert.equal(q.find("a", a).code, "TIMEOUT");
  assert.equal(q.find("a", b).code, "WORKER");
  assert.throws(() => q.result("a", b), /MISSING/);
  assert.ok(!JSON.stringify(q.find("a", b)).includes(cfg.root));
  await q.close();
});

test("HTTP origin, pairing, owner limits, actual worker and durable keyed result", async (t) => {
  const cfg = local(t);
  let host;
  const start = async () => {
    host = computeHost(cfg);
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  };
  await start();
  t.after(() => (host.server.listening ? host.close() : undefined));
  const authorization =
    "Bearer " +
    readFileSync(join(cfg.root, "pair.txt"), "utf8").trim().split("#")[1];
  const id = randomUUID();
  const path = "/v1/jobs/" + id;
  const send = (url = path, method = "GET", data, headers = {}) =>
    fetch("http://127.0.0.1:" + host.server.address().port + url, {
      method,
      headers: {
        origin,
        authorization,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(data),
    });
  assert.equal(
    (await send(path, "OPTIONS", undefined, { authorization: "" })).status,
    204,
  );
  assert.equal(
    (await send(path, "GET", undefined, { origin: "https://unknown.invalid" }))
      .status,
    403,
  );
  assert.equal(
    (await send(path, "GET", undefined, { authorization: "" })).status,
    401,
  );
  assert.equal((await send(path, "GET")).status, 404);
  assert.equal(
    (await send(path, "PUT", { ...input, samples: 10001 })).status,
    403,
  );
  assert.equal(
    (await send(path, "PUT", { ...input, seed: 1, model: "not-registered" }))
      .status,
    400,
  );
  assert.equal((await send(path, "PUT", input)).status, 200);
  assert.equal(
    (await send(path, "PUT", { ...input, gravity: 10 })).status,
    409,
  );
  const receipt = await waitFor(async () => {
    const row = await (await send()).json();
    return row.status === "done" && row;
  });
  const output = await (await send(path + "/result")).json();
  assert.deepEqual(output, simulate(input));
  assert.equal((await send(path, "DELETE")).status, 200);
  const pack = {
    scope: "4".repeat(64),
    group: randomUUID(),
    index: 0,
    size: 2,
  };
  const other = "/v1/jobs/" + randomUUID();
  const tagged = { "x-wa-batch": JSON.stringify(pack) };
  assert.equal((await send(other, "PUT", input, tagged)).status, 200);
  assert.equal((await send(other, "PUT", input)).status, 409);
  assert.equal((await send(other, "PUT", input, tagged)).status, 200);
  assert.deepEqual(
    await (await send("/v1/history/" + "3".repeat(64))).json(),
    [],
  );
  await host.close();
  await start();
  const list = await (await send("/v1/history/" + pack.scope)).json();
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].input, input);
  assert.deepEqual(list[0].batch, pack);
  assert.deepEqual(await (await send(path, "PUT", input)).json(), receipt);
  assert.deepEqual(await (await send(path + "/result")).json(), output);
  await host.close();
});

test("partitions preserve the analytic free fall mean and every seeded sample", () => {
  const a = simulate({ ...input, samples: 91 }),
    b = simulate({ ...input, offset: 91, samples: 109 });
  assert.ok(Math.abs(a.sum + b.sum - simulate(input).sum) < 1e-10);
  assert.equal(simulate({ ...input, variation: 0 }).max, Math.sqrt(20 / 9.81));
  assert.equal(Math.max(a.max, b.max), simulate(input).max);
});

test("only approved Comfy node classes, file aliases and recipes reach a graph", () => {
  const id = randomUUID();
  const base = {
    kind: "image",
    recipe: "generate",
    side: 256,
    seed: 0,
    steps: 8,
    prompt: "soft light",
    model: "scene",
    color: "#aa77ff",
    amount: 0.4,
    negative: "",
  };
  assert.equal(request.safeParse(base).success, true);
  const { prompt, end } = graph(id, base, null, null, "studio.safetensors");
  assert.equal(prompt[end].class_type, "SaveImage");
  assert.equal(prompt["1"].inputs.ckpt_name, "studio.safetensors");
  assert.ok(
    Object.values(prompt).some(
      (n) => n.class_type === "KSampler" && n.inputs.steps === 8,
    ),
  );
  assert.ok(!request.safeParse({ ...base, nodes: {} }).success);
  assert.ok(!request.safeParse({ ...base, model: "outside/file" }).success);
  assert.throws(() => raster(Buffer.alloc(32), 256), /OUTPUT/);
});
