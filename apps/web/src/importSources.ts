import postcss from "postcss";
import valueParser from "postcss-value-parser";
import svgpath from "svgpath";
import type { CanvasObject } from "./document";
import type { PathPoint } from "./design";

export type ImportedResource = {
  url: string;
  filename: string;
  kind: "image" | "font";
};
export type EditableSvgPath = {
  points: Record<string, PathPoint>;
  closed: boolean;
};

/** svgpath owns parsing, shorthand expansion, affine transforms and arc conversion. */
export function editableSvgPaths(
  d: string,
  matrix?: number[],
): { paths: EditableSvgPath[]; warnings: string[] } {
  const path = svgpath(d);
  if ((path as typeof path & { err?: string }).err)
    throw new Error("SVG path 구문이 유효하지 않습니다.");
  if (matrix) path.matrix(matrix);
  path.abs().unshort().unarc();
  const paths: EditableSvgPath[] = [],
    warnings: string[] = [];
  let points: PathPoint[] = [],
    closed = false,
    count = 0;
  const add = (x: number, y: number) => {
    if (
      ![x, y].every(Number.isFinite) ||
      Math.abs(x) > 10_000_000 ||
      Math.abs(y) > 10_000_000
    )
      throw new Error("SVG 점 좌표가 허용 범위를 벗어났습니다.");
    if (++count > 4096)
      throw new Error("SVG 경로는 최대 4096개 점까지 편집합니다.");
    const point: PathPoint = {
      id: crypto.randomUUID(),
      order: points.length,
      x,
      y,
    };
    points.push(point);
    return point;
  };
  const flush = () => {
    if (points.length) {
      const first = points[0],
        last = points[points.length - 1];
      if (
        closed &&
        points.length > 1 &&
        Math.abs(first.x - last.x) < 1e-8 &&
        Math.abs(first.y - last.y) < 1e-8
      ) {
        first.inX = last.inX;
        first.inY = last.inY;
        points.pop();
      }
      paths.push({
        points: Object.fromEntries(points.map((point) => [point.id, point])),
        closed,
      });
    }
    points = [];
    closed = false;
  };
  path.iterate((segment, _index, x, y) => {
    const command = segment[0];
    if (command === "M") {
      flush();
      add(segment[1], segment[2]);
      return;
    }
    if (command === "Z" || command === "z") {
      closed = true;
      flush();
      return;
    }
    if (!points.length) add(x, y);
    const previous = points[points.length - 1];
    if (command === "L") add(segment[1], segment[2]);
    else if (command === "H") add(segment[1], y);
    else if (command === "V") add(x, segment[1]);
    else if (command === "C") {
      previous.outX = segment[1] - previous.x;
      previous.outY = segment[2] - previous.y;
      const target = add(segment[5], segment[6]);
      target.inX = segment[3] - target.x;
      target.inY = segment[4] - target.y;
    } else if (command === "Q") {
      previous.outX = ((segment[1] - previous.x) * 2) / 3;
      previous.outY = ((segment[2] - previous.y) * 2) / 3;
      const target = add(segment[3], segment[4]);
      target.inX = ((segment[1] - target.x) * 2) / 3;
      target.inY = ((segment[2] - target.y) * 2) / 3;
    } else throw new Error(`변환하지 못한 SVG segment: ${command}`);
  });
  flush();
  if (/[aA]/.test(d))
    warnings.push(
      "SVG arc는 svgpath의 cubic Bezier 근사로 변환했습니다. 원본 arc 반지름·회전 파라미터는 직접 편집하지 않습니다.",
    );
  if (paths.length > 1)
    warnings.push(
      "여러 SVG subpath를 각각 편집 가능한 하위 경로로 분리했습니다. 복합 fill의 구멍·winding 합성은 보존되지 않을 수 있습니다.",
    );
  return { paths, warnings };
}

const LOCAL_ORIGIN = "https://workanything-import.invalid/";
function logicalPath(value: string) {
  const decoded = decodeURIComponent(value).replaceAll("\\", "/");
  if (decoded.startsWith("/") || decoded.split("/").includes(".."))
    throw new Error("로컬 자산 경로가 폴더를 벗어났습니다.");
  return decoded.replace(/^\.\//, "");
}
export function importProvenance(source: string) {
  try {
    const url = new URL(source);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return ["http:", "https:"].includes(url.protocol)
      ? url.href
      : "사용자가 선택한 HTML";
  } catch {
    return source
      .replaceAll("\\", "/")
      .split("/")
      .filter(Boolean)
      .slice(-2)
      .join("/");
  }
}
async function blobData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("선택 자산을 읽지 못했습니다."));
    reader.readAsDataURL(blob);
  });
}

/** A data-only import: PostCSS and its value parser are used without plugins or JS execution. */
export async function prepareHtmlSource(
  html: string,
  source: string,
  files: File[],
) {
  const warnings: string[] = [],
    resources: ImportedResource[] = [],
    fonts: CanvasObject[] = [];
  const local = new Map<string, File>(),
    names = new Map<string, File[]>(),
    cache = new Map<string, Promise<string | undefined>>();
  let total = 0;
  if (files.length > 1024) throw new Error("HTML 자산은 최대 1024개입니다.");
  const roots = new Set(
    files.map((file) => file.webkitRelativePath.split("/")[0]).filter(Boolean),
  );
  for (const file of files) {
    if (file.size > 16 * 1024 * 1024 || (total += file.size) > 64 * 1024 * 1024)
      throw new Error("HTML 자산은 파일당 16MiB·합계 64MiB까지입니다.");
    const relative = logicalPath(file.webkitRelativePath || file.name);
    if (local.has(relative))
      throw new Error(`중복된 HTML 자산 경로: ${relative}`);
    local.set(relative, file);
    if (roots.size === 1 && file.webkitRelativePath.includes("/"))
      local.set(relative.slice(relative.indexOf("/") + 1), file);
    names.set(file.name, [...(names.get(file.name) ?? []), file]);
  }
  const base = /^https?:\/\//i.test(source)
    ? source
    : new URL(source.replaceAll("\\", "/"), LOCAL_ORIGIN).href;
  const fileFor = (raw: string, from: string) => {
    let url: URL;
    try {
      url = new URL(raw, from);
    } catch {
      return undefined;
    }
    if (url.origin !== new URL(LOCAL_ORIGIN).origin) return undefined;
    const key = decodeURIComponent(url.pathname).slice(1),
      exact = local.get(key);
    if (exact) return exact;
    const candidates = names.get(key.split("/").pop() ?? "") ?? [];
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1)
      warnings.push(`동명 자산이 여러 개여서 경로를 확인해야 합니다: ${raw}`);
    return undefined;
  };
  const read = async (
    raw: string,
    from: string,
    kind: "image" | "font" | "css",
  ): Promise<{ blob: Blob; source: string; name: string } | undefined> => {
    const file = fileFor(raw, from);
    if (file) {
      const name = file.webkitRelativePath || file.name;
      return {
        blob: file,
        name: file.name,
        source: new URL(name, LOCAL_ORIGIN).href,
      };
    }
    let url: URL;
    try {
      url = new URL(raw, from);
    } catch {
      warnings.push(`자산 경로를 해석하지 못했습니다: ${raw}`);
      return;
    }
    if (
      url.origin === new URL(LOCAL_ORIGIN).origin ||
      !["http:", "https:", "data:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      warnings.push(`선택한 폴더에서 자산을 찾지 못했습니다: ${raw}`);
      return;
    }
    if (
      url.protocol === "data:" &&
      !/^data:(?:image\/|font\/|application\/(?:font|x-font|octet-stream))/i.test(
        url.href,
      )
    ) {
      warnings.push("지원하지 않는 data 자산을 제외했습니다.");
      return;
    }
    try {
      const response = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("HTTP");
      const blob = await response.blob();
      if (
        blob.size > 16 * 1024 * 1024 ||
        (total += blob.size) > 64 * 1024 * 1024
      )
        throw new Error("SIZE");
      return {
        blob,
        source: response.url || url.href,
        name: url.pathname.split("/").pop() || `imported-${kind}`,
      };
    } catch {
      warnings.push(
        `자산을 읽지 못했습니다. CORS·접근 권한·크기를 확인하세요: ${importProvenance(url.href)}`,
      );
    }
  };
  const resource = (raw: string, from: string, kind: "image" | "font") => {
    const key = `${from}\n${raw}`;
    if (!cache.has(key))
      cache.set(
        key,
        (async () => {
          const result = await read(raw, from, kind);
          if (!result) return;
          const url = await blobData(result.blob);
          resources.push({ url, filename: result.name, kind });
          return url;
        })(),
      );
    return cache.get(key)!;
  };
  const urlNodes = (value: string) => {
    const parsed = valueParser(value),
      found: { raw: string; node: valueParser.FunctionNode }[] = [];
    parsed.walk((node) => {
      if (node.type === "function" && node.value.toLowerCase() === "url") {
        const first = node.nodes[0];
        if (
          node.nodes.length === 1 &&
          (first?.type === "string" || first?.type === "word")
        )
          found.push({ raw: first.value, node });
        else warnings.push("복잡한 CSS url 표현을 변환하지 못했습니다.");
        return false;
      }
    });
    return { parsed, found };
  };
  const css = async (
    text: string,
    from: string,
    chain: string[] = [],
  ): Promise<string> => {
    let ast;
    try {
      ast = postcss.parse(text, { from: undefined });
    } catch {
      warnings.push("CSS 구문 오류로 해당 스타일을 제외했습니다.");
      return "";
    }
    const imports: import("postcss").AtRule[] = [];
    ast.walkAtRules("import", (rule) => {
      imports.push(rule);
    });
    for (const rule of imports) {
      const values = valueParser(rule.params),
        first = values.nodes.find(
          (node) => node.type !== "space" && node.type !== "comment",
        );
      const raw =
        first?.type === "string"
          ? first.value
          : first?.type === "function" && first.value.toLowerCase() === "url"
            ? valueParser.stringify(first.nodes).replace(/^['"]|['"]$/g, "")
            : "";
      const target = raw && new URL(raw, from).href;
      if (!raw || !target || chain.length >= 8 || chain.includes(target)) {
        warnings.push(
          "순환·깊이 초과·지원하지 않는 CSS @import를 제외했습니다.",
        );
        rule.remove();
        continue;
      }
      const loaded = await read(raw, from, "css");
      const condition = first
        ? rule.params.slice(first.sourceEndIndex).trim()
        : "";
      if (/^(?:layer|supports)\b/i.test(condition)) {
        warnings.push(
          "CSS @import의 layer/supports 조건은 자동 변환하지 않습니다.",
        );
        rule.remove();
        continue;
      }
      const content = loaded
        ? await css(await loaded.blob.text(), loaded.source, [...chain, target])
        : "";
      rule.replaceWith(
        condition
          ? postcss.atRule({
              name: "media",
              params: condition,
              nodes: postcss.parse(content).nodes,
            })
          : postcss.parse(content),
      );
    }
    const declarations: import("postcss").Declaration[] = [];
    ast.walkDecls((declaration) => {
      declarations.push(declaration);
    });
    for (const declaration of declarations) {
      const font =
        declaration.parent?.type === "atrule" &&
        declaration.parent.name.toLowerCase() === "font-face";
      const { parsed, found } = urlNodes(declaration.value);
      for (const entry of found) {
        if (entry.raw.startsWith("#")) {
          warnings.push("SVG/CSS 내부 paint 참조는 수동 보완해야 합니다.");
          continue;
        }
        const mapped = await resource(entry.raw, from, font ? "font" : "image");
        if (mapped)
          entry.node.nodes = [
            {
              type: "string",
              quote: '"',
              value: mapped,
              sourceIndex: 0,
              sourceEndIndex: mapped.length,
            },
          ];
        else
          entry.node.nodes = [
            {
              type: "string",
              quote: '"',
              value: "",
              sourceIndex: 0,
              sourceEndIndex: 0,
            },
          ];
      }
      declaration.value = parsed.toString();
    }
    ast.walkAtRules("font-face", (rule) => {
      const family = rule.nodes?.find(
        (node) =>
          node.type === "decl" && node.prop.toLowerCase() === "font-family",
      );
      const src = rule.nodes?.find(
        (node) => node.type === "decl" && node.prop.toLowerCase() === "src",
      );
      if (family?.type !== "decl" || src?.type !== "decl") {
        warnings.push("font-family/src가 없는 @font-face를 제외했습니다.");
        return;
      }
      const name = valueParser(family.value)
        .nodes.map((node) =>
          node.type === "string" ? node.value : valueParser.stringify(node),
        )
        .join("")
        .trim();
      const selected = urlNodes(src.value).found.find((entry) =>
        entry.raw.startsWith("data:"),
      );
      if (!name || !selected) {
        warnings.push(
          `폰트 첨부를 보존하지 못했습니다: ${name || "이름 없음"}`,
        );
        return;
      }
      const previous = fonts.find(
        (font) => (font.data.font as { family: string }).family === name,
      );
      if (previous) {
        if ((previous.data.font as { url: string }).url !== selected.raw)
          warnings.push(
            `${name}: 여러 font-face 중 첫 파일만 등록합니다. weight/style별 연결은 수동 확인하세요.`,
          );
        return;
      }
      fonts.push({
        id: crypto.randomUUID(),
        kind: "font",
        title: name,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        z: -1,
        color: "transparent",
        text: "",
        contentVersion: 1,
        data: {
          font: { family: name, url: selected.raw },
          importSource: {
            format: "html-static",
            source: importProvenance(source),
          },
        },
      });
      const descriptors = rule.nodes?.filter(
        (node) =>
          node.type === "decl" &&
          ["font-weight", "font-style", "font-stretch"].includes(
            node.prop.toLowerCase(),
          ),
      );
      if (
        descriptors?.some(
          (node) =>
            node.type === "decl" &&
            !["normal", "400", "100%"].includes(node.value),
        )
      )
        warnings.push(
          `${name}: 폰트 파일은 보존하지만 weight/style/stretch 선택은 기본 face로 변환합니다.`,
        );
    });
    return ast.toString();
  };
  const parsed = new DOMParser().parseFromString(html, "text/html");
  parsed
    .querySelectorAll("script,iframe,object,embed,base")
    .forEach((node) => node.remove());
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const loaded = await read(link.getAttribute("href")!, base, "css"),
      style = parsed.createElement("style");
    style.textContent = loaded
      ? await css(await loaded.blob.text(), loaded.source)
      : "";
    style.dataset.waImportPrepared = "true";
    link.replaceWith(style);
  }
  for (const style of parsed.querySelectorAll("style")) {
    if (!style.dataset.waImportPrepared)
      style.textContent = await css(style.textContent ?? "", base);
    style.removeAttribute("data-wa-import-prepared");
  }
  for (const node of parsed.querySelectorAll("[style]")) {
    const rewritten = await css(`x{${node.getAttribute("style")}}`, base);
    try {
      const ast = postcss.parse(rewritten);
      node.setAttribute(
        "style",
        (ast.first as import("postcss").Rule)?.nodes
          ?.map((child) => child.toString())
          .join(";") ?? "",
      );
    } catch {
      node.removeAttribute("style");
    }
  }
  for (const img of parsed.querySelectorAll("img[src]")) {
    const mapped = await resource(img.getAttribute("src")!, base, "image");
    if (mapped) img.setAttribute("src", mapped);
    else {
      img.removeAttribute("src");
      warnings.push("누락 이미지의 원래 배치와 대체 설명만 유지합니다.");
    }
    img.removeAttribute("srcset");
  }
  return {
    html: parsed.documentElement.outerHTML,
    fonts,
    resources,
    warnings: [...new Set(warnings)],
  };
}
