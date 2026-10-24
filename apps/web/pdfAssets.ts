import type { Plugin } from "vite";
import { createRequire } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Ship PDF.js CMaps/fonts/decoders and their licenses from this installation, never a CDN. */
export default function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url),
    root = dirname(require.resolve("pdfjs-dist/package.json"));
  const version = String(require("pdfjs-dist/package.json").version),
    prefix = `/pdfjs/${version}/`;
  let entries: Map<string, string>;
  const files = async () => {
    if (entries) return entries;
    entries = new Map([["LICENSE", join(root, "LICENSE")]]);
    const walk = async (relative: string) => {
      for (const entry of await readdir(join(root, relative), {
        withFileTypes: true,
      })) {
        const name = `${relative}/${entry.name}`;
        if (entry.isDirectory()) await walk(name);
        else if (entry.isFile()) entries.set(name, join(root, name));
      }
    };
    for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"])
      await walk(folder);
    return entries;
  };
  return {
    name: "workanything-pdf-assets",
    async configureServer(server) {
      const entries = await files();
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split("?")[0];
        if (!url?.startsWith(prefix)) return next();
        let name: string;
        try {
          name = decodeURIComponent(url.slice(prefix.length));
        } catch {
          response.statusCode = 400;
          response.end();
          return;
        }
        const source = entries.get(name);
        if (!source) {
          response.statusCode = 404;
          response.end();
          return;
        }
        void readFile(source)
          .then((bytes) => {
            response.setHeader(
              "Content-Type",
              name.endsWith(".wasm")
                ? "application/wasm"
                : name.endsWith(".mjs") || name.endsWith(".js")
                  ? "text/javascript"
                  : name.includes("LICENSE")
                    ? "text/plain; charset=utf-8"
                    : "application/octet-stream",
            );
            response.setHeader(
              "Cache-Control",
              "public, max-age=31536000, immutable",
            );
            response.end(bytes);
          })
          .catch(() => {
            response.statusCode = 500;
            response.end();
          });
      });
    },
    async generateBundle() {
      for (const [name, path] of await files())
        this.emitFile({
          type: "asset",
          fileName: `pdfjs/${version}/${name}`,
          source: await readFile(path),
        });
    },
  };
}
