import { randomUUID, createHash } from "node:crypto";
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { resolve, join } from "node:path";
import { linuxHost } from "./ade-linux-compute.mjs";

const root = resolve(".analysis/canvas-ade", "linux-render-" + Date.now());
await mkdir(root, { recursive: true });
console.log(root);
const evidence = { at: new Date(), checks: [] };
const mark = (text) => {
  evidence.checks.push(text);
  console.log(text);
};
const host = await linuxHost({
  page: { url: () => "http://127.0.0.1:4780" },
  mark,
  evidence,
});
try {
  const { render, protocol } = await host.request("/v1/capabilities");
  assert.equal(protocol, 1);
  const path = "/v1/jobs/" + randomUUID();
  const input = {
    kind: "render",
    scene: "정원",
    revision: render.scenes[0].revision,
    engine: render.engine,
    frame: 4,
  };
  let row = await host.request(path, input);
  for (let i = 0; i < 360 && ["running", "queued"].includes(row.status); i++) {
    await delay(520);
    row = await host.request(path);
  }
  assert.equal(row.status, "done", row.code);
  const output = await host.request(path + "/result");
  assert.equal(output.revision, input.revision);
  assert.equal(output.frame, 4);
  const { bytes, ...info } = output.image;
  const png = Buffer.from(bytes, "base64");
  const digest = createHash("sha256").update(png).digest("hex");
  assert.equal(info.sha256, digest);
  assert.equal(png.readUInt32BE(16), info.width);
  assert.equal(png.readUInt32BE(20), info.height);
  evidence.render = {
    ...info,
    ...input,
    ms: row.ended - row.started,
    version: output.version,
  };
  await writeFile(join(root, "frame4.png"), png);
  mark("verified Linux rendered PNG hash, source revision and selected frame");
  const second = "/v1/jobs/" + randomUUID();
  const simulation = {
    kind: "simulation",
    samples: 50000000,
    seed: 12,
    offset: 0,
    gravity: 9.81,
    height: 10,
    variation: 0.2,
  };
  const pending = await host.request(second, simulation);
  assert.equal(pending.status, "running");
  await host.restart();
  assert.deepEqual(await host.request(path, input), row);
  assert.equal((await host.request(path + "/result")).image.sha256, digest);
  assert.equal((await host.request(second, simulation)).status, "interrupted");
  mark(
    "worker process killed during a CPU task; recovered completed output and identical receipt, interrupted task was not run again",
  );
  await writeFile(
    join(root, "result.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
} finally {
  await host.stop();
}
