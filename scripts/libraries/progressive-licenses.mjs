/** Preserve notices from the installed, locked packages actually read by the iframe build. */
import { build } from "esbuild";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const result = await build({
  absWorkingDir: root,
  entryPoints: ["apps/web/src/progressive-frame.tsx"],
  bundle: true,
  write: false,
  metafile: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "inline",
});
const packageRoots = new Set([join(root, "node_modules/tailwindcss")]);
const fallbackRoot = join(root, "docs/features/progressive-ui/upstream-licenses");
const fallbacks = {
  "embla-carousel": { file: "embla-carousel-LICENSE", source: "https://raw.githubusercontent.com/davidjerleke/embla-carousel/0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54/LICENSE" },
  "embla-carousel-react": { file: "embla-carousel-LICENSE", source: "https://raw.githubusercontent.com/davidjerleke/embla-carousel/0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54/LICENSE" },
  "embla-carousel-reactive-utils": { file: "embla-carousel-LICENSE", source: "https://raw.githubusercontent.com/davidjerleke/embla-carousel/0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54/LICENSE" },
  "react-remove-scroll-bar": { file: "react-remove-scroll-bar-LICENSE", source: "https://raw.githubusercontent.com/theKashey/react-remove-scroll-bar/8ca9ba5ea52de03308fe8ced94f7b159a44d28ff/LICENSE", note: "npm tarball has no LICENSE. Its gitHead b3b1287aad81def2e2ae707274b74531b61ddbaf is unavailable publicly; this is the pinned official upstream license, not a tarball file." },
};
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes("node_modules/")) continue;
  let directory = dirname(resolve(root, input));
  while (directory.startsWith(root)) {
    try { const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8")); if (manifest.name) { packageRoots.add(directory); break; } directory = dirname(directory); }
    catch { directory = dirname(directory); }
  }
}
const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
const packages = [];
const notices = ["WorkAnything Progressive UI fixed renderer - third-party notices", "Generated from installed packages consumed by esbuild and Tailwind CSS.", "Generated modules retain esbuild legal comments. License texts below are preserved verbatim.", ""];
for (const directory of [...packageRoots].sort()) {
  const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  const files = (await readdir(directory)).filter((name) => /^(licen[cs]e|notice|copying)(\.|$)/i.test(name));
  const fallback = !files.length ? fallbacks[manifest.name] : undefined;
  if (!files.length && !fallback) throw new Error(`License text not found: ${manifest.name}`);
  if (fallback) files.push(fallback.file);
  const item = { name: manifest.name, version: manifest.version, license: manifest.license, packageLockPath: relative(root, directory), integrity: lock.packages[relative(root, directory)]?.integrity, notices: [] };
  notices.push(`===== ${manifest.name}@${manifest.version} (${manifest.license}) =====`);
  for (const file of files.sort()) {
    const bytes = await readFile(join(fallback ? fallbackRoot : directory, file));
    item.notices.push({ file, ...(fallback ?? {}), sha256: createHash("sha256").update(bytes).digest("hex") });
    notices.push(`--- ${file} ---`, bytes.toString("utf8"), "");
  }
  packages.push(item);
}
const output = join(root, "docs/features/progressive-ui");
await writeFile(join(output, "third-party-notices.txt"), notices.join("\n"));
await writeFile(join(output, "dependencies-lock.json"), JSON.stringify({ schemaVersion: 1, packages, bundle: { bytes: result.outputFiles[0].contents.length, sha256: createHash("sha256").update(result.outputFiles[0].contents).digest("hex") } }, null, 2) + "\n");
console.log(JSON.stringify({ packages: packages.length, noticesBytes: Buffer.byteLength(notices.join("\n")), runtimeBytes: result.outputFiles[0].contents.length }));
