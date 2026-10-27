import type { UiDesign } from "./uiDesign";
import theme from "tailwindcss/theme.css?raw";
import preflight from "tailwindcss/preflight.css?raw";
import postcss from "postcss";
import valueParser from "postcss-value-parser";
const cache = new Map<string, Promise<string>>();
export function designAssetValue(
  value: string,
  mapping: ReadonlyMap<string, string>,
) {
  if (!mapping.size) return value;
  const parsed = valueParser(value);
  parsed.walk((node) => {
    if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
    const child = node.nodes[0];
    if (
      node.nodes.length === 1 &&
      child &&
      (child.type === "word" || child.type === "string")
    ) {
      const replacement = mapping.get(child.value);
      if (replacement !== undefined) {
        child.type = "string";
        (child as valueParser.StringNode).quote = '"';
        child.value = replacement
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/[\r\n\f]/g, "%0A");
      }
    }
    return false;
  });
  return parsed.toString();
}
export function designAssetCss(
  css: string,
  mapping: ReadonlyMap<string, string>,
) {
  if (!mapping.size) return css;
  const root = postcss.parse(css, { from: undefined });
  root.walkDecls((declaration) => {
    declaration.value = designAssetValue(declaration.value, mapping);
  });
  return root.toString();
}
export function designViewportValue(value: string, height: number) {
  const parsed = valueParser(value);
  parsed.walk((node) => {
    if (node.type === "function" && node.value.toLowerCase() === "url")
      return false;
    if (node.type === "word") {
      const unit = node.value.match(
        /^(-?(?:\d+(?:\.\d*)?|\.\d+))(?:dvh|svh|lvh|vh)$/,
      );
      if (unit) node.value = `${(Number(unit[1]) * height) / 100}px`;
    }
  });
  return parsed.toString();
}
export function designViewportCss(css: string, height: number) {
  const root = postcss.parse(css, { from: undefined });
  root.walkDecls((declaration) => {
    declaration.value = designViewportValue(declaration.value, height);
  });
  return root.toString();
}
export function designAtViewport(design: UiDesign, height: number): UiDesign {
  return {
    ...design,
    elements: Object.fromEntries(
      Object.entries(design.elements ?? {}).map(([id, element]) => [
        id,
        element.style
          ? {
              ...element,
              style: Object.fromEntries(
                Object.entries(element.style).map(([property, value]) => [
                  property,
                  designViewportValue(value, height),
                ]),
              ),
            }
          : element,
      ]),
    ),
  };
}
export function compileUiDesign(design: UiDesign): Promise<string> {
  const classes = [
    ...new Set(
      Object.values(design.elements ?? {})
        .flatMap((element) => (element.className ?? "").split(/\s+/))
        .filter(Boolean),
    ),
  ].sort();
  const key = JSON.stringify([classes, design.css ?? ""]);
  const known = cache.get(key);
  if (known) return known;
  // Compiler is part of the shipped bundle. No CDN, plugin loading, or source execution.
  const result = import("tailwindcss").then(async ({ compile }) => {
    const authored = postcss.parse(design.css ?? "", { from: undefined });
    authored.walkAtRules((rule) => {
      if (
        ["import", "plugin", "config", "source", "reference"].includes(
          rule.name.toLowerCase(),
        )
      )
        throw Error(
          `@${rule.name} 외부 설정은 시안에서 불러오지 않습니다. 필요한 CSS를 원문에 포함하세요.`,
        );
    });
    const compiler = await compile(
      `@layer theme, base, components, utilities;\n@layer theme {${theme}}\n@layer base {${preflight}}\n@tailwind utilities;\n${authored.toString()}`,
    );
    return compiler.build(classes);
  });
  cache.set(key, result);
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  void result.catch(() => cache.delete(key));
  return result;
}
