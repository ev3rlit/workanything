import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const destination = path.join(root, "apps/web/public/html-templates");
const vendor = path.join(destination, "vendor/three.js");
const names = ["Scene", "Color", "PerspectiveCamera", "WebGLRenderer", "Mesh", "BoxGeometry", "MeshLambertMaterial", "MeshBasicMaterial", "HemisphereLight", "DirectionalLight", "Raycaster", "Vector2", "REVISION"];
const sha = value => createHash("sha256").update(value).digest("hex");
await mkdir(path.dirname(vendor), { recursive: true });
if (process.env.WA_TEMPLATE_THREE_SOURCE) {
  const source = path.resolve(process.env.WA_TEMPLATE_THREE_SOURCE);
  for (const [file, digest] of [["three.module.js", "9052042d676cb0fdc1ddfefe193053f34b7ac0513a616fdac4535d49987812ea"], ["three.core.js", "9edde002b066a9a05676a6127f67735b62baf399bdea529f2f7e31657da769e6"]])
    if (sha(await readFile(path.join(source, "build", file))) !== digest) throw Error("고정한 Three.js 0.186.1 원본과 다릅니다.");
  const generated = await build({ stdin: { contents: `export {${names.join(",")}} from './three.module.js';`, resolveDir: path.join(source, "build"), sourcefile: "minecraft-three.js" }, bundle: true, write: false, format: "esm", minify: true, platform: "browser", target: "es2022", legalComments: "inline" });
  await writeFile(vendor, generated.outputFiles[0].contents);
  await writeFile(path.join(destination, "vendor/LICENSE.txt"), await readFile(path.join(source, "LICENSE")));
}
const bundled = await build({ stdin: { contents: `import * as THREE from './three.js'; globalThis.THREE=THREE;`, resolveDir: path.dirname(vendor), sourcefile: "html-three-runtime.js" }, bundle: true, write: false, format: "iife", minify: true, platform: "browser", target: "es2022", legalComments: "inline" });
const source = await readFile(path.join(root, "apps/web/templates/minecraft.html"), "utf8");
const license = await readFile(path.join(destination, "vendor/LICENSE.txt"), "utf8");
const html = source.replace("<!-- THREE_VENDOR -->", () => `<script>${bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script>`) + `\n<!-- Three.js 0.186.1\n${license}\n-->\n`;
const bytes = Buffer.from(html);
if (bytes.length > 1_000_000) throw Error("단일 HTML 크기 제한을 초과했습니다.");
await writeFile(path.join(destination, "threejs.html"), bytes);
await writeFile(path.join(destination, "threejs.json"), JSON.stringify({ version: 1, bytes: bytes.length, sha256: sha(bytes), source: "apps/web/templates/minecraft.html", sourceSha256: sha(source), dependencies: { three: "0.186.1 MIT" }, vendorSha256: sha(await readFile(vendor)) }, null, 2) + "\n");
console.log(`Three.js 블록 게임 HTML 생성: ${bytes.length} bytes`);
const vfx = await readFile(path.join(root, "apps/web/templates/vfx.html"), "utf8");
const demo = vfx.replace("<!-- THREE_VENDOR -->", () => `<script>${bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script>`);
await writeFile(path.join(destination, "vfx.html"), demo + `\n<!-- Three.js 0.186.1\n${license}\n-->\n`);
