export type FloatingRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};
type Size = { width: number; height: number };
const overlap = (a: FloatingRect, b: FloatingRect) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Keep selection tools close to their target without covering persistent canvas controls. */
export function placeSelectionTools(
  target: FloatingRect,
  size: Size,
  viewport: Size,
  obstacles: FloatingRect[],
  beside = false,
) {
  const clampX = (x: number) =>
    Math.max(8, Math.min(x, viewport.width - size.width - 8));
  const clampY = (y: number) =>
    Math.max(8, Math.min(y, viewport.height - size.height - 8));
  const preferred = beside
    ? {
        left: clampX(
          target.right + size.width + 16 <= viewport.width
            ? target.right + 8
            : target.left - size.width - 8,
        ),
        top: clampY((target.top + target.bottom - size.height) / 2),
      }
    : {
        left: clampX((target.left + target.right - size.width) / 2),
        top: clampY(
          target.top >= size.height + 16
            ? target.top - size.height - 8
            : target.bottom + 8,
        ),
      };
  const xs = [
    preferred.left,
    target.left - size.width - 8,
    target.right + 8,
    8,
    viewport.width - size.width - 8,
    ...obstacles.flatMap((rect) => [
      rect.right + 8,
      rect.left - size.width - 8,
    ]),
  ].map(clampX);
  const ys = [
    preferred.top,
    target.bottom + 8,
    8,
    viewport.height - size.height - 8,
    ...obstacles.flatMap((rect) => [
      rect.bottom + 8,
      rect.top - size.height - 8,
    ]),
  ].map(clampY);
  let best = preferred,
    bestScore = Infinity;
  for (const left of xs)
    for (const top of ys) {
      const rect = {
        left,
        top,
        right: left + size.width,
        bottom: top + size.height,
      };
      const score =
        obstacles.reduce((sum, item) => sum + overlap(rect, item), 0) * 1000 +
        overlap(rect, target) * 10 +
        Math.abs(left - preferred.left) +
        Math.abs(top - preferred.top);
      if (score < bestScore) {
        bestScore = score;
        best = { left, top };
      }
    }
  return best;
}
