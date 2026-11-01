import postcss from "postcss";
import valueParser from "postcss-value-parser";
import { fileCall } from "./projectFiles";
export function resourcePath(base: string, value: string) {
  if (/^(?:[a-z][\w+.-]*:|\/\/|\/)/i.test(value))
    throw Error("미리보기는 연결 폴더의 상대 자원만 읽습니다.");
  const parts = base.split("/").slice(0, -1);
  for (const segment of decodeURIComponent(value.split(/[?#]/)[0]).split("/")) {
    if (segment === "..") {
      if (!parts.length) throw Error("폴더 밖 자원입니다.");
      parts.pop();
    } else if (segment && segment !== ".") parts.push(segment);
  }
  return parts.join("/");
}
export async function linkedHtml(
  project: string,
  id: string,
  relative: string,
  source: string,
) {
  const cache = new Map<string, Promise<{ url: string; text?: string }>>();
  let bytes = 0;
  const read = (path: string) => {
    if (!cache.has(path)) {
      if (cache.size >= 64) throw Error("미리보기 자원은 64개까지 지원합니다.");
      cache.set(
        path,
        fileCall<{ url: string; text?: string }>("resource", {
          project,
          id,
          relative: path,
        }).then((value) => {
          bytes += value.url.length;
          if (bytes > 24 * 1024 * 1024)
            throw Error("미리보기 자원 크기를 초과했습니다.");
          return value;
        }),
      );
    }
    return cache.get(path)!;
  };
  const resource = async (base: string, value: string) =>
    value.startsWith("data:") || value.startsWith("#")
      ? value
      : (await read(resourcePath(base, value))).url;
  const css = async (
    base: string,
    text: string,
    ancestors: string[] = [],
  ): Promise<string> => {
    if (ancestors.includes(base)) throw Error("CSS 가져오기가 순환합니다.");
    const root = postcss.parse(text);
    const imports: import("postcss").AtRule[] = [];
    root.walkAtRules("import", (rule) => {
      imports.push(rule);
    });
    for (const rule of imports) {
      const parsed = valueParser(rule.params),
        first = parsed.nodes[0];
      const url =
        first?.type === "string"
          ? first.value
          : first?.type === "function" && first.value === "url"
            ? valueParser.stringify(first.nodes).replace(/^["']|["']$/g, "")
            : "";
      if (!url) throw Error("CSS import 경로를 읽을 수 없습니다.");
      if (parsed.nodes.slice(1).some((n) => n.type !== "space"))
        throw Error("조건부 CSS import는 아직 지원하지 않습니다.");
      const path = resourcePath(base, url),
        result = await read(path);
      rule.replaceWith(
        postcss.parse(await css(path, result.text ?? "", [...ancestors, base])),
      );
    }
    const declarations: import("postcss").Declaration[] = [];
    root.walkDecls((decl) => {
      declarations.push(decl);
    });
    for (const decl of declarations) {
      const parsed = valueParser(decl.value),
        nodes: valueParser.FunctionNode[] = [];
      parsed.walk((node) => {
        if (node.type === "function" && node.value === "url") nodes.push(node);
      });
      for (const node of nodes) {
        const url = valueParser
          .stringify(node.nodes)
          .replace(/^["']|["']$/g, "");
        node.nodes = [
          {
            type: "string",
            quote: '"',
            value: await resource(base, url),
            sourceIndex: 0,
            sourceEndIndex: 0,
          },
        ];
      }
      decl.value = parsed.toString();
    }
    return root.toString();
  };
  const doc = new DOMParser().parseFromString(source, "text/html");
  doc
    .querySelectorAll("base,meta[http-equiv],iframe,object,embed")
    .forEach((node) => node.remove());
  for (const node of doc.querySelectorAll("link")) {
    if (node.rel !== "stylesheet") {
      node.remove();
      continue;
    }
    const path = resourcePath(relative, node.getAttribute("href") ?? ""),
      result = await read(path);
    const style = doc.createElement("style");
    style.textContent = await css(path, result.text ?? "");
    node.replaceWith(style);
  }
  for (const node of doc.querySelectorAll("style"))
    node.textContent = await css(relative, node.textContent ?? "");
  for (const node of doc.querySelectorAll("[style]"))
    node.setAttribute(
      "style",
      await css(relative, node.getAttribute("style")!),
    );
  for (const node of doc.querySelectorAll("[src]")) {
    node.setAttribute(
      "src",
      await resource(relative, node.getAttribute("src")!),
    );
  }
  doc
    .querySelectorAll("[srcset]")
    .forEach((node) => node.removeAttribute("srcset"));
  doc
    .querySelectorAll("a[href]")
    .forEach((node) => node.removeAttribute("href"));
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content =
    "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
  doc.head.prepend(policy);
  const escape = doc.createElement("script");
  escape.textContent =
    'window.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();parent.postMessage({type:"wa-linked-file-escape"},"*")}},true);';
  doc.head.append(escape);
  return "<!doctype html>" + doc.documentElement.outerHTML;
}
