import type { CanvasObject } from "../document";

type Rect = { x: number; y: number; width: number; height: number };
type Opening = { canvas: string; primary: Rect; all: Rect };

// Keep only the bounds of the new canvas while the owner creates its editor.
// The shared document, history, and later views do not carry this request.
let pending: Opening | undefined;

function bounds(objects: CanvasObject[]): Rect {
  const x = Math.min(...objects.map((o) => o.x));
  const y = Math.min(...objects.map((o) => o.y));
  return {
    x,
    y,
    width: Math.max(...objects.map((o) => o.x + o.width)) - x,
    height: Math.max(...objects.map((o) => o.y + o.height)) - y,
  };
}

export function frameNewWorkspace(canvas: string, objects: CanvasObject[]) {
  const cards = objects.filter(
    (o) => o.kind !== "connector" && o.kind !== "canvas-info",
  );
  const primary = cards.filter(
    (o) =>
      o.kind !== "code" &&
      (o.data.ade as { tool?: string } | undefined)?.tool !== "simulation",
  );
  pending = primary.length
    ? { canvas, primary: bounds(primary), all: bounds(cards) }
    : undefined;
}

export function openingCamera(canvas: string, width: number, height: number) {
  if (
    !pending ||
    pending.canvas !== canvas ||
    !Number.isFinite(width + height) ||
    width <= 0 ||
    height <= 0
  )
    return;
  const { primary, all } = pending;
  pending = undefined;
  const left = 72,
    top = 20,
    w = Math.max(1, width - left - 16),
    h = Math.max(1, height - top - 58);
  const fit = (rect: Rect) => Math.min(1, w / rect.width, h / rect.height);
  // Include the code and experiments if doing so keeps the inputs readable.
  const view = fit(all) >= fit(primary) * 0.85 ? all : primary;
  const zoom = Math.max(0.15, fit(view));
  return {
    x: left + (w - view.width * zoom) / 2 - view.x * zoom,
    y: top + (h - view.height * zoom) / 2 - view.y * zoom,
    zoom,
  };
}
