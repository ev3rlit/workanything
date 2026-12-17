import { type Vector3 } from "three";
import {
  Batch,
  random,
  tau,
  v,
  east,
  up,
  south,
  surface as m,
  ivory,
  limestone,
  shadow,
  gilt,
  brass,
  verdigris,
  navy,
  slate,
  carmine,
  timber,
} from "./geometry";

// The bridge runs along +Z, from the sun temple to the lighthouse.
export const deck = 8.25;
export const sunDial = v(0, 24.2, 0);
export const lamps = [14, 21, 28, 35, 42, 49, 56];

function arch(
  b: Batch,
  p: Vector3,
  radius: number,
  thickness: number,
  depth: number,
  alongZ = false,
  pieces = 13,
) {
  const corner = (angle: number, r: number, z: number) => {
    const x = r * Math.cos(angle);
    return p
      .clone()
      .add(v(alongZ ? z : x, r * Math.sin(angle), alongZ ? x : z));
  };
  for (let i = 0; i < pieces; i++) {
    const a = (Math.PI * i) / pieces + 0.003,
      e = (Math.PI * (i + 1)) / pieces - 0.003;
    const center = i === (pieces - 1) / 2;
    const z = depth / 2 + (center ? 0.055 : 0),
      r = radius + thickness * (center ? 1.28 : 1);
    const a0 = corner(a, radius, z),
      a1 = corner(a, r, z),
      b0 = corner(e, radius, z),
      b1 = corner(e, r, z);
    const c0 = corner(a, radius, -z),
      c1 = corner(a, r, -z),
      d0 = corner(e, radius, -z),
      d1 = corner(e, r, -z);
    b.paint(
      center ? gilt : ivory,
      center ? m.gold : m.stone,
      1 - (i % 3) * 0.055,
    );
    b.face(a0, a1, b1, b0);
    b.face(c0, d0, d1, c1);
    b.face(a1, c1, d1, b1);
    b.face(a0, b0, d0, c0, 0.76);
  }
}

function column(b: Batch, p: Vector3, h: number, r: number) {
  b.paint(limestone, m.stone).box(
    p.clone().addScaledVector(up, 0.24),
    r * 3,
    0.48,
    r * 3,
  );
  b.paint(ivory, m.stone).lathe(
    p,
    [
      [r * 1.4, 0.45],
      [r * 1.4, 0.57],
      [r, 0.72],
      [r * 0.79, h - 0.73],
      [r * 1.32, h - 0.42],
      [r * 1.38, h - 0.18],
    ],
    12,
    0.045,
  );
  b.paint(ivory, m.stone).box(
    p.clone().addScaledVector(up, h - 0.09),
    r * 3,
    0.18,
    r * 3,
  );
  for (const y of [0.7, h - 0.75])
    b.paint(gilt, m.gold).cylinder(
      p.clone().addScaledVector(up, y),
      r * 1.09,
      0.13,
    );
}

function spire(b: Batch, p: Vector3, r: number, h: number) {
  b.paint(verdigris, m.copper).lathe(
    p,
    [
      [r, 0],
      [r * 1.11, 0.15],
      [r * 0.71, h * 0.23],
      [r * 0.31, h * 0.55],
      [0.044, h],
    ],
    16,
    0.08,
  );
  b.paint(gilt, m.gold).cylinder(p, r * 1.18, 0.14, r * 1.15, 16);
  for (let i = 0; i < 8; i++) {
    const angle = (i * tau) / 8;
    const point = (k: number, y: number) =>
      p.clone().add(v(Math.cos(angle) * r * k, y * h, Math.sin(angle) * r * k));
    b.rod(point(1.17, 0.02), point(0.8, 0.23), 0.047, 4);
    b.rod(point(0.8, 0.23), point(0.33, 0.55), 0.047, 4);
    b.rod(point(0.33, 0.55), point(0, 1), 0.04, 4);
  }
  b.rod(
    p.clone().addScaledVector(up, h - 0.22),
    p.clone().addScaledVector(up, h + 1.8),
    0.12,
    6,
    0.006,
  );
  b.ellipsoid(p.clone().addScaledVector(up, h + 0.18), 0.19, 0.28, 0.19);
}

function tower(
  b: Batch,
  x: number,
  z: number,
  base: number,
  r: number,
  h: number,
) {
  const at = (y: number) => v(x, base + y, z);
  b.paint(limestone, m.stone).cylinder(at(0), r * 1.16, h, r, 12);
  b.paint(navy, m.copper).cylinder(at(h - 3.26), r * 1.01, 0.36);
  b.paint(ivory, m.stone).cylinder(at(h - 2.9), r * 1.25, 0.35, r * 1.12);
  b.paint(brass, m.gold).cylinder(at(h - 0.45), r * 1.21, 0.36);
  for (let i = 0; i < 10; i++) {
    const a = (i * tau) / 10;
    const point = (y: number, d: number) =>
      at(y).add(v(Math.sin(a) * d, 0, Math.cos(a) * d));
    b.paint(ivory, m.stone).cylinder(
      point(h - 2.7, r),
      r * 0.106,
      2.4,
      r * 0.096,
      6,
    );
    b.paint(navy).box(point(h - 1.61, r * 0.993), r * 0.32, 1.8, 0.1, a);
    b.paint(0xffb962, m.glass).box(
      point(h - 1.61, r * 1.026),
      r * 0.21,
      1.59,
      0.13,
      a,
    );
    b.paint(ivory, m.stone).box(
      point(h * 0.38, r * 1.105),
      r * 0.18,
      h * 0.73,
      r * 0.13,
      a,
    );
  }
  spire(b, at(h - 0.12), r * 1.13, r * 2.57);
}

function gate(b: Batch) {
  const gateZ = 6.59;
  const at = (x: number, y: number, d = 0) => v(x, 10.41 + y, gateZ + d);
  b.paint(navy, m.copper).box(at(0, 2.79), 4.22, 5.57, 0.31);
  for (const side of [-1, 1]) {
    b.paint(0x62352f, m.wood).box(
      at(side * 0.98, 2.33, 0.18),
      1.93,
      4.66,
      0.17,
    );
    for (let j = 0; j < 6; j++) {
      b.paint(0x944a28, m.wood, 1 - (j % 2) * 0.23).box(
        at(side * (0.19 + 0.303 * j), 2.27, 0.28),
        0.283,
        4.37,
        0.08,
      );
    }
    b.paint(gilt, m.gold);
    for (const x of [0.06, 1.87])
      b.box(at(side * x, 2.28, 0.35), 0.083, 4.56, 0.082);
    for (const y of [0.24, 0.46, 2.27, 4.14, 4.35]) {
      b.box(at(side * 0.966, y, 0.35), 1.77, 0.078, 0.079);
      for (let k = 0; k < 5; k++)
        b.ellipsoid(
          at(side * (0.22 + k * 0.364), y, 0.404),
          0.063,
          0.063,
          0.063,
          6,
          4,
        );
    }
    b.paint(0xffc866, m.lamp).box(
      at(0.088 * side, 2.28, 0.4),
      0.032,
      4.5,
      0.026,
    );
  }
  const center = at(0, 2.6, 0.46);
  b.paint(verdigris, m.copper).rod(
    center,
    center.clone().addScaledVector(south, 0.125),
    1.2,
    32,
  );
  for (const r of [0.43, 0.83, 1.07, 1.25])
    b.paint(gilt, m.gold).ring(center, east, up, r, 0.051, 48);
  for (let i = 0; i < 16; i++) {
    const a = (i * tau) / 16;
    const pt = (r: number, angle: number) =>
      center.clone().add(v(Math.sin(angle) * r, Math.cos(angle) * r, 0.093));
    b.paint(i % 2 ? brass : gilt, m.gold).face(
      pt(0.22, a - 0.46),
      pt(i % 2 ? 0.61 : 1.05, a),
      pt(0.22, a + 0.46),
    );
  }
  b.paint(0xffcf63, m.lamp).ellipsoid(
    center.clone().addScaledVector(south, 0.17),
    0.25,
    0.25,
    0.15,
  );
  for (const r of [1.91, 2.05, 2.28])
    b.paint(gilt, m.gold).ring(
      at(0, 3.7, 3.998),
      east,
      up,
      r,
      0.049,
      40,
      6,
      0,
      Math.PI,
    );
  b.paint(navy, m.copper).box(at(0, 5.16, 0.22), 3.45, 0.97, 0.12);
  for (let i = 0; i < 15; i++) {
    b.paint(0xffdb7c, m.glass).box(
      at((i - 7) * 0.213, 5.18, 0.3),
      0.079,
      0.62,
      0.05,
    );
  }
  // Recessed bays and cornices ground the flanking terraces in the cliffs.
  for (const side of [-1, 1]) {
    const x = side * 12,
      z = 9.52;
    for (const y of [5.13, 8.74, 10.28])
      b.paint(limestone, m.stone).box(v(x, y, z - 0.1), 6.12, 0.21, 0.42);
    for (const off of [-1.91, 0, 1.91]) {
      const base = v(x + off, 7.39, z);
      arch(b, base, 0.65, 0.18, 0.38, false, 9);
      b.paint(0x244052).box(v(x + off, 6.61, z), 1.32, 2.08, 0.12);
      b.paint(0xffb551, m.glass).box(
        v(x + off, 6.58, z + 0.087),
        0.76,
        1.77,
        0.07,
      );
      for (const s of [-1, 1]) {
        b.paint(ivory, m.stone).box(
          v(x + off + s * 0.755, 6.33, z + 0.094),
          0.225,
          2.23,
          0.25,
        );
        b.paint(slate).box(
          v(x + off + s * 0.14, 6.58, z + 0.162),
          0.057,
          1.86,
          0.059,
        );
      }
    }
    for (let i = 0; i < 22; i++) {
      const p = v(x + (i - 10.5) * 0.26, 9.52, z + 0.083);
      b.paint(i % 2 ? gilt : brass, m.gold).box(p, 0.117, 0.39, 0.073);
    }
    for (const y of [11.04, 11.85, 14.46]) {
      b.paint(y === 14.46 ? gilt : ivory, y === 14.46 ? m.gold : m.stone).box(
        v(x, y, z - 0.11),
        5.86,
        0.14,
        0.33,
      );
    }
    for (let j = 0; j < 13; j++)
      b.paint(ivory, m.stone).cylinder(
        v(x + (j - 6) * 0.44, 11.04, z - 0.11),
        0.11,
        0.8,
        0.086,
        5,
      );
    for (let j = 0; j < 3; j++) {
      const t = x + (j - 1) * 1.84;
      b.paint(verdigris, m.copper).lathe(
        v(t, 14.86, 7.84),
        [
          [1.12, 0],
          [0.94, 0.47],
          [0.67, 0.85],
          [0.27, 1.09],
          [0, 1.17],
        ],
        16,
      );
      b.paint(gilt, m.gold).cylinder(v(t, 15.92, 7.84), 0.093, 0.74, 0.007, 7);
    }
  }
}

export function palace() {
  const b = new Batch();
  const rnd = random(50);
  // A terraced, colonnaded rotunda with a clear sightline up the steps.
  b.paint(shadow, m.stone).cylinder(v(0, -1, 0), 11, 10.85, 10.4, 40);
  b.paint(limestone, m.stone).cylinder(v(0, 8.8, 0), 10.9, 1.2, 10.7, 40);
  b.paint(ivory, m.stone).cylinder(v(0, 9.9, 0), 11.2, 0.45, 11.2, 40);
  b.paint(slate, m.paving).cylinder(v(0, 10.33, 0), 10.9, 0.08, 10.9, 40);
  b.paint(navy, m.copper).cylinder(v(0, 10.4, 0), 6.46, 5.94, 6.46, 32);
  for (let i = 0; i < 14; i++) {
    const a = ((i + 0.5) * tau) / 14;
    const pos = (r: number, y: number) =>
      v(Math.sin(a) * r, y, Math.cos(a) * r);
    column(b, pos(8.45, 10.4), 6.13, 0.5);
    b.paint(gilt, m.gold).rod(pos(6.5, 10.4), pos(6.5, 16.4), 0.11);
    b.paint(0xffc379, m.glass).box(pos(6.47, 13.16), 1.17, 4.35, 0.12, a);
    b.paint(0x673d33, m.wood).box(pos(6.57, 13.16), 0.074, 4.35, 0.11, a);
    for (let j = 0; j < 3; j++)
      b.box(pos(6.57, 11.8 + j * 1.38), 1.17, 0.085, 0.11, a);
  }
  for (let j = 0; j < 2; j++) {
    const z = j ? 7.91 : 10.2;
    arch(b, v(0, 14.1, z), 2.19, 0.45, 0.66, false, 17);
    for (const s of [-1, 1]) column(b, v(s * 2.43, 10.36, z), 3.82, 0.33);
  }
  for (const [y, r, h, hex, mat] of [
    [16.38, 9, 0.32, gilt, m.gold],
    [16.7, 9.42, 0.6, ivory, m.stone],
    [17.28, 9.15, 0.33, navy, m.copper],
    [17.6, 9.56, 0.21, gilt, m.gold],
    [17.81, 9.25, 0.2, ivory, m.stone],
  ])
    b.paint(hex, mat).cylinder(v(0, y, 0), r, h, r, 48);
  for (let j = 0; j < 84; j++) {
    const a = (j * tau) / 84;
    b.paint(j % 3 ? limestone : gilt, j % 3 ? m.stone : m.gold).box(
      v(Math.sin(a) * 9.4, 16.95, Math.cos(a) * 9.4),
      0.35,
      0.4,
      0.26,
      a,
    );
  }
  const dome = v(0, 18, 0);
  b.paint(verdigris, m.copper).lathe(
    dome,
    [
      [8.6, 0],
      [7, 0.72],
      [5, 1.03],
      [3.6, 1.33],
      [1.7, 1.48],
      [0, 1.51],
    ],
    64,
    0.03,
  );
  for (let j = 0; j < 24; j++) {
    const a = (j * tau) / 24;
    const point = (r: number, y: number) =>
      v(Math.sin(a) * r, y, Math.cos(a) * r);
    b.paint(gilt, m.gold).rod(point(8.65, 18.1), point(6.35, 18.99), 0.065);
    b.rod(point(6.35, 18.99), point(1.5, 19.57), 0.063);
    if (j % 2 === 1)
      b.paint(ivory, m.stone).cylinder(point(8.59, 18), 0.25, 1.25, 0.02, 7);
  }
  for (let s = -1; s <= 1; s += 2) {
    tower(b, s * 10, -4, 6, 2.32, 13.7);
    tower(b, s * 14.2, 1, 5, 1.72, 10.1);
    tower(b, s * 7.86, 6.3, 7.1, 1.38, 7.99);
    for (let i = 0; i < 5; i++) {
      const z = 7.4 - i * 4;
      b.paint(0xf7d5a9, m.stone).box(v(s * 12, 7.35, z), 5.9, 6.9, 4);
      b.paint(ivory, m.stone).box(v(s * 12, 10.8, z), 6.13, 0.27, 4.1);
      column(b, v(s * 14.4, 10.9, z), 3.9, 0.27);
      b.paint(0x33717f, m.roof).box(v(s * 12, 14.83, z), 5.4, 0.38, 4.1);
    }
  }
  for (let j = 0; j < 12; j++) {
    const y = deck + (j + 1) * 0.18;
    b.paint(ivory, m.stone, 0.88 + rnd() * 0.15).box(
      v(0, y - 0.12, 14 - j * 0.34),
      7,
      0.24,
      0.355,
    );
    b.paint(gilt, m.inlay).box(
      v(0, y + 0.003, 14.13 - j * 0.34),
      6.9,
      0.01,
      0.034,
    );
  }
  gate(b);
  // Ecliptic scale around the articulated armillary.
  b.paint(navy, m.copper).ring(sunDial, east, up, 5.43, 0.36, 96, 8);
  for (const r of [5.1, 5.68, 5.9])
    b.paint(gilt, m.gold).ring(sunDial, east, up, r, 0.089, 96);
  for (let j = 0; j < 96; j++) {
    const a = (j * tau) / 96,
      major = j % 8 === 0;
    const dir = v(Math.sin(a), Math.cos(a), 0);
    const point = (r: number, z: number) =>
      sunDial.clone().addScaledVector(dir, r).addScaledVector(south, z);
    b.paint(major ? 0xffd47b : gilt, m.gold).rod(
      point(5.24, 0.36),
      point(major ? 6.3 : 5.52, 0.36),
      major ? 0.14 : 0.038,
      4,
      0.032,
    );
    if (major)
      b.paint(0xffdc7b, m.lamp).ellipsoid(
        point(5.47, 0.39),
        0.104,
        0.104,
        0.104,
      );
  }
  return b.build();
}

export function orbits() {
  const b = new Batch();
  for (let j = 0; j < 3; j++) {
    const angle = (j * Math.PI) / 3;
    const x = v(Math.cos(angle), Math.sin(angle), 0);
    const y = v(-Math.sin(angle) * 0.45, Math.cos(angle) * 0.45, 0.893);
    const r = 4.65 - j * 0.56;
    b.paint(gilt, m.gold).ring(v(), x, y, r, 0.105, 72);
    b.paint(0xffab34, m.lamp).ring(v(), x, y, r - 0.21, 0.027, 72, 4);
    for (const k of [-1, 1]) {
      const p = x.clone().multiplyScalar(k * r);
      b.paint(j === 0 ? ivory : verdigris, m.copper).ellipsoid(
        p,
        0.42,
        0.42,
        0.42,
        16,
        10,
      );
      b.paint(gilt, m.gold).ring(p, y, x, 0.427, 0.052, 24);
    }
  }
  b.paint(0xffd687, m.solar).ellipsoid(v(), 1.48, 1.48, 1.48, 32, 20);
  b.paint(gilt, m.gold).ring(v(), east, up, 1.94, 0.11);
  for (let i = 0; i < 32; i++) {
    const dir = v(Math.cos((i * tau) / 32), Math.sin((i * tau) / 32), 0);
    b.rod(
      dir.clone().multiplyScalar(1.94),
      dir.multiplyScalar(i % 4 ? 2.24 : 2.8),
      0.12,
      5,
      0.01,
    );
  }
  return b.build();
}

function lantern(b: Batch, x: number, z: number) {
  const at = (y: number) => v(x, deck + y, z);
  b.paint(limestone, m.stone).box(at(0.56), 0.68, 1.12, 0.74);
  b.paint(ivory, m.stone).box(at(1.14), 0.79, 0.14, 0.84);
  b.paint(navy, m.copper).lathe(
    at(1.21),
    [
      [0.29, 0],
      [0.29, 0.13],
      [0.18, 0.18],
      [0.102, 0.55],
      [0.22, 0.67],
      [0.34, 0.75],
    ],
    8,
  );
  b.paint(gilt, m.gold).cylinder(at(1.95), 0.36, 0.095, 0.33, 8);
  b.paint(0xffc85b, m.lamp).lathe(
    at(2.045),
    [
      [0.21, 0],
      [0.31, 0.57],
      [0.23, 0.7],
    ],
    8,
  );
  for (let k = 0; k < 4; k++) {
    const d = v(Math.cos((tau * k) / 4), 0, Math.sin((tau * k) / 4));
    b.paint(brass, m.gold).rod(
      at(2).addScaledVector(d, 0.25),
      at(2.74).addScaledVector(d, 0.36),
      0.036,
    );
  }
  b.paint(gilt, m.gold).cylinder(at(2.71), 0.39, 0.11, 0.39, 8);
  b.paint(navy, m.copper).cylinder(at(2.82), 0.39, 0.28, 0.076, 8);
  b.paint(gilt, m.gold).rod(at(3.06), at(3.51), 0.073, 6, 0.006);
  // Filigree surrounds the luminous glass instead of tinting the whole post.
  for (const y of [1.23, 1.43, 1.81, 2.13, 2.64, 2.85]) {
    const r =
      y === 1.81
        ? 0.16
        : y === 1.43
          ? 0.21
          : y === 2.85
            ? 0.37
            : y === 2.64
              ? 0.31
              : 0.274;
    b.paint(gilt, m.gold).ring(at(y), east, south, r, 0.021, 12, 4);
  }
  for (let j = 0; j < 8; j++) {
    const a = (j * tau) / 8;
    const point = (r: number, y: number, t = a) =>
      at(y).add(v(Math.sin(t) * r, 0, Math.cos(t) * r));
    b.paint(brass, m.gold).rod(
      point(0.36, 2.81),
      point(0.087, 3.081),
      0.018,
      4,
    );
    b.paint(gilt, m.gold).face(
      point(0.353, 2.66, a - 0.17),
      point(0.33, 2.53),
      point(0.353, 2.66, a + 0.17),
    );
    b.paint(navy, m.copper).face(
      point(0.285, 2.046, a - 0.2),
      point(0.287, 2.21),
      point(0.285, 2.046, a + 0.2),
    );
  }
  b.paint(gilt, m.gold).ellipsoid(at(3.19), 0.082, 0.082, 0.082, 8, 5);
  const medallion = v(x - Math.sign(x) * 0.351, deck + 0.63, z);
  b.paint(navy, m.copper).ring(medallion, south, up, 0.206, 0.034, 16, 5);
  b.paint(gilt, m.gold).ring(medallion, south, up, 0.156, 0.018, 16, 4);
  for (let i = 0; i < 4; i++) {
    const p = (a: number, r: number) =>
      medallion.clone().add(v(0, Math.sin(a) * r, Math.cos(a) * r));
    const a = (i * tau) / 4;
    b.face(p(a - 0.75, 0.058), p(a, 0.182), p(a + 0.75, 0.058));
  }
}

function pennant(b: Batch, x: number, z: number) {
  const sign = Math.sign(x);
  const offset = z === 35 ? -1.83 : 0;
  const base = v(x, deck, z);
  b.paint(timber, m.wood).rod(
    base,
    base.clone().addScaledVector(up, 6.4 + offset),
    0.072,
    7,
    0.053,
  );
  b.paint(gilt, m.gold).cylinder(
    v(x, deck + 6.4 + offset, z),
    0.15,
    0.51,
    0,
    7,
  );
  // Split silk tails. Weights pin both the gold border and the motif to the pole.
  const point = (u: number, t: number) => {
    const k =
      u * (1 - 0.23 * Math.max(0, 1 - Math.abs(t - 0.5) * 2) ** 2 * u * u * u);
    const p = v(
      x + sign * k * 2.43,
      deck + 6.24 + offset - t * 1.57 - 0.19 * Math.sin(k * 3.14),
      z + 0.21 * Math.sin(k * 6.3),
    );
    return b
      .paint(carmine, m.flag)
      .uv(u, t)
      .point(p, v(0, 0.15, 1), 1, k);
  };
  const cols = 29;
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < 17; j++) {
      const k = point(i / (cols - 1), j / 16);
      if (i && j) {
        b.tri(k - 18, k - 17, k);
        b.tri(k - 18, k, k - 1);
      }
    }
}

export function causeway() {
  const b = new Batch(),
    rnd = random(131);
  const basalt = 0x48566a;
  b.paint(basalt, m.stone).box(v(0, deck - 0.41, 35), 6.59, 0.6, 46);
  for (let i = 0; i < 6; i++) {
    const z = lamps[i];
    b.paint(limestone, m.stone).box(v(0, 2.81, z), 6.45, 7.1, 1.21);
    arch(b, v(0, 4.12, z + 3.5), 2.9, 0.58, 6.38, true);
    b.paint(shadow, m.stone).box(v(0, 7.45, z + 3.5), 6.25, 0.53, 7);
    for (const side of [-1, 1]) {
      b.paint(limestone, m.stone).box(v(side * 3.2, 3.6, z), 0.64, 8, 1.06);
      b.paint(ivory, m.stone).box(v(side * 3.23, 7.49, z + 3.5), 0.27, 0.27, 7);
      b.paint(navy, m.copper).box(v(side * 3.24, 7.79, z + 3.5), 0.31, 0.31, 7);
      b.paint(gilt, m.gold).box(v(side * 3.3, 7.92, z + 3.5), 0.28, 0.074, 7);
      b.paint(ivory, m.stone).box(
        v(side * 3, deck + 0.81, z + 3.5),
        0.44,
        0.19,
        7,
      );
      b.paint(limestone, m.stone).box(
        v(side * 3, deck + 0.11, z + 3.5),
        0.55,
        0.26,
        7,
      );
      for (let j = 1; j < 10; j++)
        b.paint(ivory, m.stone).lathe(
          v(side * 3, deck + 0.22, z + j * 0.7),
          [
            [0.15, 0],
            [0.11, 0.08],
            [0.146, 0.21],
            [0.075, 0.41],
            [0.17, 0.52],
          ],
          6,
        );
      for (const dx of [2.43, 2.6, 2.68])
        b.paint(gilt, m.inlay).box(
          v(side * dx, deck + 0.007, z + 3.5),
          dx === 2.6 ? 0.09 : 0.03,
          0.012,
          7,
        );
    }
    // Compass rose, cut as two colours of metal inside an enamel disc.
    const p = v(0, deck + 0.012, z + 1.8);
    b.paint(navy, m.copper).cylinder(p, 0.98, 0.012, 0.98, 48);
    for (const r of [0.77, 0.92, 1.05])
      b.paint(gilt, m.inlay).ring(
        p.clone().addScaledVector(up, 0.014),
        east,
        south,
        r,
        0.018,
        48,
        4,
      );
    for (let j = 0; j < 16; j++) {
      const a = (j * tau) / 16;
      const point = (r: number, t: number) =>
        v(Math.sin(t) * r, p.y + 0.021, p.z + Math.cos(t) * r);
      const tip = point(j % 2 ? 0.47 : j % 4 ? 0.67 : 0.91, a),
        center = point(0, a);
      b.paint(gilt, m.inlay).face(center, tip, point(0.28, a + 0.22));
      b.paint(brass, m.inlay).face(center, point(0.28, a - 0.22), tip);
    }
  }
  for (let i = 0; i < 52; i++) {
    const z = 13.6 + i * 0.855;
    for (let j = 0; j < 6; j++) {
      const x = (j - 2.5) * 1.085;
      b.paint(
        j === 0 || j === 5 ? slate : 0xe1be9d,
        m.paving,
        0.81 + rnd() * 0.32,
      ).box(v(x, deck - 0.08, z), 1.069, 0.16, 0.838);
    }
  }
  for (const z of lamps)
    for (const s of [-1, 1]) {
      lantern(b, s * 3, z);
      if (z === 21 || z === 35) pennant(b, s * 3.46, z);
    }
  return b.build();
}

export function lighthouse() {
  const b = new Batch();
  const at = (y: number) => v(2.86, y, 71.73);
  b.paint(ivory, m.stone).cylinder(at(8), 2.82, 10, 1.88, 16);
  for (let i = 0; i < 2; i++)
    b.paint(carmine, m.roof).cylinder(
      at(10 + i * 4),
      2.71 - i * 0.385,
      1.68,
      2.53 - i * 0.39,
      16,
    );
  b.paint(navy, m.copper).cylinder(at(18), 2.11, 1.2, 2.86, 16);
  b.paint(ivory, m.stone).cylinder(at(19.2), 2.9, 0.4, 2.9, 16);
  b.paint(0xffd59b, m.lamp).cylinder(at(19.6), 1.55, 2.4, 1.55, 16);
  for (let j = 0; j < 12; j++) {
    const a = (j * tau) / 12;
    b.paint(brass, m.gold).cylinder(
      at(19.6).add(v(Math.sin(a) * 1.58, 0, Math.cos(a) * 1.58)),
      0.11,
      2.4,
    );
  }
  spire(b, at(22), 1.94, 3.79);
  return b.build();
}
