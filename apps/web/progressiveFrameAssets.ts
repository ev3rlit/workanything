import type { Plugin } from "vite";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

/** Bundle only trusted product code as a self-contained opaque-frame script. */
export default function progressiveFrameAssets(): Plugin {
  const virtual = "virtual:progressive-frame-runtime";
  const root = fileURLToPath(new URL("../../", import.meta.url));
  return {
    name: "workanything-progressive-frame",
    resolveId(id) {
      if (id === virtual) return `\0${virtual}`;
    },
    async load(id) {
      if (id !== `\0${virtual}`) return;
      const result = await build({
        absWorkingDir: root,
        entryPoints: [
          fileURLToPath(
            new URL("./src/progressive-frame.tsx", import.meta.url),
          ),
        ],
        bundle: true,
        metafile: true,
        write: false,
        format: "iife",
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        minify: true,
        define: { "process.env.NODE_ENV": '"production"' },
        legalComments: "inline",
      });
      for (const name of Object.keys(result.metafile?.inputs ?? {}))
        this.addWatchFile(resolve(root, name));
      return `export default ${JSON.stringify(result.outputFiles[0].text)};`;
    },
  };
}
