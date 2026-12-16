import { describe, expect, it } from "vitest";
import { HarborCamera, openingView, tourDuration } from "./camera";
import { block } from "../model";
import {
  builtIn,
  solsticePorts,
  metricPorts,
  sliderPorts,
  pairs,
} from "../channels/contracts";

function advance(camera: HarborCamera, frames = 60) {
  let view = camera.frame(0);
  for (let i = 0; i < frames; i++) view = camera.frame(1 / 60);
  return view;
}

describe("천문항 camera", () => {
  it("only accepts built-in opening views and restores the object's own shot", () => {
    for (const rejected of [
      null,
      1,
      { eye: [] },
      "constructor",
      "file:///tmp/unknown",
    ]) {
      expect(openingView(rejected)).toBe("overlook");
    }
    const shots = [
      "overlook",
      "bridge",
      "bay",
      "orrery",
      "aerial",
      "lighthouse",
    ];
    shots.forEach((name, i) => {
      const c = new HarborCamera(openingView(name));
      const first = c.frame(0);
      expect(first[8]).toBe(Number([3, 5].includes(i)));
      expect(first[12]).toBe(Number([1, 5].includes(i)));
      const reference = new HarborCamera();
      reference.key("Digit" + (i + 1), true);
      expect(first.slice(0, 7)).toEqual(reference.frame(0).slice(0, 7));
      c.key("Digit2", true);
      c.key("KeyW", true);
      advance(c, 8);
      c.key("KeyR", true);
      expect(c.frame(0).slice(0, 7)).toEqual(first.slice(0, 7));
    });
  });
  it("keeps the closed tour finite and continuous and allows immediate steering", () => {
    const c = new HarborCamera();
    const first = c.frame(0);
    c.key("KeyP", true);
    let last = first;
    let maxDelta = 0;
    for (let i = 0; i < tourDuration * 60; i++) {
      const frame = c.frame(1 / 60);
      const [x, y, z, dx, dy, dz, fov] = frame;
      if (
        !frame.every(Number.isFinite) ||
        y <= 0.84 ||
        fov < 24 ||
        fov > 82 ||
        Math.abs(Math.hypot(dx, dy, dz) - 1) > 1e-5
      )
        throw Error("invalid frame " + i);
      maxDelta = Math.max(
        maxDelta,
        Math.hypot(x - last[0], y - last[1], z - last[2]),
      );
      last = frame;
    }
    expect(maxDelta).toBeLessThan(0.15);
    for (let i = 0; i < 7; i++) expect(last[i]).toBeCloseTo(first[i], 5);
    c.look(1, 0);
    expect(c.touring).toBe(false);
    expect(advance(c)[3]).toBeGreaterThan(0.9);
  });
  it("normalizes diagonal speed and clears held keys on focus loss", () => {
    const c = new HarborCamera();
    const start = c.frame(0);
    for (const k of ["KeyW", "KeyD", "KeyE"]) c.key(k, true);
    const [x, y, z] = advance(c);
    const distance = Math.hypot(x - start[0], y - start[1], z - start[2]);
    expect(distance).toBeGreaterThan(4);
    expect(distance).toBeLessThan(4.5);
    c.release();
    expect(advance(c).slice(0, 3)).toEqual([x, y, z]);
  });
  it("accepts constrained travel, rolls back on dropped frames, ignores late camera replies", () => {
    const c = new HarborCamera();
    c.key("Digit2", true);
    c.key("KeyW", true);
    const step = c.frame(0.065);
    expect(step[12]).toBe(1);
    c.accept(step, [-9.8, 10, 32.6]);
    expect(c.frame(0).slice(0, 3)).toEqual([-9.8, 10, 32.6]);
    const second = c.frame(0.05);
    c.accept(second);
    expect(c.frame(0).slice(0, 3)).toEqual([-9.8, 10, 32.6]);
    c.key("Digit6", true);
    const hill = c.frame(0);
    c.accept(step, [1, 2, 3]);
    expect(c.frame(0)).toEqual(hill);
    c.key("KeyE", true);
    expect(c.frame(0.05)[12]).toBe(0);
    c.key("KeyR", true);
    expect(c.frame(0).slice(0, 3)).toEqual([-20.3, 12.72, 39]);
  });
  it("caps pitch, zoom, time step and bounds when a tab resumes", () => {
    const c = new HarborCamera();
    c.zoom(9000);
    c.look(0, 24);
    c.key("KeyQ", true);
    c.key("KeyD", true);
    c.key("ShiftLeft", true);
    const frame = c.frame(3600);
    expect(frame[7]).toBe(0.1);
    const [x, y, z, dx, , dz, fov] = advance(c, 1500);
    expect(y).toBe(0.84);
    expect(Math.hypot(dx, dz)).toBeGreaterThan(0.04);
    expect(Math.hypot(x, y, z)).toBeLessThan(200);
    expect(fov).toBeCloseTo(80);
    c.zoom(-9000);
    expect(advance(c)[6]).toBeCloseTo(24);
  });
  it("blends dusk, respects external control and freezes idle reduced-motion frames", () => {
    const c = new HarborCamera();
    c.key("KeyN", true);
    c.key("KeyN", true, true);
    const dusk = c.frame(0.1)[8];
    expect(dusk).toBeGreaterThan(0.1);
    expect(dusk).toBeLessThan(0.5);
    c.light = -1;
    c.key("KeyN", true);
    expect(advance(c, 120)[8]).toBe(0);
    c.light = undefined;
    const night = c.frame(0.1, true);
    expect(night[8]).toBe(1);
    expect(c.frame(0.1, true)).toEqual(night);
  });
  it("connects the same persistent level to number inputs and two separate measurements", () => {
    const object = block("solstice", 0, 0, 1);
    expect(object.width / object.height).toBe(16 / 9);
    expect(builtIn(object)).toBe(solsticePorts);
    expect(pairs(sliderPorts, solsticePorts).map((p) => p.input)).toEqual([
      "dusk",
    ]);
    expect(pairs(solsticePorts, metricPorts).map((p) => p.output)).toEqual([
      "gpu",
      "fps",
    ]);
    expect(solsticePorts.inputs.dusk.control).toMatchObject({
      min: 0,
      max: 1,
      step: 0.01,
    });
  });
});
