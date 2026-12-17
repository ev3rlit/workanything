import type { Vector3 } from "three";
import {
  Batch,
  random,
  tau,
  v,
  up,
  surface as m,
  ivory,
  limestone,
  slate,
  verdigris,
  timber,
  carmine,
  gilt,
} from "./geometry";
import { deck } from "./observatory";

type Island = [x: number, z: number, w: number, d: number, h: number];
const headland: Island = [0, 69, 21, 18, 8.2];
const garden: Island = [-9, 61, 8, 7.8, 11.4];
const islands: Island[] = [
  headland,
  garden,
  [0, -3, 21, 14, 8],
  [-21, -6, 10, 9, 6.8],
  [23, 0, 12, 9, 7],
  [-42, 16, 9, 14, 7],
  [-51, 8, 14, 17, 12],
  [-55, -10, 13, 16, 17],
  [41, 22, 12, 19, 9],
  [51, 9, 14, 17, 14],
  [52, -12, 18, 17, 19],
  [-36, 64, 9, 11, 6],
  [33, 62, 10, 8, 5],
];
function height(island: Island, x: number, z: number) {
  const [cx, cz, w, d, h] = island;
  const f = Math.hypot((x - cx) / w, (z - cz) / d);
  if (f >= 1) return 0;
  return (
    h -
    0.58 * f * f +
    0.18 * Math.sin(x * 0.83) * Math.cos(z * 0.74) -
    Math.max(0, f - 0.84) * 6
  );
}

// The six saved camera shots and the existing flight path are in the original
// harbour coordinate system. Keep the artist's local bridge axis in one place.
const yaw = Math.atan2(22.9, 41);
const c = Math.cos(yaw),
  s = Math.sin(yaw);
export function local(x: number, y: number, z: number) {
  return v((x - 13) * c + (z + 8) * s, y, -(x - 13) * s + (z + 8) * c);
}
export function constrain(frame: number[]) {
  const [x, y, z, dx, dy, dz] = frame;
  const position = local(x, y, z);
  const direction = v(dx * c + dz * s, dy, -dx * s + dz * c);
  if (frame[12] !== -1) {
    let floor = 0;
    const walking = frame[12] === 1;
    // Stop a walker in the forecourt or at the far lighthouse rather than
    // letting a long key press send them through a wall or over the quay.
    if (walking) {
      position.x = Math.max(-2.48, Math.min(2.48, position.x));
      position.z = Math.max(7.55, Math.min(68.2, position.z));
    }
    const a = Math.abs(position.x),
      b = position.z;
    for (const island of islands)
      floor = Math.max(floor, height(island, position.x, b));
    // Walking stays between the balustrades. Q/E switches to free flight.
    if (a < 3.5 && b >= 9.9 && b <= 57 && (frame[12] === 1 || y > 7.9))
      floor = Math.max(
        floor,
        deck + Math.min(2.16, Math.max(0, (14.2 - b) * 0.53)),
      );
    if (Math.hypot(position.x, b) < 10.85) floor = Math.max(floor, 10.41);
    if (walking) position.y = Math.max(deck, floor) + 1.72;
    else position.y = Math.max(position.y, floor + 0.84);
  }
  // Avoid feeding round-off from the inverse rotation back into a resting
  // camera. Idle reduced-motion views must remain bit-for-bit stationary.
  const resolved = [
    13 + c * position.x - s * position.z,
    position.y,
    -8 + s * position.x + c * position.z,
  ];
  const eye = resolved.map((n, i) =>
    Math.abs(n - frame[i]) < 1e-8 ? frame[i] : n,
  );
  return { position, direction, eye };
}

function cliff(b: Batch, island: Island, rnd: () => number) {
  const [cx, cz, w, d, h] = island;
  const sides = 38;
  // Connect the grass cap and the basalt columns with a common rim.
  const angles = Array.from({ length: sides }, (_, i) => (i * tau) / sides);
  // height() treats the island border as sea level. Keep the cap inside it.
  const rim = angles.map(
    (a) => 0.951 + 0.029 * rnd() + 0.019 * Math.sin(9 * a),
  );
  for (let j = 0; j <= 9; j++)
    for (let i = 0; i < sides; i++) {
      const f = j / 9,
        a = angles[i];
      const x = cx + w * rim[i] * Math.cos(a) * f,
        z = cz + d * rim[i] * Math.sin(a) * f;
      const k = b
        .paint(0x8db540, m.turf, 0.6 + rnd() * 0.5)
        .point(v(x, height(island, x, z), z), up);
      if (j === 0) continue;
      const l = i === sides - 1 ? k - sides + 1 : k + 1;
      b.tri(k - sides, l, k);
      b.tri(k - sides, l - sides, l);
    }
  const ledges = angles.map((a, i) => {
    const f = rim[i];
    const point = (k: number, y: number) =>
      v(cx + w * Math.cos(a) * k, y, cz + d * Math.sin(a) * k);
    const p = point(f, h);
    p.y = height(island, p.x, p.z);
    return [
      p,
      point(f + 0.015, p.y - 0.36),
      point(f + 0.035 + rnd() * 0.04, p.y - 1.3 - rnd() * 1.2),
      point(f + 0.01 + rnd() * 0.13, h * (0.16 + rnd() * 0.29)),
      point(f + 0.12 + rnd() * 0.14, -0.15),
      point(f + 0.15, -2),
    ];
  });
  for (let i = 0; i < sides; i++) {
    const left = ledges[i],
      right = ledges[(i + 1) % sides];
    for (let j = 0; j < left.length - 1; j++) {
      b.paint(
        [0x8a9f3b, 0x9e775e, 0x756677, 0x4b495c, 0x353342][j],
        j ? m.rock : m.turf,
        0.72 + rnd() * 0.54,
      );
      b.face(left[j], right[j], left[j + 1]);
      b.face(left[j + 1], right[j], right[j + 1]);
    }
    if (i % 2 === 0) {
      const p = left[3].clone();
      p.y *= 0.5;
      const r = 1 + rnd() * 2.3;
      b.paint(rnd() > 0.6 ? 0x7f6970 : 0x575363, m.rock).ellipsoid(
        p,
        r,
        p.y + 1.3,
        r,
        6,
        4,
        0.67,
        rnd,
      );
    }
  }
}

function house(
  shell: Batch,
  b: Batch,
  p: Vector3,
  scale: number,
  yaw: number,
  rnd: () => number,
) {
  const w = (2.5 + rnd() * 1.7) * scale,
    d = 2.74 * scale,
    h = (3.3 + rnd() * 3) * scale;
  const pos = (x: number, y: number, z: number) =>
    p
      .clone()
      .add(
        v(
          x * Math.cos(yaw) + z * Math.sin(yaw),
          y,
          -x * Math.sin(yaw) + z * Math.cos(yaw),
        ),
      );
  shell
    .paint(
      [0xe5a060, 0xffe5b8, 0xe78a70, 0xe3bb8c, 0xfff5dc][Math.floor(rnd() * 5)],
      m.stone,
    )
    .box(pos(0, h * 0.5 - 0.7, 0), w, h + 1.4, d, yaw);
  b.paint(ivory, m.stone).box(
    pos(0, h - 0.21, 0),
    w + 0.17,
    0.24,
    d + 0.13,
    yaw,
  );
  shell.paint(rnd() > 0.68 ? verdigris : 0xc74c31, m.roof, 0.76 + rnd() * 0.52);
  for (const sign of [-1, 1]) {
    shell.face(
      pos(-w * 0.58, h, sign * d * 0.59),
      pos(w * 0.58, h, sign * d * 0.59),
      pos(w * 0.33, h + 1.36 * scale, 0),
      pos(-w * 0.33, h + 1.36 * scale, 0),
    );
    shell.face(
      pos(sign * w * 0.58, h, -d * 0.59),
      pos(sign * w * 0.58, h, d * 0.59),
      pos(sign * w * 0.33, h + 1.36 * scale, 0),
    );
  }
  b.paint(limestone, m.stone).box(
    pos(w * 0.31, h + 0.99 * scale, d * 0.16),
    0.4,
    1.89,
    0.4,
    yaw,
  );
  b.paint(timber, m.wood).box(
    pos(w * 0.31, h + 0.99 * scale + 0.94, d * 0.16),
    0.57,
    0.18,
    0.57,
    yaw,
  );
  const dark = rnd() > 0.5 ? 0x1e5655 : 0x853f24;
  b.paint(timber, m.wood).box(
    pos(0, 0.28, d * 0.5 + 0.065),
    w + 0.05,
    0.31,
    0.21,
    yaw,
  );
  b.paint(0x384250).box(pos(0, 0.92, d * 0.5 + 0.12), 0.74, 1.83, 0.14, yaw);
  b.paint(0xf8b364, m.glass).box(
    pos(0, 1.46, d * 0.5 + 0.207),
    0.47,
    0.43,
    0.071,
    yaw,
  );
  // Match the facing and side facades, including the silhouettes of the eaves.
  for (const side of [-1, 1]) {
    b.paint(0xfad5a0, m.stone).box(
      pos(side * w * 0.51, h * 0.49, 0),
      0.14,
      h * 1.02,
      0.21,
      yaw,
    );
    for (const dy of [h - 0.94, h - 2.81]) {
      b.paint(dark, m.wood).box(
        pos(side * w * 0.51, dy, 0),
        0.12,
        1.16,
        0.89,
        yaw,
      );
      b.paint(0xffbe52, m.glass).box(
        pos(side * (w * 0.51 + 0.07), dy, 0),
        0.081,
        1.02,
        0.52,
        yaw,
      );
      b.paint(ivory, m.stone).box(
        pos(side * (w * 0.51 + 0.13), dy - 0.53, 0),
        0.31,
        0.14,
        1.11,
        yaw,
      );
    }
    b.paint(timber, m.wood).rod(
      pos(-w * 0.58, h - 0.015, side * d * 0.59),
      pos(w * 0.58, h - 0.015, side * d * 0.59),
      0.093,
      4,
    );
    b.paint(0xfeac73, m.roof).rod(
      pos(w * 0.58 * side, h, d * 0.59),
      pos(w * 0.33 * side, h + 1.36 * scale, 0),
      0.07,
      4,
    );
  }
  for (const sign of [-1, 1])
    for (let row = 0; row < 2; row++) {
      const x = sign * w * 0.25,
        y = h - 0.95 - row * 1.85;
      b.paint(dark, m.wood).box(
        pos(x, y, d * 0.5 + 0.052),
        0.98,
        1.22,
        0.13,
        yaw,
      );
      b.paint(0xffc163, m.glass, 0.6 + rnd() * 0.9).box(
        pos(x, y, d * 0.5 + 0.14),
        0.6,
        1.11,
        0.073,
        yaw,
      );
      b.paint(ivory, m.stone).box(
        pos(x, y - 0.62, d * 0.5 + 0.19),
        1.01,
        0.14,
        0.33,
        yaw,
      );
      b.paint(0x774634, m.wood).box(
        pos(x, y, d * 0.5 + 0.199),
        0.071,
        1.12,
        0.052,
        yaw,
      );
      b.box(pos(x, y + 0.18, d * 0.5 + 0.2), 0.66, 0.064, 0.055, yaw);
      b.paint(ivory, m.stone).box(
        pos(x, y + 0.63, d * 0.5 + 0.12),
        1.03,
        0.12,
        0.21,
        yaw,
      );
      if (row === 1) {
        b.paint(timber, m.wood).box(
          pos(x, y - 0.31, d * 0.5 + 0.47),
          1.15,
          0.081,
          0.08,
          yaw,
        );
        for (const offset of [-0.44, 0, 0.44])
          b.box(
            pos(x + offset, y - 0.48, d * 0.5 + 0.47),
            0.08,
            0.44,
            0.08,
            yaw,
          );
        b.paint(0x358942, m.leaf).ellipsoid(
          pos(x, y - 0.37, d * 0.5 + 0.36),
          0.54,
          0.21,
          0.37,
          6,
          4,
          0.38,
          rnd,
        );
      }
    }
}

function tree(
  b: Batch,
  p: Vector3,
  r: number,
  rnd: () => number,
  cypress = false,
) {
  if (cypress) {
    const shade = 0.48 + rnd() * 0.7;
    b.paint(timber, m.wood).cylinder(p, r * 0.099, r * 1.82, r * 0.061, 5);
    for (let j = 0; j < 4; j++) {
      const w = r * (0.53 - 0.087 * j);
      b.paint(
        j === 3 ? 0x589447 : 0x23674e,
        m.leaf,
        shade * (0.57 + j * 0.19),
      ).ellipsoid(
        p.clone().addScaledVector(up, (1.21 + j * 0.8) * r),
        w,
        r * (1.16 + j * 0.024),
        w,
        7,
        4,
        0.5,
        rnd,
      );
    }
    return;
  }
  const mango = rnd() > 0.52;
  const palette = mango
    ? [0xbf4019, 0xf07920, 0xfdab23, 0xffca47]
    : [0x165b4e, 0x398449, 0x88b336, 0xbedf58];
  const trunk = p.clone().add(v(0.1 * r, r * 1.77, 0.09 * r));
  b.paint(timber, m.wood).rod(
    p.clone().addScaledVector(up, -0.44),
    trunk,
    0.15 * r,
    6,
    0.078 * r,
  );
  for (let i = 0; i < 9; i++) {
    const a = (tau * i) / 9,
      f = 0.5 + rnd() * 0.6;
    const tip = trunk
      .clone()
      .add(
        v(Math.sin(a) * r * f, (rnd() * 0.74 + 0.13) * r, Math.cos(a) * r * f),
      );
    b.paint(timber, m.wood).rod(
      trunk.clone().addScaledVector(up, -r * 0.7),
      tip,
      r * 0.075,
      5,
      r * 0.025,
    );
    b.paint(palette[i % 3], m.leaf).ellipsoid(
      tip,
      r * 0.73,
      r * 0.58,
      r * 0.64,
      7,
      4,
      0.65,
      rnd,
    );
    for (let j = 0; j < 23; j++) {
      const t = rnd() * tau;
      const n = v(Math.cos(t), rnd() * 1.7 - 0.4, Math.sin(t)).normalize();
      const q = tip.clone().addScaledVector(n, r * 0.65);
      const x = v(-Math.sin(t), 0, Math.cos(t)).multiplyScalar(0.112 * r);
      const y = v().crossVectors(n, x);
      b.paint(palette[n.y > 0.45 ? 3 : j % 3], m.leaf);
      const k = b.point(q.clone().sub(x), n, 0.8, 0.34);
      b.point(q.clone().add(y), n, 1, 1);
      b.point(q.clone().add(x), n, 0.76, 0.52);
      b.point(q.clone().sub(y), n, 0.7, 0.37);
      b.tri(k, k + 1, k + 2);
      b.tri(k, k + 2, k + 3);
    }
  }
}

export function coast() {
  const b = new Batch(),
    detail = new Batch(),
    rnd = random(73);
  for (const [index, island] of islands.entries()) {
    cliff(b, island, rnd);
    const [cx, cz, w, d, h] = island;
    if (index > 2) {
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < 4; i++) {
          const x = cx + (i - 1.5) * w * 0.39,
            z = cz + (j - 1) * d * 0.46;
          if (Math.abs(x) < 17 || rnd() < 0.16) continue;
          house(
            b,
            detail,
            v(x, h - 0.34, z),
            0.82 + rnd() * 0.4,
            Math.atan2(-x, 29 - z) + rnd() * 0.31,
            rnd,
          );
        }
    }
    if (index === 1) continue;
    for (let j = 0; j < 15; j++) {
      const t = rnd() * tau;
      const x = cx + Math.cos(t) * w * 0.797,
        z = cz + Math.sin(t) * d * 0.79;
      if (Math.abs(x) < 6 || (index === 0 && z < 61 && x < 0)) continue;
      tree(
        b,
        v(x, height(island, x, z) - 0.32, z),
        0.8 + rnd() * 1.1,
        rnd,
        j % 4 !== 1,
      );
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      tree(
        b,
        v(side * (6.4 + i * 3.2), 7.51, 8 - i * 0.6),
        i === 3 ? 2.1 : 1.21,
        rnd,
        i !== 3,
      );
    }
  }
  tree(b, v(-13, 10.5, 58), 2.45, rnd);
  tree(b, v(-4.2, 9.5, 60), 1.65, rnd, true);
  // Roof gardens and trailing vines grow down the exposed cliff faces.
  const vine = random(713);
  for (const island of islands.slice(0, 11)) {
    const [cx, cz, w, d, h] = island;
    for (let j = 0; j < 38; j++) {
      const a = rnd() * tau;
      const x = cx + Math.sin(a) * w * 0.935,
        z = cz + Math.cos(a) * d * 0.935;
      if ((Math.abs(x) < 5 && z > 1) || (cx === -9 && cz === 61)) continue;
      const r = 0.3 + rnd() * 0.88;
      detail
        .paint(j % 3 ? 0x558133 : 0x998f23, m.leaf)
        .ellipsoid(v(x, h - 1.33, z), r * 1.34, r, r, 6, 4, 0.52, rnd);
      if (j % 3 === 1 || r < 0.61) continue;
      const out = v(Math.sin(a), 0, Math.cos(a));
      const side = v(out.z, 0, -out.x);
      for (let row = 0; row < 3; row++) {
        const length = 4 + Math.floor(vine() * 11);
        for (let k = 0; k < length; k++) {
          const f = k / length;
          const center = v(x, h - 1.18 - k * 0.162, z)
            .addScaledVector(out, r * 0.8 + k * 0.075)
            .addScaledVector(
              side,
              (row - 1) * 0.42 + Math.sin(k * 0.8 + row) * 0.13,
            );
          const w = 0.18 * (1.37 - f * 0.89);
          const leaf = (u: number, t: number) =>
            center
              .clone()
              .addScaledVector(side, u * w)
              .addScaledVector(up, t * w);
          detail.paint(
            k % 3 ? 0x79a227 : 0x3e803a,
            m.leaf,
            0.58 + vine() * 0.54,
          );
          const l = detail.point(leaf(-1, 0.31), out, 0.83, 0.23);
          detail.point(leaf(0, 1), out, 1, 0.17);
          detail.point(leaf(1, 0.23), out, 0.8, 0.39);
          detail.point(leaf(0.18, -1.38), out, 0.63, 0.51);
          detail.tri(l, l + 1, l + 2);
          detail.tri(l, l + 2, l + 3);
        }
      }
    }
  }
  // Broken ridges grouped in successive atmospheric layers.
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 50; i++) {
      const a = ((i + rnd()) * tau) / 50,
        r = 105 + j * 68 + rnd() * 30;
      const w = 13 + rnd() * 29,
        h = 6 + Math.pow(rnd(), 2) * 34 + j * 8;
      b.paint(j === 0 ? 0x536280 : 0x7081a3, m.rock).ellipsoid(
        v(Math.sin(a) * r, -3, Math.cos(a) * r),
        w,
        h,
        w * 0.67,
        11,
        8,
        1.06,
        rnd,
      );
    }
  return { terrain: b.build(), facades: detail.build() };
}

export function meadow() {
  const b = new Batch(),
    rnd = random(204);
  for (let i = 0; i < 9200; i++) {
    const x = -6.8 + (rnd() - 0.5) * 13,
      z = 53.2 + rnd() * 6.2;
    const y = height(garden, x, z);
    if (!y || x > -3.85) continue;
    const p = v(x, y - 0.065, z);
    const a = rnd() * tau,
      r = 0.011 + rnd() * 0.025;
    const side = v(Math.cos(a) * r, 0, Math.sin(a) * r);
    const h = 0.16 + rnd() * 0.45;
    const tip = p.clone().add(v(Math.cos(a) * 0.14, h, Math.sin(a) * 0.14));
    const n = v(-Math.sin(a), 0.64, Math.cos(a)).normalize();
    b.paint(rnd() > 0.55 ? 0x9bbe35 : 0x5baa44, m.grass);
    const k = b.point(p.clone().sub(side), n, 0.3);
    b.point(p.clone().add(side), n, 0.32);
    b.point(tip, n, 1.39, 1);
    b.tri(k, k + 1, k + 2);
    if (i % 12 === 0) {
      const flower = [0xf8412c, 0xffbd2b, ivory, 0xb8a8ff][(i / 12) % 4];
      const normal = v(
        Math.cos(a) * 0.34,
        0.85,
        Math.sin(a) * 0.28 + 0.5,
      ).normalize();
      const across = v()
        .crossVectors(normal, v(0, 0, 1))
        .normalize();
      const along = v().crossVectors(normal, across);
      const radius = 0.062 + 0.043 * Math.sin(a * 5) ** 2;
      const petal = (t: number, length: number, lift: number) =>
        tip
          .clone()
          .addScaledVector(across, Math.cos(t) * length * radius)
          .addScaledVector(along, Math.sin(t) * length * radius)
          .addScaledVector(normal, radius * lift);
      const point = (t: number, length: number, lift: number, shade: number) =>
        b.point(petal(t, length, lift), normal, shade, 1);
      for (let j = 0; j < 7; j++) {
        const t = a + (j * tau) / 7;
        const curl = 0.27 + 0.14 * Math.sin(j + a);
        b.paint(flower, m.petal);
        const l = point(t, 0.08, 0, 0.42);
        point(t - 0.45, 0.63, curl, 0.68);
        point(t - 0.23, 0.96, curl + 0.12, 1.02);
        point(t, 1, curl + 0.15, 1.13);
        point(t + 0.23, 0.96, curl + 0.12, 1.05);
        point(t + 0.45, 0.63, curl, 0.78);
        for (let k = 1; k < 5; k++) b.tri(l, l + k, l + k + 1);
        b.paint(0xffad23, m.petal);
        const disk = point(t, 0, 0.31, 1.06);
        point(t, 0.255, 0.11, 0.51);
        point(t + tau / 7, 0.255, 0.11, 0.76);
        b.tri(disk, disk + 1, disk + 2);
      }
    }
  }
  return b.build();
}

export function boat() {
  const b = new Batch();
  const beam = (t: number, y: number, w: number) =>
    v(Math.cos(t) * w, y, Math.sin(t) * 3.18);
  for (let j = 0; j < 20; j++) {
    const a = (j * tau) / 20,
      d = ((j + 1) * tau) / 20;
    b.paint(slate, m.wood).face(
      beam(a, -0.24, 0.65),
      beam(d, -0.24, 0.65),
      beam(d, 0.84, 1.14),
      beam(a, 0.84, 1.14),
    );
    b.paint(gilt, m.gold).rod(beam(a, 0.75, 1.11), beam(d, 0.75, 1.11), 0.068);
    b.paint(timber, m.wood).face(
      v(0, 0.84, 0),
      beam(a, 0.84, 1.14),
      beam(d, 0.84, 1.14),
    );
  }
  b.paint(timber, m.wood).rod(v(0, 0.8, 0), v(0, 8, 0), 0.094, 7, 0.056);
  for (const sign of [-1, 1]) {
    const top = sign === 1 ? 7.48 : 6.83;
    b.rod(v(0, top, 0), v(0, 0.9, sign * 3.02), 0.019, 3);
    b.rod(v(0, 1.41, 0), v(0, 1.41, sign * 2.86), 0.043, 4);
    for (let j = 0; j <= 12; j++)
      for (let i = 0; i <= 12; i++) {
        const t = i / 12,
          f = j / 12;
        const puff = Math.sin(t * Math.PI) * (1 - f);
        const p = v(
          puff * 0.68,
          1.49 + f * (top - 1.49),
          sign * (0.09 + (1 - f) * t * 2.63),
        );
        const color = sign === 1 ? ivory : carmine;
        const k = b
          .paint(j === 2 || j === 10 ? gilt : color, m.sail)
          .point(
            p,
            v(1, 0.09, -sign * Math.cos(t * Math.PI)).normalize(),
            1,
            puff,
          );
        if (i && j) {
          b.tri(k - 14, k - 1, k);
          b.tri(k - 14, k, k - 13);
        }
      }
  }
  // The gunwales, stays and cabin follow the same roll as the hull.
  for (let j = 0; j < 20; j++) {
    const a = (j * tau) / 20,
      d = ((j + 1) * tau) / 20;
    b.paint(timber, m.wood).rod(
      beam(a, 0.8, 1.13),
      beam(a, 1.16, 1.13),
      0.035,
      4,
    );
    b.paint(gilt, m.gold).rod(
      beam(a, 1.16, 1.13),
      beam(d, 1.16, 1.13),
      0.039,
      4,
    );
    b.paint(ivory, m.stone).rod(
      beam(a, 0.43, 0.995),
      beam(d, 0.43, 0.995),
      0.034,
      4,
    );
    if (j % 2 === 1) {
      const p = beam(a, 0.6, 1.047);
      b.paint(0xffd266, m.lamp).ellipsoid(p, 0.078, 0.078, 0.078, 6, 4);
    }
  }
  b.paint(timber, m.wood).box(v(0, 1.13, 1.61), 1.13, 0.62, 1.32);
  b.paint(verdigris, m.copper).box(v(0, 1.47, 1.61), 1.32, 0.14, 1.45);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 3; i++)
      b.paint(0xffbd62, m.glass).box(
        v(sign * 0.568, 1.16, 1.3 + i * 0.31),
        0.054,
        0.28,
        0.21,
      );
    b.paint(timber, m.wood).rod(v(0, 6.48, 0), v(sign, 1.12, 1.11), 0.016, 3);
    b.rod(v(0, 5.84, 0), v(sign, 1.12, -1.11), 0.016, 3);
    b.rod(v(0, 3.92, 0), v(sign * 0.96, 1.12, 1.63), 0.013, 3);
  }
  b.paint(gilt, m.gold).cylinder(v(0, 7.8, 0), 0.092, 0.61, 0, 5);
  b.paint(carmine, m.sail).face(
    v(0, 7.86, 0),
    v(0.08, 7.4, 0),
    v(0.27, 7.61, 1.27),
  );
  return b.build();
}

export function gulls() {
  const b = new Batch();
  const rnd = random(78);
  for (let i = 0; i < 22; i++) {
    const p = v((rnd() - 0.5) * 29, rnd() * 6, (rnd() - 0.5) * 13);
    for (const side of [-1, 1]) {
      const point = (x: number, y: number, z: number) =>
        p.clone().add(v(side * x, y, z));
      const k = b.paint(ivory, m.bird).point(point(0, 0, -0.2), up);
      b.point(point(0.55, 0.18, 0), up, 1, 0.38);
      b.point(point(1.07, -0.03, 0.25), up, 0.57, 1);
      b.point(point(0.42, 0.12, 0.22), up, 1, 0.37);
      b.point(point(0, 0, 0.31), up);
      b.tri(k, k + 1, k + 3);
      b.tri(k + 1, k + 2, k + 3);
      b.tri(k, k + 3, k + 4);
    }
  }
  return b.build();
}

// A windblown maple frames the lookout. Build the branches and the toothed
// individual leaves into the foreground batch, outside the boat reflection.
export function maple() {
  const b = new Batch(),
    rnd = random(460);
  const root = v(-11.46, 10.51, 53.8);
  const fork = v(-11.13, 13.84, 54.1);
  b.paint(0x613126, m.wood).rod(root, fork, 0.29, 9, 0.21);
  for (let i = 0; i < 7; i++) {
    const tip = v(
      -10.77 + rnd() * 1.22,
      14.6 + rnd() * 0.83,
      53.7 + rnd() * 1.22,
    );
    const elbow = fork
      .clone()
      .lerp(tip, 0.58)
      .add(v(0, -0.34, 0.14));
    b.paint(timber, m.wood).rod(fork, elbow, 0.103, 6, 0.067);
    b.rod(elbow, tip, 0.072, 6, 0.036);
    for (let j = 0; j < 11; j++) {
      const a = (j * tau) / 11;
      const branch = tip
        .clone()
        .add(
          v(
            Math.cos(a) * (0.48 + rnd() * 0.78),
            rnd() * 0.87 - 0.65,
            Math.sin(a) * 0.82,
          ),
        );
      b.paint(timber, m.wood).rod(tip, branch, 0.038, 4, 0.009);
      for (let l = 0; l < 16; l++) {
        const angle = (l * tau) / 16;
        const n = v(Math.sin(angle), rnd() - 0.36, Math.cos(angle)).normalize();
        const p = branch.clone().addScaledVector(n, rnd() * 0.39);
        const w = 0.058 + rnd() * 0.067;
        const x = v(Math.cos(angle), 0.23, -Math.sin(angle)).multiplyScalar(w);
        const y = v().crossVectors(n, x).multiplyScalar(1.49);
        b.paint(
          [0xb6340e, 0xe44a12, 0xff8e10, 0xffbf29, 0xf4500c][
            Math.floor(rnd() * 5)
          ],
          m.leaf,
          0.6 + rnd() * 0.64,
        );
        const k = b.point(p, n, 0.67, 0.11);
        for (let j = 0; j <= 10; j++) {
          const f = (j * tau) / 10,
            s = j % 2 ? 0.46 : 1;
          b.point(
            p
              .clone()
              .addScaledVector(x, Math.cos(f) * s)
              .addScaledVector(y, Math.sin(f) * s),
            n,
            1,
            0.19,
          );
          if (j) b.tri(k, k + j, k + j + 1);
        }
      }
    }
  }
  return b.build();
}
