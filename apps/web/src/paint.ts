/** Shared geometry contract. Percent parameters are document state; tessellation is derived. */
import type { Paint, PaintStop, PaintMesh, MeshPoint } from "./design";
import { isDesignRecord } from "./designValidation";
export type RGBA = [number, number, number, number];
export const scalar = (value: number | undefined, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
export const clamp = (value: number, min = 0, max = 1) =>
  Math.max(min, Math.min(max, value));
export function stopsOf(paint: Paint): PaintStop[] {
  return Object.values(paint.stops ?? {})
    .filter((stop): stop is PaintStop => isDesignRecord(stop))
    .sort(
      (a, b) =>
        scalar(a.offset, 0) - scalar(b.offset, 0) ||
        scalar(a.order, 0) - scalar(b.order, 0) ||
        String(a.id ?? "").localeCompare(String(b.id ?? "")),
    );
}
export function linearGeometry(paint: Paint, width: number, height: number) {
  const angle = (scalar(paint.angle, 90) * Math.PI) / 180,
    dx = Math.sin(angle),
    dy = -Math.cos(angle),
    base = Math.abs(width * dx) + Math.abs(height * dy),
    length = (base * clamp(scalar(paint.length, 100), 0, 1000)) / 100;
  const cx = (width * scalar(paint.cx, 50)) / 100,
    cy = (height * scalar(paint.cy, 50)) / 100;
  return {
    cx,
    cy,
    x1: cx - (dx * length) / 2,
    y1: cy - (dy * length) / 2,
    x2: cx + (dx * length) / 2,
    y2: cy + (dy * length) / 2,
    length,
    base,
    dx,
    dy,
  };
}
export function radialGeometry(paint: Paint, width: number, height: number) {
  const cx = (width * scalar(paint.cx, 50)) / 100,
    cy = (height * scalar(paint.cy, 50)) / 100;
  // Legacy radial paints used CSS farthest-corner. Explicit sizes use percent radii.
  const rx =
    paint.rx === undefined
      ? Math.max(cx, width - cx) * Math.SQRT2
      : (width * clamp(scalar(paint.rx, 50), 0, 1000)) / 100;
  const ry =
    paint.ry === undefined
      ? Math.max(cy, height - cy) * Math.SQRT2
      : (height * clamp(scalar(paint.ry, 50), 0, 1000)) / 100;
  return {
    cx,
    cy,
    rx: Math.max(rx, 0.00001),
    ry: Math.max(ry, 0.00001),
    rotation: scalar(paint.rotation, 0),
  };
}
const xml = (text: unknown) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function svgGradient(
  paint: Paint,
  id: string,
  width: number,
  height: number,
) {
  const stops = stopsOf(paint)
    .map(
      (stop) =>
        `<stop offset="${clamp(stop.offset)}" stop-color="${xml(stop.color)}" stop-opacity="${clamp(scalar(stop.opacity, 1))}"/>`,
    )
    .join("");
  if (paint.type === "linear") {
    const g = linearGeometry(paint, width, height);
    return `<linearGradient id="${xml(id)}" gradientUnits="userSpaceOnUse" x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}">${stops}</linearGradient>`;
  }
  const g = radialGeometry(paint, width, height);
  return `<radialGradient id="${xml(id)}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${g.cx} ${g.cy}) rotate(${g.rotation}) scale(${g.rx} ${g.ry})">${stops}</radialGradient>`;
}
export function meshPoints(mesh: PaintMesh): MeshPoint[] {
  if (
    !Number.isInteger(mesh.rows) ||
    !Number.isInteger(mesh.columns) ||
    mesh.rows < 2 ||
    mesh.rows > 8 ||
    mesh.columns < 2 ||
    mesh.columns > 8
  )
    throw new Error("메시는 2–8행·열의 격자입니다.");
  const points = Object.values(mesh.points ?? {}).sort(
    (a, b) => a.row - b.row || a.column - b.column || a.id.localeCompare(b.id),
  );
  if (points.length !== mesh.rows * mesh.columns)
    throw new Error("메시의 행·열과 점 수가 맞지 않습니다. 원문은 보존됩니다.");
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (
      p.row !== Math.floor(i / mesh.columns) ||
      p.column !== i % mesh.columns ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      p.x < -50 ||
      p.x > 150 ||
      p.y < -50 ||
      p.y > 150
    )
      throw new Error("메시 점의 위치·격자 좌표를 확인하세요.");
  }
  const cross = (a: MeshPoint, b: MeshPoint, c: MeshPoint) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let row = 0; row < mesh.rows - 1; row++)
    for (let column = 0; column < mesh.columns - 1; column++) {
      const a = points[row * mesh.columns + column],
        b = points[row * mesh.columns + column + 1],
        c = points[(row + 1) * mesh.columns + column + 1],
        d = points[(row + 1) * mesh.columns + column];
      if (
        [cross(a, b, c), cross(b, c, d), cross(c, d, a), cross(d, a, b)].some(
          (value) => value <= 0.001,
        )
      )
        throw new Error(
          "메시 셀이 접히거나 교차했습니다. 점 위치를 조정하세요.",
        );
    }
  return points;
}
/** Bilinear patch positions and colors tessellated to actual colored triangles. */
export function meshTriangles(
  mesh: PaintMesh,
  colors: Record<string, RGBA>,
  steps = 12,
): Float32Array {
  const points = meshPoints(mesh),
    values: number[] = [];
  steps = Math.round(clamp(steps, 2, 24));
  const sample = (p: MeshPoint[], u: number, v: number) => {
    const weights = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v],
      out = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const c = colors[p[i].id];
      if (!c) throw new Error("메시 색을 해석할 수 없습니다.");
      out[0] += (p[i].x / 100) * weights[i];
      out[1] += (p[i].y / 100) * weights[i];
      for (let channel = 0; channel < 4; channel++)
        out[channel + 2] += c[channel] * weights[i];
    }
    return out;
  };
  for (let row = 0; row < mesh.rows - 1; row++)
    for (let column = 0; column < mesh.columns - 1; column++) {
      const p = [
        points[row * mesh.columns + column],
        points[row * mesh.columns + column + 1],
        points[(row + 1) * mesh.columns + column + 1],
        points[(row + 1) * mesh.columns + column],
      ];
      for (let y = 0; y < steps; y++)
        for (let x = 0; x < steps; x++) {
          const a = sample(p, x / steps, y / steps),
            b = sample(p, (x + 1) / steps, y / steps),
            c = sample(p, (x + 1) / steps, (y + 1) / steps),
            d = sample(p, x / steps, (y + 1) / steps);
          values.push(...a, ...b, ...c, ...a, ...c, ...d);
        }
    }
  return new Float32Array(values);
}
export function createMesh(rows = 3, columns = 3): PaintMesh {
  const colors = [
    "#ef6c93",
    "#ffc56a",
    "#68d1c5",
    "#8295ff",
    "#e6b8f5",
    "#6899f1",
    "#6b79f0",
    "#77c9e5",
    "#b4dbb6",
  ];
  const points: Record<string, MeshPoint> = {};
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const id = crypto.randomUUID();
      points[id] = {
        id,
        row,
        column,
        x: (column / (columns - 1)) * 100,
        y: (row / (rows - 1)) * 100,
        color: colors[(row * columns + column) % colors.length],
        opacity: 1,
      };
    }
  return { rows, columns, points };
}
