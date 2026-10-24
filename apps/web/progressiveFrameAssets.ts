import type { Plugin } from "vite";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

/** Bundle only trusted product code as a self-contained opaque-frame script. */
export default function progressiveFrameAssets(): Plugin {
  const virtual = "virtual:progressive-frame-runtime";
  return {
    name: "workanything-progressive-frame",
    resolveId(id) {
      if (id === virtual) return `\0${virtual}`;
    },
    async load(id) {
      if (id !== `\0${virtual}`) return;
      const result = await build({
        entryPoints: [fileURLToPath(new URL("./src/progressive-frame.tsx", import.meta.url))],
        bundle: true,
        write: false,
        format: "iife",
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        minify: true,
        define: { "process.env.NODE_ENV": '"production"' },
        legalComments: "inline",
      });
      for (const name of Object.keys(result.metafile?.inputs ?? {})) this.addWatchFile(name);
      return `export default ${JSON.stringify(result.outputFiles[0].text)};`;
    },
  };
}
