import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

/** Fixed compiler declarations are build inputs, never fetched from a vendor at runtime. */
export function ideLanguageLibraries(): Record<string, string> {
  const require = createRequire(import.meta.url),
    root = dirname(require.resolve("typescript-language-service/package.json"));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (pkg.version !== "6.0.3")
    throw Error("IDE 언어 API는 TypeScript 6.0.3 고정 배포본이 필요합니다.");
  const libraries: Record<string, string> = {};
  const visit = (name: string) => {
    if (Object.hasOwn(libraries, `/lib/${name}`)) return;
    if (!/^lib\.[a-z0-9.]+\.d\.ts$/.test(name))
      throw Error("기본 언어 선언 파일 경로가 유효하지 않습니다.");
    const source = readFileSync(join(root, "lib", name), "utf8");
    libraries[`/lib/${name}`] = source;
    for (const match of source.matchAll(/<reference lib="([a-z0-9.]+)"/g))
      visit(`lib.${match[1]}.d.ts`);
  };
  visit("lib.es2022.full.d.ts");
  return libraries;
}
export default function ideLanguageAssets(): Plugin {
  const libraries = ideLanguageLibraries();
  const publicId = "virtual:wa-ide-language-libs",
    internal = "\0" + publicId;
  return {
    name: "workanything-ide-language-libs",
    resolveId(id) {
      return id === publicId ? internal : undefined;
    },
    load(id) {
      return id === internal
        ? `export default ${JSON.stringify(libraries)};`
        : undefined;
    },
  };
}
