import type { CanvasObject } from "../../document";
import type { connectorGeometry } from "../../figjamDrawing";
import { channel } from "./contracts";
import { wirePath } from "./curve";
type Geometry = ReturnType<typeof connectorGeometry>;
export function wireOffsets(objects: CanvasObject[]) {
  const groups = new Map<string, string[]>(),
    offsets = new Map<string, number>();
  for (const o of objects) {
    const w = channel(o);
    if (!w) continue;
    const key = JSON.stringify([w.source, w.target]);
    const ids = groups.get(key) ?? [];
    ids.push(w.id);
    groups.set(key, ids);
  }
  for (const ids of groups.values()) {
    if (ids.length === 1) continue;
    const space = Math.min(18, 100 / (ids.length - 1));
    ids
      .sort()
      .forEach((id, i) => offsets.set(id, (i - (ids.length - 1) / 2) * space));
  }
  return offsets;
}
/** Only adjust the control points. Ports always meet the real edge of the object. */
export function separateWires(base: Geometry, offset: number): Geometry {
  if (!offset) return base;
  const { start, end } = base;
  const dx = end.x - start.x,
    dy = end.y - start.y,
    length = Math.hypot(dx, dy) || 1;
  const x = (start.x + end.x) / 2,
    y = (start.y + end.y) / 2;
  const ox = (-dy / length) * offset,
    oy = (dx / length) * offset;
  return {
    ...base,
    label: { x: x + ox, y: y + oy - 10 },
    d: wirePath(start, end, base.vertical, { x: ox, y: oy }),
  };
}
type Rect = { x: number; y: number; width: number; height: number };
/** Scan the nearest open horizontal and vertical bands. Avoid global zoom-to-fit. */
export function openSpace(rect: Rect, objects: CanvasObject[], view: Rect) {
  const gap = 38;
  const boxes = objects.filter(
    (o) =>
      !o.parentId &&
      !o.data.hidden &&
      !["connector", "section", "group"].includes(o.kind),
  );
  const x0 = rect.x,
    y0 = rect.y,
    w = rect.width,
    h = rect.height;
  const xs = new Set([x0]),
    ys = new Set([y0]);
  for (const o of boxes) {
    xs.add(o.x + o.width + gap);
    xs.add(o.x - w - gap);
    ys.add(o.y + o.height + gap);
    ys.add(o.y - h - gap);
    // A pair of objects can leave a usable strip narrower than two ideal
    // gutters. Keep a minimum gutter on both sides before leaving the row.
    xs.add(Math.ceil(o.x + o.width + gap / 2));
    xs.add(Math.floor(o.x - w - gap / 2));
  }
  const near = (set: Set<number>, p: number) =>
    Array.from(set)
      .sort((a, b) => Math.abs(a - p) - Math.abs(b - p))
      .slice(0, 16);
  let best = Infinity,
    at = { x: x0, y: y0 };
  const candidate = (x: number, y: number) => {
    const overflow =
      Math.max(0, view.x - x, x + w - view.x - view.width) +
      Math.max(0, view.y - y, y + h - view.y - view.height);
    const cost = Math.hypot(x - x0, y - y0) + overflow * 3;
    if (
      cost >= best ||
      boxes.some(
        (o) =>
          x + w > o.x - gap / 2 &&
          o.x + o.width > x - gap / 2 &&
          y + h > o.y - gap / 2 &&
          o.y + o.height > y - gap / 2,
      )
    )
      return;
    best = cost;
    at = { x: Math.round(x), y: Math.round(y) };
  };
  for (const x of near(xs, x0)) for (const y of near(ys, y0)) candidate(x, y);
  if (!Number.isFinite(best)) candidate(Math.max(...xs), y0);
  return at;
}

/** Channel peers are read side by side. Keep a local frame around their owner,
 * even when a column farther down the canvas happens to be empty. */
export function beside(
  source: Rect,
  objects: CanvasObject[],
  width: number,
  height: number,
) {
  const x = source.x + source.width + 72;
  const pos = openSpace({ x, y: source.y, width, height }, objects, {
    x: source.x,
    y: source.y - height - 56,
    width: source.width + 72 + width,
    height: Math.max(height, source.height) + 2 * (height + 56),
  });
  return { ...pos, z: objects.reduce((z, o) => Math.max(z, o.z), 0) + 1 };
}
