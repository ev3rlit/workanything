import { expect as base } from "@playwright/test";
import { createServer } from "node:net";
import { once } from "node:events";
import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";

const expect = base.configure({ timeout: 20000 });
export async function localHost({ page, output }, name, extra = {}) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const root = join(output, "host-" + name);
  await mkdir(root, { mode: 0o700 });
  const origin = new URL(page.url()).origin;
  const settings = {
    root,
    origin,
    name,
    port,
    simulation: { maxSamples: 50000000 },
    ...extra,
  };
  const file = join(root, "packed.blend");
  if (extra.render === true) {
    assert.ok(process.env.WA_ADE_BLENDER && process.env.WA_ADE_SCENE);
    await copyFile(process.env.WA_ADE_SCENE, file);
    settings.render = {
      engine: "BLENDER_WORKBENCH",
      threads: 2,
      executable: resolve(process.env.WA_ADE_BLENDER),
      scenes: [{ name: "정원", file, first: 1, last: 24 }],
    };
  }
  const config = join(root, "config.json");
  await writeFile(config, JSON.stringify(settings), { mode: 0o600 });
  let child;
  const start = async () => {
    child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "apps/compute-host/main.mjs",
        "--config",
        config,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stderr.resume();
    const timeout = AbortSignal.timeout(15000);
    const [data] = await Promise.race([
      once(child.stdout, "data", { signal: timeout }),
      once(child, "exit", { signal: timeout }).then(() => {
        throw Error("device startup failed");
      }),
    ]);
    assert.match(data.toString(), /대기 중/);
  };
  const stop = async (signal = "SIGTERM") => {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const ended = once(child, "exit");
    child.kill(signal);
    await ended;
  };
  await start();
  const pair = async (panel) => {
    const code = (await readFile(join(root, "pair.txt"), "utf8")).trim();
    await panel.getByLabel("연결 코드", { exact: true }).fill(code);
    await panel.getByRole("button", { name: "기기 연결", exact: true }).click();
    await expect(panel.getByLabel("연결 코드", { exact: true })).toHaveValue(
      "",
    );
  };
  const audit = async (doc) => {
    const code = (await readFile(join(root, "pair.txt"), "utf8")).trim();
    const raw = JSON.stringify(doc);
    for (const term of [
      root,
      String(port) + "#",
      code.split("#")[1],
      (await readFile(join(root, "device.id"), "utf8")).trim(),
      file,
      "127.0.0.1:" + port,
      "/v1/jobs/",
    ])
      assert.ok(!raw.includes(term), "device grant or path leaked");
  };
  return { start, stop, file, name, root, pair, audit, port };
}
export async function connect(
  ctx,
  source,
  output,
  target,
  input,
  contract = "wa.number/v1",
) {
  const { read, cli, owner, canvas } = ctx;
  const binding = (doc) =>
    doc.objects.filter(
      (o) =>
        [source.id, target.id].includes(o.id) ||
        (o.data.toId === target.id && o.data.channel?.input === input),
    );
  const before = binding(await read());
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await read();
    assert.deepEqual(binding(doc), before);
    try {
      return (
        await cli(
          ...owner,
          "ade",
          "connect",
          "--canvas",
          canvas,
          "--source",
          source.id,
          "--output",
          output,
          "--target",
          target.id,
          "--input",
          input,
          "--mode",
          "state",
          "--contract",
          contract,
          "--revision",
          doc.revision,
        )
      ).link;
    } catch (e) {
      if (attempt === 4 || !e.stdout?.includes("REVISION_CONFLICT")) throw e;
    }
  }
}
