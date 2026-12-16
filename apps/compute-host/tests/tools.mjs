import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { computeHost } from "../server.mjs";
import { sha } from "../policy.mjs";
import { output } from "../protocol.ts";

const { WA_ADE_BLENDER, WA_ADE_SCENE, WA_ADE_COMFY, WA_ADE_EXPECTED_FRAMES } =
  process.env;
assert.ok(
  WA_ADE_BLENDER && WA_ADE_SCENE && WA_ADE_COMFY && WA_ADE_EXPECTED_FRAMES,
  "Specify WA_ADE_BLENDER, WA_ADE_SCENE, WA_ADE_COMFY and WA_ADE_EXPECTED_FRAMES",
);
const root = resolve(".analysis", "canvas-ade", "computing-" + Date.now());
mkdirSync(root, { recursive: true, mode: 0o700 });
console.log(root);
const scene = join(root, "studio.blend");
copyFileSync(WA_ADE_SCENE, scene);
const origin = "http://127.0.0.1:4553";
const host = computeHost({
  name: "Studio",
  root,
  origin,
  render: {
    executable: WA_ADE_BLENDER,
    engine: "BLENDER_WORKBENCH",
    threads: 2,
    scenes: [{ name: "Studio", file: scene, first: 1, last: 4 }],
  },
  images: { port: Number(WA_ADE_COMFY), maxSide: 1536 },
});
const log = {
  at: new Date(),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  assets: [],
  checks: [],
};
function pass(s) {
  log.checks.push(s);
  console.log(s);
}
const compare = (a, b) => {
  assert.equal(a.length, b.length);
  let count = 0,
    sum = 0,
    max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > max) max = d;
    if (d) count++;
  }
  return { changed: count, mae: sum / a.length, max };
};
const pixels = (input) => {
  const path = join(root, "decode.png");
  writeFileSync(path, input);
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-i",
      path,
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { maxBuffer: 64000000, timeout: 10000 },
  );
};
try {
  await new Promise((resolve, reject) =>
    host.server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const authorization =
    "Bearer " +
    readFileSync(join(root, "pair.txt"), "utf8").trim().split("#")[1];
  const send = async (path, body, status = 200) => {
    const r = await fetch(
      "http://127.0.0.1:" + host.server.address().port + "/v1/" + path,
      {
        method: body ? "PUT" : "GET",
        headers: { origin, authorization, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    assert.equal(r.status, status);
    return r.json();
  };
  const run = async (input, expected) => {
    const path = "jobs/" + randomUUID();
    let row = await send(path, input);
    while (row.status === "queued" || row.status === "running") {
      await delay(120);
      row = await send(path);
    }
    if (expected) {
      assert.equal(row.status, "failed");
      assert.equal(row.code, expected);
      return;
    }
    assert.equal(row.status, "done", JSON.stringify(row));
    assert.deepEqual(await send(path, input), row);
    const result = output.parse(await send(path + "/result"));
    const { image, ...meta } = result;
    const { bytes, ...dimensions } = image;
    const file = Buffer.from(bytes, "base64");
    assert.equal(sha(file), image.sha256);
    log.assets.push({
      ...meta,
      ...dimensions,
      duration: row.ended - row.started,
      request: row.digest,
    });
    writeFileSync(
      join(root, (result.recipe || "frame" + result.frame) + ".png"),
      file,
    );
    return pixels(file);
  };
  const { render } = await send("capabilities");
  const revision = render.scenes[0].revision;
  const request = {
    kind: "render",
    engine: render.engine,
    scene: "Studio",
    revision,
    frame: 1,
  };
  assert.equal(revision, sha(readFileSync(WA_ADE_SCENE)));
  await send("jobs/" + randomUUID(), { ...request, frame: 5 }, 403);
  await run({ ...request, revision: "0".repeat(64) }, "SOURCE_CHANGED");
  pass(
    "Registered file SHA-256, unapproved frame refused, stale revision failed before rendering",
  );
  const frames = [];
  for (const frame of [1, 4]) {
    const p = await run({ ...request, frame });
    frames.push(p);
    const expected = pixels(
      readFileSync(join(WA_ADE_EXPECTED_FRAMES, "frame_000" + frame + ".png")),
    );
    const diff = compare(p, expected);
    pass(
      "Workbench frame " +
        frame +
        " vs direct Blender/FFmpeg RGB " +
        JSON.stringify(diff),
    );
    assert.ok(diff.mae < 0.05);
  }
  const animation = compare(...frames);
  assert.ok(animation.changed > 10000);
  assert.equal(revision, sha(readFileSync(scene)));
  pass(
    "Different camera frames and intact source " + JSON.stringify(animation),
  );
  const source = readFileSync("apps/web/public/ade/lumi-sprout.png");
  const reference = readFileSync("apps/web/public/ade/lumi-lantern.png");
  const base = {
    kind: "image",
    recipe: "invert",
    source: source.toString("base64"),
    side: 256,
    amount: 0.3,
    color: "#baccdd",
    prompt: "soft light",
    negative: "",
    seed: 15,
    steps: 5,
  };
  const original = pixels(source),
    inverted = await run({ ...base, side: 1256 });
  assert.equal(inverted.length, 1256 * 1256 * 3);
  const transformed = await run({
    ...base,
    recipe: "blend",
    side: 256,
    reference: reference.toString("base64"),
  });
  assert.equal(transformed.length, 256 * 256 * 3);
  const referenceOnly = await run({
    ...base,
    recipe: "blend",
    side: 256,
    amount: 1,
    reference: reference.toString("base64"),
  });
  assert.ok(compare(transformed, referenceOnly).changed > 30000);
  const second = await run({
    ...base,
    recipe: "blend",
    side: 256,
    amount: 0,
    reference: reference.toString("base64"),
  });
  const independent = Buffer.from(
    second.map((v, i) => Math.floor(v * 0.7 + referenceOnly[i] * 0.3)),
  );
  const blend = compare(transformed, independent);
  assert.ok(blend.max <= 2);
  pass(
    "ComfyUI ImageBlend at 0, 0.3 and 1 vs independent RGB " +
      JSON.stringify(blend),
  );
  for (const recipe of ["tint", "quantize", "blur", "invert"]) {
    const result = await run({ ...base, recipe });
    const diff = compare(second, result);
    assert.ok(diff.changed > 1000);
    if (recipe === "invert")
      assert.ok(
        compare(
          result,
          second.map((v) => 255 - v),
        ).max <= 1,
      );
    pass("ComfyUI " + recipe + " " + JSON.stringify(diff));
  }
  assert.equal(
    sha(pixels(readFileSync("apps/web/public/ade/lumi-sprout.png"))),
    sha(original),
  );
  pass(
    "Original unchanged; keyed job retries returned the original completed receipts",
  );
  writeFileSync(join(root, "result.json"), JSON.stringify(log, null, 2) + "\n");
} finally {
  await host.close();
}
