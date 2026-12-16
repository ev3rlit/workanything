import { describe, expect, it } from "vitest";
import {
  cameraView,
  overlaps,
  pruneDesignView,
  visualBounds,
} from "./canvasVisibility";
import { resolveCanvasObjects, resolveDesignTree } from "./design";
import type { CanvasObject } from "./document";
import {
  createCanvasScene,
  movableCanvasRoots,
  movedCanvasRoots,
} from "./canvasScene";
import { compactCanvasStyle } from "./canvasDetail";
const node = (
  id: string,
  x = 0,
  data: Record<string, unknown> = {},
): CanvasObject => ({
  id,
  kind: "frame",
  title: id,
  text: "",
  x,
  y: 0,
  width: 100,
  height: 80,
  z: 0,
  color: "#fff",
  contentVersion: 1,
  data,
});
describe("device canvas visibility", () => {
  it("uses a compact appearance only while passive objects are small on screen", () => {
    const sticky = { ...node("note"), kind: "sticky", width: 220, height: 200 };
    expect(compactCanvasStyle(sticky, 0.15)).toEqual({});
    expect(compactCanvasStyle(sticky, 0.25)).toBeNull();
    expect(compactCanvasStyle({ ...sticky, height: 24 }, 1)).toBeNull();
    expect(compactCanvasStyle({ ...sticky, kind: "text" }, 0.15)).toMatchObject(
      { backgroundColor: "transparent" },
    );
    expect(compactCanvasStyle({ ...sticky, kind: "html" }, 0.15)).toBeNull();
  });
  it("retains solid fill, ellipse outline and combined opacity of compact design leaves", () => {
    const shape = {
      ...node("ellipse"),
      kind: "shape",
      data: {
        shape: "ellipse",
        opacity: 0.8,
        design: {
          opacity: 0.5,
          fills: {
            fill: { id: "fill", type: "solid", order: 0, color: "#ff0000" },
          },
          stroke: { color: "#000000", width: 2, align: "outside" },
        },
      },
    };
    const style = compactCanvasStyle(shape, 0.15);
    expect(style).toMatchObject({
      backgroundColor: "rgba(255,0,0,1)",
      borderRadius: "50%",
      outline: "2px solid #000000",
      opacity: 0.4,
    });
    expect(style?.backgroundImage).toBeUndefined();
    expect(
      compactCanvasStyle({ ...shape, children: [node("child")] }, 0.15),
    ).toBeNull();
    expect(
      compactCanvasStyle(
        {
          ...shape,
          data: { ...shape.data, design: { ...shape.data.design, blur: 3 } },
        },
        0.15,
      ),
    ).toBeNull();
  });
  it("keeps overscan in CSS pixels at every zoom", () => {
    expect(
      cameraView({ x: 20, y: 40, zoom: 2 }, { width: 1000, height: 800 }),
    ).toEqual({ x: -100, y: -110, width: 680, height: 580 });
  });
  it("keeps overflow descendants, but respects clip and rotated/shadow bounds", () => {
    const child = node("child", 1000),
      parent = { ...node("parent"), children: [child] };
    expect(
      overlaps(visualBounds(parent), { x: 1000, y: 0, width: 50, height: 50 }),
    ).toBe(true);
    const clipped = { ...parent, data: { design: { layout: { clip: true } } } };
    expect(
      overlaps(visualBounds(clipped), { x: 1000, y: 0, width: 50, height: 50 }),
    ).toBe(false);
    const rotated = {
      ...node("rotated"),
      data: {
        rotation: 90,
        design: {
          shadows: {
            s: { id: "s", x: 150, y: 0, blur: 20, spread: 2, color: "#000" },
          },
        },
      },
    };
    expect(visualBounds(rotated).height).toBeGreaterThan(500);
  });
  it("prunes derived children without changing raw scene or shader capture textures", () => {
    const a = node("a"),
      b = node("b", 4000),
      root = { ...node("root"), width: 5000, children: [a, b] };
    const before = structuredClone(root),
      view = { x: 0, y: 0, width: 300, height: 300 };
    expect(
      (pruneDesignView(root, view).children as CanvasObject[]).map((n) => n.id),
    ).toEqual(["a"]);
    expect(root).toEqual(before);
    const effect = {
      ...root,
      data: {
        design: {
          shaderEffects: {
            s: { id: "s", enabled: true, shaderId: "shader", order: 0 },
          },
        },
      },
    };
    expect(pruneDesignView(effect, view)).toBe(effect);
  });
  it("never interprets plugin descendants/styles as core data", () => {
    const opaque = {
      ...node("plugin"),
      kind: "plugin:custom",
      data: {
        design: { blur: 1000 },
        importStyle: { transform: "scale(500)" },
        __resolvedChildren: [node("fake", 10000)],
      },
    };
    expect(visualBounds(opaque).width).toBe(148);
    expect(
      pruneDesignView(opaque, { x: 0, y: 0, width: 100, height: 100 }),
    ).toBe(opaque);
  });
  it("uses the wrapper's numeric legacy rotation rule and keeps unparsed imported effects", () => {
    const numeric = { ...node("numeric"), data: { rotation: 90 } },
      legacy = { ...node("legacy"), data: { rotation: "90" } };
    expect(visualBounds(legacy)).toEqual(visualBounds(numeric));
    for (const imported of [
      { "box-shadow": "-90000px 0 2px #000" },
      { filter: "blur(50000px)" },
    ]) {
      const source = {
          ...node("imported", 50000),
          data: { importStyle: imported },
        },
        before = structuredClone(source);
      expect(
        overlaps(visualBounds(source), { x: 0, y: 0, width: 100, height: 100 }),
      ).toBe(true);
      expect(source).toEqual(before);
    }
  });
  it("single-index scene resolution retains independent tree semantics for 5000 objects", () => {
    const objects = Array.from({ length: 5000 }, (_, i) =>
      node(`n${i}`, i * 150, { design: { radius: i % 12 } }),
    );
    const scene = resolveCanvasObjects(objects);
    expect(scene).toHaveLength(5000);
    for (const i of [0, 2500, 4999]) {
      const standalone = resolveDesignTree(objects, objects[i].id);
      expect(scene[i].data.__resolvedChildren).toEqual(standalone.children);
      expect(scene[i].x).toBe(standalone.x);
    }
    expect(objects[0].data).toEqual({ design: { radius: 0 } });
  });
  it("queries scene bounds in draw order, including overflow and required offscreen objects", () => {
    const raw = [
      node("offscreen", 900),
      { ...node("wide", -200), width: 310 },
      { ...node("overflow", 700), children: [node("visible-child", 20)] },
      node("hidden", 0, { hidden: true }),
      node("unknown-import", 5000, { importStyle: { transform: "scale(2)" } }),
    ];
    const scene = createCanvasScene(raw);
    const required = new Set(["hidden", "offscreen", "wide"]);
    const view = { x: 0, y: 0, width: 140, height: 100 };
    expect(scene.queryObjects(view, required).map(({ id }) => id)).toEqual([
      "offscreen",
      "wide",
      "overflow",
      "unknown-import",
    ]);
    expect(createCanvasScene([]).queryObjects(view, required)).toEqual([]);
  });
  it("moves a root and its attached line across the viewport using only draft bounds", () => {
    const raw = [
      node("source", 1000),
      node("target", 1400),
      {
        ...node("wire", 1200),
        kind: "connector",
        data: { fromId: "source", toId: "target" },
      },
    ];
    const base = createCanvasScene(resolveCanvasObjects(raw));
    const movable = movableCanvasRoots(raw, base.roots);
    const drafts = { source: { x: 36, y: 12 } };
    const moved = movedCanvasRoots(drafts, movable, base.roots);
    const view = { x: 0, y: 0, width: 250, height: 110 };
    const selected = new Set<string>();
    const full = createCanvasScene(
      resolveCanvasObjects([{ ...raw[0], ...drafts.source }, ...raw.slice(1)]),
    );
    expect(base.queryConnectors(view, selected)).toEqual([]);
    expect(base.queryObjects(view, selected, moved)).toEqual(
      full.queryObjects(view, selected),
    );
    expect(base.queryConnectors(view, selected, moved)).toEqual(
      full.queryConnectors(view, selected),
    );
    expect(base.roots.get("source")?.x).toBe(1000);
    expect(
      movedCanvasRoots({ source: { width: 10 } }, movable, base.roots),
    ).toBeUndefined();
  });
  it("resolves nested geometry and referenced instance sources through the document scene", () => {
    const raw = [
      node("parent"),
      { ...node("child"), parentId: "parent" },
      { ...node("component"), kind: "component" },
      {
        ...node("instance"),
        kind: "instance",
        data: { instance: { sourceId: "component" } },
      },
    ];
    const scene = createCanvasScene(resolveCanvasObjects(raw));
    const movable = movableCanvasRoots(raw, scene.roots);
    expect(movable.size).toBe(0);
    expect(
      movedCanvasRoots({ component: { x: 20 } }, movable, scene.roots),
    ).toBeUndefined();
  });
});
