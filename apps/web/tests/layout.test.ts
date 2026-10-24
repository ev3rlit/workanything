import { describe, expect, it } from "vitest";
import {
  resolveDesignTree,
  designOf,
  designCss,
  isDesignObject,
  type Layout,
} from "../src/design";
import { materializePaints } from "../src/materials";
import { effectFingerprint } from "../src/effectSnapshot";
import type { CanvasObject } from "../src/document";
import {
  bounds,
  rasterSize,
  resolveExportObjects,
  assertRasterBudget,
  renderHtml,
} from "../src/importExport";
const object = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  layout?: Partial<Layout>,
  parentId?: string,
): CanvasObject => ({
  id,
  kind: parentId ? "shape" : "frame",
  title: id,
  x,
  y,
  width,
  height,
  z: 0,
  color: "#fff",
  text: "",
  contentVersion: 1,
  parentId,
  data: layout ? { design: { layout } } : {},
});
describe("레이아웃 계약: 입력과 파생 geometry", () => {
  it("opaque plugin payload never becomes a design tree or exported child, and stays byte-for-byte literal", async () => {
    const fake = object("not-a-document-child", 500, 500, 20, 20),
      target = object("target", 0, 0, 100, 100);
    for (const payload of ["literal payload", [fake]]) {
      const plugin = {
          ...object("plugin", 10, 20, 100, 80),
          kind: "plugin:external.opaque",
          data: {
            __resolvedChildren: payload,
            design: { fills: "literal design" },
            importStyle: { "background-color": "red" },
            arbitrary: { untouched: true },
          },
        },
        before = JSON.stringify(plugin);
      expect(isDesignObject(plugin)).toBe(false);
      expect(designOf(plugin)).toEqual({});
      expect(designCss(plugin).backgroundColor).toBe("#fff");
      expect(resolveExportObjects([plugin], [plugin])).toEqual([plugin]);
      expect((await materializePaints([plugin])).objects).toEqual([plugin]);
      await expect(
        effectFingerprint(target, [target, plugin]),
      ).resolves.toMatch(/^[a-f0-9]{64}$/);
      const result = await renderHtml([plugin], {
        title: "literal",
        objects: [plugin],
        loadAsset: async () => {
          throw Error("opaque data must not fetch resources");
        },
      });
      expect(result.html).toContain('data-wa-id="plugin"');
      expect(result.html).not.toContain('data-wa-id="not-a-document-child"');
      expect(result.box).toEqual({ x: 10, y: 20, width: 100, height: 80 });
      expect(JSON.stringify(plugin)).toBe(before);
    }
  });
  it.each(["horizontal", "vertical"] as const)(
    "%s Hug uses content, padding and gaps, while absolute/hidden children stay out",
    (direction) => {
      const root = object("root", 100, 200, 400, 300, {
        direction,
        widthMode: "hug",
        heightMode: "hug",
        gap: 8,
        padding: [10, 20, 30, 40],
      });
      const a = object("a", 900, 900, 60, 20, undefined, "root"),
        b = object("b", 800, 800, 40, 30, undefined, "root"),
        absolute = object(
          "absolute",
          150,
          160,
          900,
          800,
          { absolute: true },
          "root",
        ),
        hidden = object("hidden", 0, 0, 2000, 2000, undefined, "root");
      hidden.data.hidden = true;
      const source = [root, a, b, absolute, hidden],
        before = JSON.stringify(source),
        actual = resolveDesignTree(source, "root");
      expect([actual.width, actual.height]).toEqual(
        direction === "horizontal" ? [168, 70] : [120, 98],
      );
      expect(actual.children.find((c) => c.id === "absolute")).toMatchObject({
        x: 150,
        y: 160,
        width: 900,
        height: 800,
      });
      expect(JSON.stringify(source)).toBe(before);
    },
  );
  it("Fill divides remaining main space and cross Fill spans the inner height", () => {
    const root = object("root", 0, 0, 400, 180, {
      direction: "horizontal",
      widthMode: "fixed",
      heightMode: "fixed",
      gap: 10,
      padding: [10, 20, 30, 40],
      align: "center",
    });
    const fixed = object(
        "fixed",
        0,
        0,
        80,
        20,
        { widthMode: "fixed", heightMode: "fixed" },
        "root",
      ),
      a = object(
        "a",
        0,
        0,
        50,
        20,
        { widthMode: "fill", heightMode: "fill" },
        "root",
      ),
      b = object(
        "b",
        0,
        0,
        60,
        20,
        { widthMode: "fill", heightMode: "fill" },
        "root",
      );
    a.z = 1;
    b.z = 2;
    const actual = resolveDesignTree([root, fixed, a, b], "root");
    expect(actual.children.map((c) => [c.x, c.y, c.width, c.height])).toEqual([
      [40, 70, 80, 20],
      [130, 10, 120, 140],
      [260, 10, 120, 140],
    ]);
  });
  it("a parent Fill reflows grandchildren with the assigned dimensions", () => {
    const root = object("root", 0, 0, 300, 200, {
        direction: "vertical",
        padding: 10,
      }),
      nested = object(
        "nested",
        0,
        0,
        100,
        50,
        {
          direction: "horizontal",
          padding: 5,
          gap: 10,
          widthMode: "fill",
          heightMode: "fixed",
        },
        "root",
      ),
      a = object("a", 0, 0, 50, 20, undefined, "nested"),
      b = object("b", 0, 0, 80, 20, { widthMode: "fill" }, "nested");
    const actual = resolveDesignTree([root, nested, a, b], "root").children[0];
    expect([actual.x, actual.y, actual.width, actual.height]).toEqual([
      10, 10, 280, 50,
    ]);
    expect(actual.children.map((c) => [c.x, c.y, c.width])).toEqual([
      [15, 15, 50],
      [75, 15, 210],
    ]);
  });
  it.each(["horizontal", "vertical"] as const)(
    "%s Hug/Fill cycle retains both stored fallback sizes",
    (direction) => {
      const root = object("root", 0, 0, 100, 80, {
          direction,
          padding: 10,
          widthMode: "hug",
          heightMode: "hug",
        }),
        child = object(
          "child",
          0,
          0,
          20,
          20,
          { widthMode: "fill", heightMode: "fill" },
          "root",
        ),
        result = resolveDesignTree([root, child], "root");
      expect([result.width, result.height]).toEqual([100, 80]);
      expect(result.children[0]).toMatchObject({
        x: 10,
        y: 10,
        width: 80,
        height: 60,
      });
    },
  );
  it("setting clipping alone keeps free-position children in place", () => {
    const root = object("root", 10, 20, 300, 200, { clip: true }),
      a = object("a", 70, 80, 60, 20, undefined, "root"),
      b = object("b", 190, 130, 40, 30, undefined, "root");
    expect(
      resolveDesignTree([root, a, b], "root").children.map((c) => [c.x, c.y]),
    ).toEqual([
      [70, 80],
      [190, 130],
    ]);
  });
  it("stretch uses the inner cross axis while fixed main sizes stay unchanged", () => {
    const root = object("root", 0, 0, 200, 80, {
        direction: "horizontal",
        padding: 10,
        gap: 8,
        align: "stretch",
      }),
      a = object("a", 0, 0, 40, 20, {}, "root"),
      b = object("b", 0, 0, 60, 30, {}, "root");
    b.z = 1;
    expect(
      resolveDesignTree([root, a, b], "root").children.map((child) => [
        child.x,
        child.y,
        child.width,
        child.height,
      ]),
    ).toEqual([
      [10, 10, 40, 60],
      [58, 10, 60, 60],
    ]);
  });
  it.each(["space-between", "space-around"] as const)(
    "%s never turns the requested gap negative when fixed children overflow",
    (justify) => {
      const root = object("root", 0, 0, 200, 80, {
          direction: "horizontal",
          gap: 12,
          justify,
        }),
        a = object("a", 0, 0, 150, 40, undefined, "root"),
        b = object("b", 0, 0, 150, 40, undefined, "root");
      const actual = resolveDesignTree([root, a, b], "root");
      expect(
        actual.children[1].x -
          (actual.children[0].x + actual.children[0].width),
      ).toBeGreaterThanOrEqual(12);
    },
  );
  it("exporting a Fill child retains the full parent allocation and theme, without metadata roots", () => {
    const root = object("root", 100, 50, 300, 100, {
      direction: "horizontal",
      gap: 10,
      padding: 10,
    });
    root.data.design = {
      layout: { direction: "horizontal", gap: 10, padding: 10 },
      theme: { mode: "dark" },
    };
    const a = object("a", 0, 0, 50, 20, {}, "root"),
      b = object("b", 0, 0, 10, 20, { widthMode: "fill" }, "root"),
      variable = { ...object("var", -1000, -1000, 1, 1), kind: "variable" };
    b.z = 1;
    const all = [root, a, b, variable],
      before = JSON.stringify(all),
      selected = resolveExportObjects(all, [b]);
    expect(selected).toHaveLength(1);
    expect(selected[0]).toMatchObject({
      id: "b",
      x: 170,
      y: 60,
      width: 220,
      height: 20,
      data: { __resolvedTheme: { mode: "dark" } },
    });
    expect(bounds(selected)).toEqual({ x: 170, y: 60, width: 220, height: 20 });
    expect(resolveExportObjects(all, all).map((node) => node.id)).toEqual([
      "root",
    ]);
    expect(resolveExportObjects(all, [variable])).toEqual([]);
    expect(JSON.stringify(all)).toBe(before);
  });
  it("export bounds use derived Hug dimensions", () => {
    const root = object("root", 0, 0, 80, 90, {
        direction: "horizontal",
        widthMode: "hug",
        heightMode: "hug",
        padding: [10, 20, 30, 40],
        gap: 8,
      }),
      a = object("a", 0, 0, 60, 20, {}, "root"),
      b = object("b", 0, 0, 40, 30, {}, "root");
    expect(bounds(resolveExportObjects([root, a, b], [root, a, b]))).toEqual({
      x: 0,
      y: 0,
      width: 168,
      height: 70,
    });
  });
  it("raster dimensions round up and reject huge sides before the encoder can silently downscale", () => {
    expect(rasterSize({ width: 101, height: 33 }, 0.5)).toEqual({
      width: 51,
      height: 17,
    });
    expect(rasterSize({ width: 16384, height: 1 }, 1)).toEqual({
      width: 16384,
      height: 1,
    });
    for (const box of [
      { width: 16385, height: 1 },
      { width: 10000, height: 5000 },
      { width: NaN, height: 10 },
      { width: 0, height: 1 },
    ])
      expect(() => rasterSize(box, 1)).toThrow();
  });
  it("separate raster budgets count the entire batch, including encoded bytes", () => {
    expect(() =>
      assertRasterBudget(64, 40_000_000, 64 * 1024 * 1024),
    ).not.toThrow();
    expect(() => assertRasterBudget(65, 1, 1)).toThrow("64개");
    expect(() => assertRasterBudget(3, 45_000_000, 1)).toThrow("합계");
    expect(() => assertRasterBudget(2, 1, 64 * 1024 * 1024 + 1)).toThrow(
      "64MiB",
    );
  });
  it("selected connectors derive moved endpoint bounds without exporting their private bodies", () => {
    const from = {
        ...object("from", 100, 60, 80, 40),
        text: "endpoint body must not be exported",
      },
      to = object("to", 700, 160, 60, 40),
      line = {
        ...object("line", 0, 0, 5, 5),
        kind: "connector",
        data: { fromId: "from", toId: "to" },
      },
      all = [from, to, line],
      before = JSON.stringify(all),
      result = resolveExportObjects(all, [line]);
    expect(result).toHaveLength(1);
    expect(result[0].data.__resolvedConnector).toMatchObject({
      start: { x: 180, y: 80 },
      end: { x: 700, y: 180 },
    });
    expect(bounds(result)).toEqual({ x: 164, y: 64, width: 552, height: 132 });
    expect(JSON.stringify(result)).not.toContain(
      "endpoint body must not be exported",
    );
    expect(JSON.stringify(all)).toBe(before);
  });
});
