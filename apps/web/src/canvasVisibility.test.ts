import { describe, expect, it } from "vitest";
import {
  cameraView,
  overlaps,
  pruneDesignView,
  visualBounds,
} from "./canvasVisibility";
import { resolveCanvasObjects, resolveDesignTree } from "./design";
import type { CanvasObject } from "./document";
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
});
