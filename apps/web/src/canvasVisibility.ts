import type { CanvasObject } from "./document";
import { designOf, ordered } from "./design";
import { resolvedConnectorChildren } from "./figjamDrawing";

export type ViewBox = { x: number; y: number; width: number; height: number };
export const VIEW_OVERSCAN = 180; // CSS pixels, independent of canvas zoom.
export function cameraView(
  camera: { x: number; y: number; zoom: number },
  size: { width: number; height: number },
): ViewBox {
  return {
    x: (-camera.x - VIEW_OVERSCAN) / camera.zoom,
    y: (-camera.y - VIEW_OVERSCAN) / camera.zoom,
    width: (size.width + VIEW_OVERSCAN * 2) / camera.zoom,
    height: (size.height + VIEW_OVERSCAN * 2) / camera.zoom,
  };
}
export function overlaps(a: ViewBox, b: ViewBox): boolean {
  return (
    a.x + a.width >= b.x &&
    a.y + a.height >= b.y &&
    a.x <= b.x + b.width &&
    a.y <= b.y + b.height
  );
}
function union(a: ViewBox, b: ViewBox): ViewBox {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
const boundsCache = new WeakMap<CanvasObject, ViewBox>();
/** Conservative world bounds. Unknown imported transforms stay mounted instead of
 * incorrectly disappearing. This is a device-only view and never writes the doc. */
export function visualBounds(object: CanvasObject): ViewBox {
  const cached = boundsCache.get(object);
  if (cached) return cached;
  const design = designOf(object),
    imported = !object.kind.startsWith("plugin:")
      ? (object.data.importStyle as Record<string, unknown> | undefined)
      : undefined;
  if (
    imported &&
    [
      "transform",
      "box-shadow",
      "filter",
      "outline",
      "outline-width",
      "outline-offset",
      "text-shadow",
    ].some(
      (key) =>
        imported[key] &&
        imported[key] !== "none" &&
        imported[key] !== "0px" &&
        imported[key] !== "0",
    )
  )
    return { x: -1e12, y: -1e12, width: 2e12, height: 2e12 };
  const stroke =
      design.stroke?.align === "inside"
        ? 0
        : Math.max(0, design.stroke?.width ?? 0),
    blur = Math.max(0, design.blur ?? 0) * 4;
  let pad = stroke + blur + 24; // title/handles and raster filter support.
  for (const shadow of ordered(design.shadows))
    if (!shadow.inset)
      pad = Math.max(
        pad,
        Math.abs(shadow.x) +
          Math.abs(shadow.y) +
          Math.max(0, shadow.blur) * 4 +
          Math.abs(shadow.spread) +
          stroke +
          blur +
          24,
      );
  let bounds: ViewBox = {
    x: object.x - pad,
    y: object.y - pad,
    width: object.width + pad * 2,
    height: object.height + pad * 2,
  };
  if (!design.layout?.clip)
    for (const child of resolvedConnectorChildren(object))
      if (!child.data.hidden) bounds = union(bounds, visualBounds(child));
  const rotationValue = Number(object.data.rotation);
  const rotation = Number.isFinite(rotationValue)
    ? (rotationValue * Math.PI) / 180
    : 0;
  if (rotation) {
    const cx = object.x + object.width / 2,
      cy = object.y + object.height / 2;
    const points = [
      [bounds.x, bounds.y],
      [bounds.x + bounds.width, bounds.y],
      [bounds.x, bounds.y + bounds.height],
      [bounds.x + bounds.width, bounds.y + bounds.height],
    ].map(([x, y]) => ({
      x: cx + (x - cx) * Math.cos(rotation) - (y - cy) * Math.sin(rotation),
      y: cy + (x - cx) * Math.sin(rotation) + (y - cy) * Math.cos(rotation),
    }));
    const x = Math.min(...points.map((p) => p.x)),
      y = Math.min(...points.map((p) => p.y));
    bounds = {
      x,
      y,
      width: Math.max(...points.map((p) => p.x)) - x,
      height: Math.max(...points.map((p) => p.y)) - y,
    };
  }
  boundsCache.set(object, bounds);
  return bounds;
}
/** Clip-free subtrees keep overflow children. Post-processing requires its full
 * source texture; rotated ancestors retain children rather than cull in the wrong space. */
export function pruneDesignView(
  object: CanvasObject,
  view: ViewBox,
): CanvasObject {
  const children = resolvedConnectorChildren(object);
  if (
    !children.length ||
    object.data.rotation ||
    ordered(designOf(object).shaderEffects).some(
      (effect) => effect.enabled !== false,
    )
  )
    return object;
  const next = children
    .filter(
      (child) => !child.data.hidden && overlaps(visualBounds(child), view),
    )
    .map((child) => pruneDesignView(child, view));
  if (
    next.length === children.length &&
    next.every((child, i) => child === children[i])
  )
    return object;
  return {
    ...object,
    children: next,
    data: { ...object.data, __resolvedChildren: next },
  } as CanvasObject;
}
