import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from "three";

export const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
export const tau = Math.PI * 2;
export const up = v(0, 1, 0);
export const east = v(1, 0, 0);
export const south = v(0, 0, 1);

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Per-vertex surface codes, shared by all mesh batches. The second attribute
// is a local weight (e.g. the anchored edge of a sail has zero displacement).
export const surface = {
  plaster: 0,
  stone: 1,
  gold: 2,
  copper: 3,
  glass: 4,
  lamp: 5,
  rock: 6,
  grass: 7,
  leaf: 8,
  flag: 9,
  sail: 10,
  wood: 11,
  paving: 12,
  solar: 13,
  roof: 14,
  bird: 15,
  petal: 16,
  turf: 17,
  inlay: 18,
} as const;
export const ivory = 0xffecd1,
  limestone = 0xe8bd94,
  shadow = 0x93634e,
  gilt = 0xffbb51,
  brass = 0xc07a32,
  verdigris = 0x138490,
  navy = 0x143859,
  slate = 0x335366,
  carmine = 0xd5233e,
  timber = 0x6f3927;

type Point = Vector3;
const normal = (a: Point, b: Point, c: Point) =>
  v().subVectors(b, a).cross(v().subVectors(c, a)).normalize();

// Author curved profiles, tesserae, stonework and foliage into indexed
// batches. No per-block Object3D, material or draw call.
export class Batch {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private details: number[] = [];
  private indices: number[] = [];
  private material = 0;
  private tint = new Color();
  paint(hex: number, material: number = surface.plaster, value = 1) {
    this.material = material;
    this.tint.setHex(hex).multiplyScalar(value);
    return this;
  }
  uv(u: number, t: number) {
    this.tint.setRGB(u, t, 0);
    return this;
  }
  point(p: Point, n: Point, shade = 1, weight = 0) {
    const i = this.positions.length / 3;
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(
      this.tint.r * shade,
      this.tint.g * shade,
      this.tint.b * shade,
    );
    this.details.push(this.material, weight);
    return i;
  }
  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }
  face(a: Point, b: Point, c: Point, d?: Point, shade = 1) {
    const n = normal(a, b, c);
    const i = this.point(a, n, shade);
    this.point(b, n, shade);
    this.point(c, n, shade);
    this.tri(i, i + 1, i + 2);
    if (d) {
      this.point(d, n, shade);
      this.tri(i, i + 2, i + 3);
    }
  }
  box(p: Point, w: number, h: number, depth: number, yaw = 0) {
    const x = v(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(w / 2);
    const z = v(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(depth / 2);
    const corner = (a: number, b: number, c: number) =>
      p
        .clone()
        .addScaledVector(x, a)
        .addScaledVector(up, (b * h) / 2)
        .addScaledVector(z, c);
    const a = corner(-1, -1, -1),
      b = corner(1, -1, -1),
      c = corner(1, -1, 1),
      d = corner(-1, -1, 1);
    const e = corner(-1, 1, -1),
      f = corner(1, 1, -1),
      g = corner(1, 1, 1),
      i = corner(-1, 1, 1);
    this.face(a, b, c, d, 0.67);
    this.face(i, g, f, e);
    this.face(d, c, g, i);
    this.face(b, a, e, f);
    this.face(c, b, f, g);
    this.face(a, d, i, e);
  }
  // A surface of revolution, also used for fluted domes, trunks and finials.
  lathe(
    p: Point,
    profile: readonly [radius: number, height: number][],
    sides = 16,
    flute = 0,
  ) {
    let previous = 0;
    for (let j = 0; j < profile.length; j++) {
      const [r, y] = profile[j];
      const [r0, y0] = profile[Math.max(0, j - 1)];
      const [r1, y1] = profile[Math.min(profile.length - 1, j + 1)];
      for (let i = 0; i < sides; i++) {
        const a = (i * tau) / sides;
        const dir = v(Math.sin(a), 0, Math.cos(a));
        const pos = p
          .clone()
          .addScaledVector(dir, r * (1 + (i % 2) * flute))
          .addScaledVector(up, y);
        const n = dir
          .multiplyScalar(y1 - y0)
          .addScaledVector(up, r0 - r1)
          .normalize();
        const k = this.point(pos, n, i % 2 ? 1 : 1 - flute * 3);
        if (i === 0) previous = k - sides;
        if (!j) continue;
        const next = (i + 1) % sides;
        this.tri(previous + i, previous + next, k);
        this.tri(previous + next, previous + sides + next, k);
      }
    }
  }
  cylinder(p: Point, radius: number, height: number, top = radius, sides = 12) {
    this.lathe(
      p,
      [
        [radius, 0],
        [top, height],
      ],
      sides,
    );
    if (top > 0)
      this.lathe(
        p,
        [
          [top, height],
          [0, height],
        ],
        sides,
      );
  }
  rod(a: Point, b: Point, r: number, sides = 5, end = r) {
    const dir = v().subVectors(b, a).normalize();
    const x = v()
      .crossVectors(dir, Math.abs(dir.y) > 0.9 ? east : up)
      .normalize();
    const z = v().crossVectors(dir, x);
    let previous = 0;
    for (let j = 0; j <= sides; j++) {
      const t = (j * tau) / sides;
      const n = x
        .clone()
        .multiplyScalar(Math.cos(t))
        .addScaledVector(z, Math.sin(t));
      const i = this.point(a.clone().addScaledVector(n, r), n);
      this.point(b.clone().addScaledVector(n, end), n);
      if (j) {
        this.tri(previous, i, i + 1);
        this.tri(previous, i + 1, previous + 1);
      }
      previous = i;
    }
  }
  ring(
    p: Point,
    x: Point,
    y: Point,
    r: number,
    tube: number,
    steps = 48,
    sides = 6,
    start = 0,
    arc = tau,
  ) {
    const axis = v().crossVectors(x, y).normalize();
    for (let j = 0; j <= steps; j++) {
      const t = start + (arc * j) / steps;
      const dir = x
        .clone()
        .multiplyScalar(Math.cos(t))
        .addScaledVector(y, Math.sin(t));
      for (let k = 0; k < sides; k++) {
        const theta = (k * tau) / sides;
        const n = dir
          .clone()
          .multiplyScalar(Math.cos(theta))
          .addScaledVector(axis, Math.sin(theta));
        const i = this.point(
          p.clone().addScaledVector(dir, r).addScaledVector(n, tube),
          n,
        );
        if (!j) continue;
        const next = k === sides - 1 ? i + 1 - sides : i + 1;
        this.tri(i - sides, i, next);
        this.tri(i - sides, next, next - sides);
      }
    }
  }
  ellipsoid(
    p: Point,
    w: number,
    h: number,
    d: number,
    sides = 9,
    rows = 6,
    rough = 0,
    rand?: () => number,
  ) {
    for (let j = 0; j <= rows; j++) {
      const a = (j * Math.PI) / rows;
      for (let i = 0; i < sides; i++) {
        const b = (i * tau) / sides;
        const dir = v(
          Math.sin(a) * Math.cos(b),
          -Math.cos(a),
          Math.sin(a) * Math.sin(b),
        );
        const bump = 1 + rough * ((rand?.() ?? 0.5) - 0.5) * Math.sin(a);
        const pos = p
          .clone()
          .add(v(w * dir.x, h * dir.y, d * dir.z).multiplyScalar(bump));
        const n = v(dir.x / w, dir.y / h, dir.z / d).normalize();
        const k = this.point(
          pos,
          n,
          (0.7 + 0.3 * dir.y) * bump,
          Math.max(0, dir.y + 0.5),
        );
        if (!j) continue;
        const next = i === sides - 1 ? k + 1 - sides : k + 1;
        if (j > 1) this.tri(k - sides, k, next - sides);
        if (j < rows) this.tri(next - sides, k, next);
      }
    }
  }
  build() {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geo.setAttribute("tint", new Float32BufferAttribute(this.colors, 3));
    geo.setAttribute("detail", new Float32BufferAttribute(this.details, 2));
    geo.setIndex(this.indices);
    geo.computeBoundingSphere();
    return geo;
  }
}
