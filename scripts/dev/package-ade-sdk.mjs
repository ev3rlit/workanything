// Exercise the published shape in an isolated consumer. No lifecycle scripts, registry, or workspace links.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const root = process.cwd(),
  source = resolve("packages/ade-sdk"),
  out = resolve(".analysis/canvas-ade");
const read = (p) => readFile(p, "utf8"),
  save = (p, v) => writeFile(p, JSON.stringify(v, null, 2) + "\n");
const run = (cwd, cmd, ...args) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
const sdk = JSON.parse(await read(join(source, "package.json")));
const staged = await mkdtemp(join(out, "pack-"));
const paths = Object.keys(sdk.exports).map((name) => [
  name,
  name === "." ? "index" : name.slice(2),
]);
const modules = [
  "images",
  "host",
  "decision",
  "graph",
  "tool",
  "object",
  "catalog",
  "index",
  "routes",
  "values",
];
await mkdir(join(staged, "dist"));
await mkdir(join(staged, "examples"));
for (const name of modules)
  for (const ext of [".js", ".d.ts"]) {
    const file = name + ext;
    await copyFile(join(out, "sdk/dist", file), join(staged, "dist", file));
  }
const examples = ["consumer.ts", "renderer.ts", "meter.ts"];
for (const name of examples)
  await copyFile(
    join(source, "examples", name),
    join(staged, "examples", name),
  );
await copyFile(join(source, "README.md"), join(staged, "README.md"));
await save(join(staged, "package.json"), {
  name: sdk.name,
  version: sdk.version,
  type: "module",
  private: true,
  exports: Object.fromEntries(
    paths.map(([key, name]) => [
      key,
      { types: "./dist/" + name + ".d.ts", import: "./dist/" + name + ".js" },
    ]),
  ),
});
const [info] = JSON.parse(
  run(
    staged,
    "npm",
    "pack",
    "--ignore-scripts",
    "--offline",
    "--json",
    "--pack-destination",
    out,
  ),
);
const artifact = join(out, info.filename);
console.log(artifact);
if (process.argv.includes("--test")) {
  const work = await mkdtemp(join(tmpdir(), "wa-ade-consumer-"));
  await save(join(work, "package.json"), {
    name: "isolated-consumer",
    type: "module",
    private: true,
  });
  run(
    work,
    "npm",
    "install",
    "--no-audit",
    "--no-fund",
    "--offline",
    "--ignore-scripts",
    artifact,
  );
  const installed = join(work, "node_modules", sdk.name);
  assert.equal(
    await realpath(installed),
    join(await realpath(work), "node_modules", sdk.name),
  );
  for (const name of examples)
    await copyFile(join(installed, "examples", name), join(work, name));
  await save(join(work, "tsconfig.json"), {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      types: [],
      strict: true,
      noEmitOnError: true,
      outDir: "dist",
    },
  });
  try {
    run(work, join(root, "node_modules/.bin/tsc"), "-p", "tsconfig.json");
  } catch (error) {
    console.error(error.stdout);
    throw error;
  }
  const { publication, ...report } = JSON.parse(
    run(work, process.execPath, "dist/consumer.js"),
  );
  assert.equal(publication.edition.id, "sample.scale");
  const pack = join(out, "sample.wa-pack.json");
  await save(pack, publication);
  assert.deepEqual(report, {
    experience: [100, 125, 156, 195],
    readings: [12.5, 18],
    activity: ["request", "state", "reply"],
    remaining: { objects: 0, connections: 0, inFlight: 0 },
  });
  const { readImageSet, imageReply } = await import(
    pathToFileURL(join(installed, "dist/images.js"))
  );
  const png = await readFile(join(root, "apps/web/public/ade/lumi-sprout.png"));
  const image = await imageReply("이미지 검토", [
    {
      title: "새싹",
      prompt: "숲의 빛",
      file: new Blob([png], { type: "image/png" }),
    },
  ]);
  assert.equal(
    readImageSet(image.text).variants[0].sha256,
    createHash("sha256").update(png).digest("hex"),
  );
  const { create } = await import(pathToFileURL(join(work, "dist/meter.js")));
  const manifest = create(await read(join(work, "dist/renderer.js")));
  const result = join(out, "meter.json");
  await save(result, manifest);
  const hash = async (path) =>
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  const evidence = {
    imageReply: readImageSet(image.text).variants[0].sha256,
    at: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    typescript: run(work, join(root, "node_modules/.bin/tsc"), "-v").trim(),
    archive: info.filename,
    sha256: await hash(artifact),
    packageFiles: info.files.map((item) => item.path),
    extensionSha256: await hash(result),
    packSha256: await hash(pack),
    contentSha256: publication.digest,
    offlineInstall: true,
    strictTypes: true,
    ...report,
  };
  await save(join(out, "sdk-consumer.json"), evidence);
  console.log(evidence);
}
