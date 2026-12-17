import type { Plugin } from "vite";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { readdir, readFile } from "node:fs/promises";

/** Bundle only trusted product code as a self-contained opaque-frame script. */
async function thirdParty(root: string, files: string[]) {
  const packages = new Set<string>();
  for (const file of files) {
    const match = file
      .replaceAll("\\", "/")
      .match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match) packages.add(match[1]);
  }
  const notes: string[] = [];
  for (const folder of [...packages].sort()) {
    const dir = resolve(root, folder);
    const info = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    if (info.name?.startsWith("@workanything/")) continue;
    const names = (await readdir(dir))
      .filter((name) =>
        /^(license|licence|notice|copyright)(\..*)?$/i.test(name),
      )
      .sort();
    notes.push(
      info.name + " " + info.version + " (" + String(info.license) + ")",
    );
    // Two locked indirect dependencies ship their notices in source headers.
    if (info.name === "seedrandom") {
      const header = (await readFile(join(dir, "seedrandom.js"), "utf8")).split(
        "*/",
      )[0];
      const alea = (await readFile(join(dir, "lib/alea.js"), "utf8")).split(
        "(function",
      )[0];
      if (
        !header.includes("Permission is hereby granted") ||
        !alea.includes("Copyright (C)")
      )
        throw Error("seedrandom 라이선스 변경");
      notes.push(header, alea);
      continue;
    }
    if (info.name === "javascript-natural-sort" && info.license === "MIT") {
      const header = (
        await readFile(join(dir, "naturalSort.js"), "utf8")
      ).split("*/")[0];
      const license = await readFile(
        resolve(root, "node_modules/three/LICENSE"),
        "utf8",
      );
      const start = license.indexOf("Permission is hereby granted");
      if (!header.includes("Jim Palmer") || start < 0)
        throw Error("MIT 고지를 확인하세요.");
      notes.push(header, license.slice(start));
      continue;
    }
    if (!names.length) throw Error("배포용 라이선스 확인 필요 · " + info.name);
    for (const name of names)
      notes.push(await readFile(join(dir, name), "utf8"));
  }
  return notes.join("\n\n");
}
export default function progressiveFrameAssets(): Plugin {
  const virtual = "virtual:progressive-frame-runtime";
  const portable = "virtual:ade-app-runtime";
  const react = "virtual:wa-html-react-runtime";
  const level = "virtual:wa-level-runtime";
  const root = fileURLToPath(new URL("../../", import.meta.url));
  return {
    name: "workanything-progressive-frame",
    resolveId(id) {
      if (id === virtual || id === portable || id === react || id === level)
        return `\0${id}`;
    },
    async load(id) {
      const app = id === `\0${portable}`;
      const htmlReact = id === `\0${react}`;
      const scene = id === `\0${level}`;
      if (!scene && !app && !htmlReact && id !== `\0${virtual}`) return;
      const result = await build({
        absWorkingDir: root,
        entryPoints: [
          fileURLToPath(
            new URL(
              scene
                ? "./src/ade/levels/frame.ts"
                : htmlReact
                  ? "./src/ade/live/reactRuntime.ts"
                  : app
                    ? "./src/ade/export/offline.ts"
                    : "./src/progressive-frame.tsx",
              import.meta.url,
            ),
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
      const source = result.outputFiles[0].text;
      const inputs = Object.keys(
        Object.values(result.metafile.outputs)[0].inputs,
      );
      const notices =
        scene || app || htmlReact ? await thirdParty(root, inputs) : "";
      return `export default ${JSON.stringify(source)};export const notices=${JSON.stringify(notices)};`;
    },
  };
}
