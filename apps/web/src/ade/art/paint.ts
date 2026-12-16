import { z } from "zod";
import { surface } from "./pixels";

const fraction = z.number().min(0).max(1);
const unit = z.number().min(-1).max(1);
const grid = z.number().int().min(4).max(256);
const xy = z.tuple([fraction, fraction]);
const stroke = z.strictObject({
  kind: z.enum(["pen", "pixel", "erase", "line", "box", "ellipse"]),
  points: z.array(xy).min(1).max(2048),
  color: z.string().regex(/^#[\da-f]{6}$/i),
  width: z.number().min(0.001).max(0.25),
  grid,
});
const mask = z.strictObject({ a: xy, b: xy, invert: z.boolean() });
const layer = z.strictObject({
  id: z.string().regex(/^[a-z0-9_-]{1,52}$/i),
  name: z.string().min(1).max(60),
  opacity: fraction,
  visible: z.boolean(),
  hue: z.number().min(-180).max(180),
  x: unit,
  y: unit,
  pattern: z.enum(["blank", "source"]),
  mask: mask.nullable(),
  paths: z.array(stroke).max(256),
});
const layers = z.array(layer).min(1).max(12);
export type XY = z.infer<typeof xy>;
export type Stroke = z.infer<typeof stroke>;
export type Mask = z.infer<typeof mask>;
export type Layer = z.infer<typeof layer>;
export type Drawing = Layer[];
export function addLayer(
  name: string,
  id = String(crypto.randomUUID()),
  pattern: Layer["pattern"] = "blank",
): Layer {
  return {
    id,
    name,
    pattern,
    opacity: 1,
    visible: true,
    hue: 0,
    x: 0,
    y: 0,
    mask: null,
    paths: [],
  };
}
export function drawing(raw: unknown): Drawing {
  if (!raw)
    return [addLayer("원본", "base", "source"), addLayer("드로잉", "top")];
  const parsed = layers.safeParse(raw);
  if (
    !parsed.success ||
    new Set(parsed.data.map((l) => l.id)).size !== parsed.data.length
  )
    throw Error("레이어 형식이나 경로 수를 확인하세요.");
  let total = 0;
  for (const layer of parsed.data) {
    for (const path of layer.paths) {
      total += path.points.length;
      if (total > 24000)
        throw Error("이미지를 저장한 후 새 레이어에서 계속하세요.");
    }
  }
  return parsed.data;
}
export function clip(n: number, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, n));
}
export function box([x1, y1]: XY, [x2, y2]: XY, w: number, h: number) {
  return {
    x: Math.min(x1, x2) * w,
    y: Math.min(y1, y2) * h,
    w: Math.abs(x2 - x1) * w,
    h: Math.abs(y2 - y1) * h,
  };
}
function area({ a, b, invert }: Mask, w: number, h: number) {
  const r = box(a, b, w, h);
  return (
    (invert ? "M0 0H" + w + "V" + h + "H0Z" : "") +
    "M" +
    r.x +
    " " +
    r.y +
    "h" +
    r.w +
    "v" +
    r.h +
    "h" +
    -r.w +
    "Z"
  );
}
export function cell([x, y]: XY, n: number): XY {
  return [
    Math.min(n - 1, Math.floor(x * n)),
    Math.min(n - 1, Math.floor(y * n)),
  ];
}
export function gridCells(points: XY[], n: number) {
  const result = new Set<number>();
  let [x, y] = cell(points[0], n);
  result.add(y * n + x);
  for (let i = 1; i < points.length; i++) {
    const [u, v] = cell(points[i], n);
    const length = Math.max(Math.abs(u - x), Math.abs(v - y));
    for (let k = 1; k <= length; k++)
      result.add(
        Math.round(y + ((v - y) * k) / length) * n +
          Math.round(x + ((u - x) * k) / length),
      );
    x = u;
    y = v;
  }
  return [...result].map((i) => [i % n, Math.floor(i / n)] as XY);
}
export function shape(path: Stroke, w: number, h: number) {
  const first = path.points[0],
    end = path.points.at(-1)!;
  const coords = ([x, y]: XY) => x * w + " " + y * h;
  const range = box(first, end, w, h);
  const size = Math.min(w, h) * path.width;
  if (path.kind === "pixel") {
    const grid = path.grid;
    const line = gridCells(path.points, grid)
      .map(([x, y]) => {
        const a = Math.round((x * w) / grid),
          b = Math.round((y * h) / grid),
          c = Math.round(((x + 1) * w) / grid),
          d = Math.round(((y + 1) * h) / grid);
        return "M" + a + " " + b + "H" + c + "V" + d + "H" + a + "Z";
      })
      .join("");
    return { line, fill: true, size };
  }
  if (path.kind === "box")
    return { line: area({ a: first, b: end, invert: false }, w, h), size };
  if (path.kind === "ellipse") {
    const r = range.w / 2,
      s = range.h / 2;
    const arc = "a" + r + " " + s + " 0 0 1 ";
    return {
      line:
        "M" +
        range.x +
        " " +
        (range.y + s) +
        arc +
        range.w +
        " 0" +
        arc +
        -range.w +
        " 0Z",
      size,
    };
  }
  const list = path.kind === "line" ? [first, end] : path.points;
  return {
    line:
      "M" +
      list.map(coords).join("L") +
      (list.length === 1 ? "l.0001 .0001" : ""),
    size,
  };
}
export function paint(
  base: HTMLCanvasElement,
  parts: Drawing,
  destination?: CanvasRenderingContext2D,
) {
  const { width: w, height: h } = base;
  const out = destination ?? surface(w, h),
    buffer = surface(w, h);
  out.clearRect(0, 0, w, h);
  for (const layer of parts) {
    if (!layer.visible || !layer.opacity) continue;
    buffer.clearRect(0, 0, w, h);
    buffer.save();
    buffer.translate(layer.x * w, layer.y * h);
    if (layer.mask) buffer.clip(new Path2D(area(layer.mask, w, h)), "evenodd");
    if (layer.pattern === "source") buffer.drawImage(base, 0, 0);
    for (const path of layer.paths) {
      const { line, size, fill } = shape(path, w, h);
      buffer.globalCompositeOperation =
        path.kind === "erase" ? "destination-out" : "source-over";
      buffer.lineCap = "round";
      buffer.lineJoin = "round";
      buffer.lineWidth = size;
      const vector = new Path2D(line);
      if (fill) {
        buffer.fillStyle = path.color;
        buffer.fill(vector);
      } else {
        buffer.strokeStyle = path.color;
        buffer.stroke(vector);
      }
    }
    buffer.restore();
    out.save();
    out.globalAlpha = layer.opacity;
    if (layer.hue) out.filter = "hue-rotate(" + layer.hue + "deg)";
    out.drawImage(buffer.canvas, 0, 0);
    out.restore();
  }
  buffer.canvas.width = 1;
  buffer.canvas.height = 1;
  return out;
}
export function svg(base: HTMLCanvasElement, parts: Drawing) {
  const { width: w, height: h } = base;
  const body = parts
    .map((l, i) => {
      if (!l.visible) return "";
      const clip = l.mask
        ? '<clipPath id="clip' +
          i +
          '"><path clip-rule="evenodd" d="' +
          area(l.mask, w, h) +
          '"/></clipPath>'
        : "";
      let inner =
        l.pattern === "source"
          ? '<image width="' +
            w +
            '" height="' +
            h +
            '" href="' +
            base.toDataURL() +
            '"/>'
          : "";
      for (const [k, p] of l.paths.entries()) {
        const { line, size, fill } = shape(p, w, h);
        const node =
          '<path d="' +
          line +
          '" ' +
          (fill
            ? 'fill="' + p.color + '"'
            : 'fill="none" stroke="' +
              (p.kind === "erase" ? "black" : p.color) +
              '" stroke-width="' +
              size +
              '" stroke-linecap="round" stroke-linejoin="round"') +
          "/>";
        if (p.kind === "erase") {
          const id = "erase" + i + "-" + k;
          inner =
            '<mask id="' +
            id +
            '"><rect width="100%" height="100%" fill="white"/>' +
            node +
            '</mask><g mask="url(#' +
            id +
            ')">' +
            inner +
            "</g>";
        } else inner += node;
      }
      return (
        clip +
        '<g transform="translate(' +
        l.x * w +
        " " +
        l.y * h +
        ')" opacity="' +
        l.opacity +
        '" style="filter:hue-rotate(' +
        l.hue +
        'deg)"' +
        (l.mask ? ' clip-path="url(#clip' + i + ')"' : "") +
        ">" +
        inner +
        "</g>"
      );
    })
    .join("");
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="0 0 ' +
    w +
    " " +
    h +
    '">' +
    body +
    "</svg>"
  );
}
