type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };

// Stacked cards need the endpoints on their facing edges. Keep the familiar
// left/right sockets when moving the cards back into separate columns.
export function stacked(a: Rect, b: Rect) {
  return (
    (a.y + a.height <= b.y || b.y + b.height <= a.y) &&
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >=
      Math.min(a.width, b.width) * 0.25
  );
}
export function socket(o: Rect, inlet: boolean, peer?: Rect): Point {
  if (peer && stacked(o, peer))
    return { x: o.x + o.width / 2, y: o.y + (peer.y > o.y ? o.height : 0) };
  return { x: o.x + (inlet ? 0 : o.width), y: o.y + o.height / 2 };
}

export function wirePath(
  a: Point,
  b: Point,
  vertical = false,
  shift: Point = { x: 0, y: 0 },
) {
  const mx = (a.x + b.x) / 2,
    my = (a.y + b.y) / 2;
  const dx = (shift.x * 4) / 3,
    dy = (shift.y * 4) / 3;
  const c1 = vertical ? [a.x + dx, my + dy] : [mx + dx, a.y + dy];
  const c2 = vertical ? [b.x + dx, my + dy] : [mx + dx, b.y + dy];
  return `M${a.x} ${a.y} C${c1.join(" ")},${c2.join(" ")},${b.x} ${b.y}`;
}

/** A generated reference can skip several rows on a small screen. Use a side
 * lane rather than painting its path through the intermediate previews.
 * Channel endpoints remain tied to their draggable sockets. */
export function aroundStack(
  a: Rect,
  b: Rect,
  visible: Rect[],
  relation: unknown,
) {
  const low = Math.min(a.y + a.height, b.y + b.height),
    high = Math.max(a.y, b.y);
  const ax = a.x + a.width / 2,
    bx = b.x + b.width / 2;
  let left = Math.min(a.x, b.x),
    right = Math.max(a.x + a.width, b.x + b.width);
  let rows = 0;
  for (const box of visible) {
    if (
      box === a ||
      box === b ||
      box.y >= high ||
      box.y + box.height <= low ||
      box.x > Math.max(ax, bx) ||
      box.x + box.width < Math.min(ax, bx)
    )
      continue;
    rows++;
    left = Math.min(left, box.x);
    right = Math.max(right, box.x + box.width);
  }
  if (!rows) return;
  const onLeft = relation === "reference" || relation === "validate";
  const offset = 13 + Math.min(2, rows - 1) * 6;
  const lane = onLeft ? left - offset : right + offset;
  const start = { x: a.x + (onLeft ? 0 : a.width), y: a.y + a.height / 2 };
  const end = { x: b.x + (onLeft ? 0 : b.width), y: b.y + b.height / 2 };
  const dy =
    Math.sign(end.y - start.y) * Math.min(24, Math.abs(end.y - start.y) / 4);
  const d =
    "M" +
    start.x +
    " " +
    start.y +
    " Q" +
    lane +
    " " +
    start.y +
    " " +
    lane +
    " " +
    (start.y + dy) +
    " V" +
    (end.y - dy) +
    " Q" +
    lane +
    " " +
    end.y +
    " " +
    end.x +
    " " +
    end.y;
  return {
    start,
    end,
    label: { x: lane, y: (start.y + end.y) / 2 - 10 },
    vertical: true,
    d,
  };
}
