import type { CanvasObject } from "../../document";

type Size = { width: number; height: number };
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(n, max));

// Called once before the objects and their connections are added. The same
// saved coordinates are then used by every client, including after resizing.
// The initial editor has a 49px navigator, 56px header and camera at (70,100).
export function arrangeExample(
  a: CanvasObject,
  b: CanvasObject,
  c: CanvasObject,
  view?: Size,
) {
  if (!view || (view.width >= 1340 && view.height >= 700)) return;
  const nodes = [a, b, c];
  const room = view.width - 49 - 72 - 16;
  const web = b.kind === "html";
  if (room >= 810) {
    const available = nodes.reduce((n, o) => n + o.width, 0);
    const gap = clamp(Math.floor((room - available) / 2), 48, 88);
    const scale = Math.min(1, (room - 2 * gap) / available);
    const center = Math.max(128, (view.height - 56) / 2 - 100);
    let x = 2 + Math.round(Math.max(0, (room - available - gap * 2) / 2));
    for (const o of nodes) {
      o.width = Math.floor(o.width * scale);
      o.x = x;
      o.y = Math.round(center - o.height / 2);
      x += o.width + gap;
    }
    return;
  }
  const width = clamp(room, 184, 390);
  const height = view.height - 56 - 124;
  const gap = clamp(Math.floor((height - (web ? 536 : 520)) / 2), 40, 66);
  const body = height - 2 * gap;
  const sizes = web
    ? [132, clamp(body - 296, 170, 280), 164]
    : [132, 132, clamp(body - 264, 154, 252)];
  const total = sizes.reduce((n, h) => n + h, 0) + gap * 2;
  const left = 2 + Math.round(Math.max(0, (room - width) / 2));
  let y = Math.max(-44, Math.round((view.height - 56 - total) / 2) - 100);
  nodes.forEach((o, i) => {
    Object.assign(o, { x: left, y, width, height: sizes[i] });
    y += o.height + gap;
  });
}
