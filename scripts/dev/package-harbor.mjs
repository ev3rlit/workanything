import { mkdir, writeFile } from "node:fs/promises";
import { packageHarbor } from "../../packages/harbor-plugin/build.mjs";
const dir = ".analysis/canvas-ade";
const pkg = await packageHarbor();
await mkdir(dir, { recursive: true });
const path = dir + "/harbor.json";
await writeFile(path, JSON.stringify(pkg) + "\n");
console.log(
  pkg.id,
  pkg.packageVersion,
  path,
  Buffer.byteLength(pkg.assets[0].text),
  "HTML bytes",
);
