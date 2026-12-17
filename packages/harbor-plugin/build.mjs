import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL(".", import.meta.url));
const text = (path) => readFile(resolve(root, path), "utf8");

export async function packageHarbor() {
  const bundle = async (entry, format) => {
    const built = await build({
      absWorkingDir: root,
      entryPoints: [entry],
      write: false,
      bundle: true,
      format,
      target: "es2022",
      minify: true,
      legalComments: "inline",
      metafile: true,
    });
    for (const path of Object.keys(built.metafile.inputs)) {
      if (/(^|[/\\])apps[/\\]/.test(path))
        throw Error("Plugin imports host code: " + path);
    }
    return built.outputFiles[0].text;
  };
  const [source, script, notice, metadata] = await Promise.all([
    bundle("package.ts", "esm"),
    bundle("extension.ts", "iife"),
    readFile(new URL("../LICENSE", import.meta.resolve("three")), "utf8"),
    text("package.json").then(JSON.parse),
  ]);
  // Only run the local manifest factory. The WebGL bundle stays opaque here.
  const { createPackage } = await import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  );
  const pkg = createPackage(script, notice);
  if (pkg.packageVersion !== metadata.version)
    throw Error("Plugin version mismatch");
  for (const path of ["bridge.jpg", "overlook.jpg"]) {
    const base64 = await readFile(resolve(root, path), "base64");
    pkg.assets.push({ mime: "image/jpeg", path, base64 });
  }
  return pkg;
}
