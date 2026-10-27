import { describe, it, expect, vi } from "vitest";
// Vitest's default CSS transform replaces even ?raw styles with an empty module.
// Load the exact installed source so this test runs the same compiler inputs as Vite.
vi.mock("tailwindcss/theme.css?raw", async () => ({
  default: await (
    await import("node:fs/promises")
  ).readFile(
    new URL("../../../node_modules/tailwindcss/theme.css", import.meta.url),
    "utf8",
  ),
}));
vi.mock("tailwindcss/preflight.css?raw", async () => ({
  default: await (
    await import("node:fs/promises")
  ).readFile(
    new URL("../../../node_modules/tailwindcss/preflight.css", import.meta.url),
    "utf8",
  ),
}));
import {
  createUiDesign,
  readUiDesign,
  resolveUiDesign,
  remapUiDesign,
  validateUiDesign,
  UI_DESIGN_FORMAT,
} from "./uiDesign";
import {
  compileUiDesign,
  designViewportCss,
  designViewportValue,
  designAssetCss,
} from "./uiDesignCompiler";
import { remapObjects } from "./importExport";
import { uiDesignAssetReferences, remapUiDesignAssets } from "./uiDesign";
import { insertObject } from "./document";
import * as Y from "yjs";

describe("free responsive design source", () => {
  it("rebinds complete URL aliases without changing prefix aliases or literal copy", () => {
    const css =
      '.x{background:url(asset:font-bold);mask:url(asset:font);content:"asset:font"}';
    const result = designAssetCss(
      css,
      new Map([
        ["asset:font", "normal"],
        ["asset:font-bold", "bold"],
      ]),
    );
    expect(result).toContain('background:url("bold")');
    expect(result).toContain('mask:url("normal")');
    expect(result).toContain('content:"asset:font"');
  });
  it("compiles authored Tailwind themes and apply rules without loading plugins or sources", async () => {
    const design = readUiDesign(createUiDesign())!;
    design.elements!.title.className = "bg-brand title";
    design.css = "@theme { --color-brand: #123456; } .title { @apply px-8; }";
    const css = await compileUiDesign(design);
    expect(css).toContain("--color-brand");
    expect(css).toContain(".bg-brand");
    expect(css).toContain("padding-inline");
    expect(css).not.toContain("@apply");
    await expect(
      compileUiDesign({ ...design, css: '@plugin "./unsafe.js";' }),
    ).rejects.toThrow("외부 설정");
  });
  it("models viewport units without corrupting font data URLs, quoted copy, or names", () => {
    const css =
      '.page{height:calc(100vh - 2rem);content:"100vh";font-family:Font100vh;background:url(data:image/png;base64,123vh/AAAA)}';
    const result = designViewportCss(css, 800);
    expect(result).toContain("calc(800px - 2rem)");
    expect(result).toContain('content:"100vh"');
    expect(result).toContain("Font100vh");
    expect(result).toContain("123vh/AAAA");
    expect(designViewportValue("50dvh", 800)).toBe("400px");
  });
  it("keeps literals intact while rebinding declared image and font assets", () => {
    const design = readUiDesign(createUiDesign())!,
      url = "/api/assets/image";
    design.assets = { font: "/api/assets/font" };
    design.elements!.title.text = url;
    design.elements!.intro.attrs = { src: url };
    expect(uiDesignAssetReferences(design).sort()).toEqual([
      "/api/assets/font",
      url,
    ]);
    const mapped = remapUiDesignAssets(design, (ref) => `copied:${ref}`);
    expect(mapped.elements!.title.text).toBe(url);
    expect(mapped.elements!.intro.attrs!.src).toBe(`copied:${url}`);
    expect(mapped.assets!.font).toBe("copied:/api/assets/font");
  });
  it("rejects malformed personal source before it enters the CRDT", () => {
    const doc = new Y.Doc(),
      object = createUiDesign();
    insertObject(doc, object);
    const invalid = {
      ...createUiDesign(),
      data: {
        uiDesign: {
          format: UI_DESIGN_FORMAT,
          root: "a",
          elements: {
            a: {
              tag: "div",
              on: {
                click: [{ type: "fetch", target: "https://example.test" }],
              },
            },
          },
        },
      },
    };
    expect(() => insertObject(doc, invalid)).toThrow("필드 형식");
    expect(doc.getMap("objects").size).toBe(1);
    doc.destroy();
  });
  it("compiles arbitrary and responsive classes without a CDN or catalogue", async () => {
    const design = readUiDesign(createUiDesign())!;
    design.elements!.title.className =
      "text-[37px] md:text-[61px] bg-[#123456]";
    const css = await compileUiDesign(design);
    expect(css).toContain("37px");
    expect(css).toContain("61px");
    expect(css).toContain("#123456");
    expect(css).toMatch(/@media.*width/);
    expect(css).not.toContain("cdn.tailwindcss");
  });
  it("inherits common changes while preserving explicit state exceptions", () => {
    const base = createUiDesign();
    const variant = {
      ...createUiDesign(),
      data: {
        uiDesign: {
          format: UI_DESIGN_FORMAT,
          baseId: base.id,
          overrides: { title: { text: "빈 결과" } },
        },
      },
    };
    readUiDesign(base)!.elements!.intro.text = "함께 바뀐 설명";
    const resolved = resolveUiDesign(variant, [base, variant]);
    expect(resolved.elements!.title.text).toBe("빈 결과");
    expect(resolved.elements!.intro.text).toBe("함께 바뀐 설명");
    expect(() => resolveUiDesign(variant, [variant])).toThrow("공통 화면");
  });
  it("remaps only schema references and retains screen-local IDs and literal copy", () => {
    const base = createUiDesign(),
      design = readUiDesign(base)!;
    design.elements!.title.text = "destination";
    design.elements!.title.on = {
      click: [{ type: "navigate", target: "destination" }],
    };
    expect(
      remapUiDesign(design, new Map([["destination", "new"]])).elements!.title,
    ).toMatchObject({
      text: "destination",
      on: { click: [{ target: "new" }] },
    });
    const variant = {
      ...createUiDesign(),
      data: { uiDesign: { format: UI_DESIGN_FORMAT, baseId: base.id } },
    };
    const copies = remapObjects([base, variant]);
    expect(readUiDesign(copies[1])!.baseId).toBe(copies[0].id);
  });
  it("rejects cycles and orphaned elements", () => {
    const design = readUiDesign(createUiDesign())!;
    design.elements!.title.children = ["page"];
    expect(validateUiDesign(design).join()).toContain("순환");
  });
});
