// A visit is local to one viewport. Only the optional ADE light parameter and
// the two sampled statistics travel over the object's channels.
type Shot = readonly [
  number,
  number,
  number, // eye
  number,
  number,
  number, // point of interest
  number, // vertical field of view
];
const views = [
  "overlook",
  "bridge",
  "bay",
  "orrery",
  "aerial",
  "lighthouse",
] as const;
export type HarborView = (typeof views)[number];
export function openingView(input: unknown): HarborView {
  return views.find((name) => input === name) ?? "overlook";
}
const shots: readonly Shot[] = [
  [-20.3, 12.72, 39, -4, 10.4, -4, 50],
  [-9.9, 9.97, 33, 6, 14, 1, 59],
  [-19.4, 3.45, 15, -10, 6, -4, 64],
  [2, 19, 14, 13, 20, -8, 57],
  [-31, 32, 24, 6, 11, -4, 55],
  [-10, 9.97, 34, -19.5, 15.4, 56, 58],
];

// A closed dolly path. The first and last arcs clear the near headland,
// then the camera follows the bridge, rises to the orrery and skims the bay.
const route: readonly Shot[] = [
  shots[0],
  [-14.3, 12.4, 34.5, 6, 13, 0, 55],
  [-7.5, 10.34, 28.8, 8, 14, -2, 61],
  [-3.3, 10.4, 20.2, 9, 14.5, -4, 62],
  [0.5, 13.6, 15, 12, 17, -7, 63],
  shots[3],
  [-3, 23, 10, 13, 21, -8, 53],
  [-11, 27, 4, 13, 18, -8, 52],
  [-19, 30, 9, 11, 13, -7, 54],
  shots[4],
  [-29, 24, 25, -5, 10, -6, 55],
  [-24, 11, 21, -10, 7, -5, 56],
  shots[2],
  [-20, 3.1, 18, -15.7, 4, -5, 57],
  [-16.8, 6.9, 23, -13, 6, -8, 53],
  [-19, 12.5, 31, -9, 9, -7, 51],
];
export const tourDuration = route.length * 3.5;
function sample(time: number): Shot {
  const s = ((time / tourDuration) % 1) * route.length;
  const i = Math.floor(s),
    t = s - i;
  const at = (offset: number) =>
    route[(i + offset + route.length) % route.length];
  const [p, q, r, u] = [at(-1), at(0), at(1), at(2)];
  function blend(k: number) {
    // Catmull-Rom interpolates each marked position with a continuous tangent.
    return (
      q[k] +
      0.5 *
        t *
        (r[k] -
          p[k] +
          t *
            (2 * p[k] -
              5 * q[k] +
              4 * r[k] -
              u[k] +
              t * (3 * (q[k] - r[k]) + u[k] - p[k])))
    );
  }
  return [blend(0), blend(1), blend(2), blend(3), blend(4), blend(5), blend(6)];
}
const clamp = (x: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, x));
const navigation = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
]);
export class HarborCamera {
  private x = 0;
  private y = 0;
  private z = 0;
  private yaw = 0;
  private pitch = 0;
  private lens = 50;
  private targetYaw = 0;
  private targetPitch = 0;
  private targetLens = 50;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private readonly held = new Set<string>();
  private time = 0;
  private dusk = 0;
  private night = false;
  private walking = false;
  private tour: number | undefined;
  private readonly startShot: number;
  light?: number;
  constructor(view: HarborView = "overlook") {
    this.startShot = views.indexOf(view);
    this.night = view === "orrery" || view === "lighthouse";
    this.dusk = Number(this.night);
    this.visit(this.startShot);
  }
  private visit(index: number) {
    this.release();
    this.tour = undefined;
    this.walking = index === 1 || index === 5;
    this.setShot(shots[index]);
  }
  get touring() {
    return this.tour !== undefined;
  }
  // Ignore the last Metal reply if the visitor changed shots in flight.
  // On a skipped frame go back to the last valid origin before moving again.
  accept(request: number[], eye?: number[]) {
    if (
      this.touring ||
      this.x !== request[0] ||
      this.y !== request[1] ||
      this.z !== request[2]
    )
      return;
    const position = eye ?? request.slice(9, 12);
    [this.x, this.y, this.z] = position;
  }
  private setShot([x, y, z, a, b, c, fov]: Shot) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = this.targetYaw = Math.atan2(a - x, z - c);
    this.pitch = this.targetPitch = Math.atan2(b - y, Math.hypot(a - x, c - z));
    this.lens = this.targetLens = fov;
  }
  look(x: number, y: number) {
    this.tour = undefined;
    this.targetYaw += x;
    this.targetPitch = clamp(this.targetPitch + y, -1.43, 1.43);
  }
  zoom(delta: number) {
    this.tour = undefined;
    this.targetLens = clamp(this.targetLens * Math.exp(delta * 0.0012), 24, 80);
  }
  key(code: string, down: boolean, repeat = false) {
    if (navigation.has(code)) {
      if (down) {
        if (!code.startsWith("Shift")) this.tour = undefined;
        if (code === "KeyQ" || code === "KeyE") this.walking = false;
        this.held.add(code);
      } else this.held.delete(code);
      return true;
    }
    if (!down || repeat) return false;
    if (code === "KeyN") {
      if (this.light === undefined) this.night = !this.night;
    } else if (code === "KeyP") {
      this.release();
      this.walking = false;
      this.tour = this.touring ? undefined : 0;
    } else if (/^Digit[1-6]$/.test(code) || code === "KeyR") {
      this.visit(code === "KeyR" ? this.startShot : Number(code[5]) - 1);
    } else return false;
    return true;
  }
  release() {
    this.held.clear();
    this.vx = this.vy = this.vz = 0;
  }
  frame(seconds: number, reduced = false) {
    const start = [this.x, this.y, this.z];
    const dt = clamp(seconds, 0, 0.1);
    const smoothing = (speed: number) =>
      reduced ? 1 : 1 - Math.exp(-speed * dt);
    const axis = (a: string, b: string) =>
      Number(this.held.has(a)) - Number(this.held.has(b));
    if (!reduced || this.touring) this.time = (this.time + dt) % 86400;
    if (this.tour !== undefined) {
      this.tour = (this.tour + dt) % tourDuration;
      this.setShot(sample(this.tour));
    } else {
      const h = axis("ArrowRight", "ArrowLeft"),
        v = axis("ArrowUp", "ArrowDown");
      if (h || v) this.look(h * dt * 1.45, v * dt * 1.07);
      const f = smoothing(19);
      this.yaw += (this.targetYaw - this.yaw) * f;
      this.pitch += (this.targetPitch - this.pitch) * f;
      this.lens += (this.targetLens - this.lens) * smoothing(14);
      const forward = axis("KeyW", "KeyS"),
        side = axis("KeyD", "KeyA"),
        up = axis("KeyE", "KeyQ");
      const speed =
        (this.held.has("ShiftLeft") || this.held.has("ShiftRight") ? 12 : 4.5) /
        Math.max(1, Math.hypot(forward, side, up));
      const s = Math.sin(this.yaw),
        c = Math.cos(this.yaw);
      const accel = smoothing(11);
      this.vx += ((s * forward + c * side) * speed - this.vx) * accel;
      this.vy += (speed * up - this.vy) * accel;
      this.vz += ((s * side - c * forward) * speed - this.vz) * accel;
      this.x = clamp(this.x + this.vx * dt, -86, 86);
      this.y = clamp(this.y + this.vy * dt, 0.84, 80);
      this.z = clamp(this.z + this.vz * dt, -86, 86);
    }
    const goal =
      this.light === undefined ? Number(this.night) : clamp(this.light, 0, 1);
    this.dusk +=
      (goal - this.dusk) * smoothing(this.light === undefined ? 2.2 : 6.7);
    if (Math.abs(goal - this.dusk) < 0.0005) this.dusk = goal;
    const cos = Math.cos(this.pitch);
    return [
      this.x,
      this.y,
      this.z,
      cos * Math.sin(this.yaw),
      Math.sin(this.pitch),
      -cos * Math.cos(this.yaw),
      this.lens,
      this.time,
      this.dusk,
      ...start,
      this.touring ? -1 : Number(this.walking),
    ];
  }
}
