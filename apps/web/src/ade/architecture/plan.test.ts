import { expect, it } from "vitest";
import * as T from "three";
import {
  area,
  differences,
  divide,
  floor,
  measures,
  merge,
  neighbors,
  partitions,
  resize,
  sample,
  shift,
  walls,
  type Plan,
} from "./plan";
import { solid } from "./solid";
import { floorPorts, spacePorts } from "../channels/contracts";
import { matches } from "@workanything/ade-sdk";

function occupied(p: Plan) {
  const grid = new Uint8Array(p.widthDm * p.depthDm);
  for (const r of p.rooms)
    for (let x = r.x0; x < r.x1; x++)
      for (let z = r.z0; z < r.z1; z++) grid[x + z * p.widthDm]++;
  return new Set(grid);
}
it("external floor state has strict bounds, a continuous tiling and reachable doors", () => {
  expect(matches(floorPorts.outputs.plan, spacePorts.inputs.plan)).toBe(true);
  expect(measures(sample)).toEqual({ area: 57.6, volume: 155.52, count: 3 });
  const [a, b, c] = sample.rooms;
  for (const rooms of [
    [a, b],
    [a, b, { ...c, z0: 35 }],
    [a, b, { ...c, id: b.id }],
    [a, b, { ...c, z0: 50 }],
    [{ ...a, x0: -9 }, b, c],
  ]) {
    expect(() =>
      floorPorts.outputs.plan.data.parse({ ...sample, rooms }),
    ).toThrow();
  }
  expect(() =>
    spacePorts.inputs.plan.data.parse({ ...sample, token: "hidden" }),
  ).toThrow();
  expect(() => floor({ ...sample, heightM: 6.1 })).toThrow();
  expect(() => floor({ ...sample, widthDm: 90.123 })).toThrow();
  expect(walls(sample).filter((w) => w.opening === "door")).toHaveLength(3);
  expect(
    walls(sample).filter((w) => w.opening === "door" && !w.adjacent),
  ).toHaveLength(1);
});
it("an entrance on the right can traverse a shared edge in reverse", () => {
  const reverse = shift(sample, partitions(sample)[0], 20);
  const doors = walls(reverse).filter((w) => w.opening === "door");
  expect(doors.find((w) => !w.adjacent)?.owner).toBe("lounge");
  expect(doors.some((w) => w.owner === "studio")).toBe(true);
  expect(doors.length).toBe(3);
});
it("every valid wall position on the 10 cm grid preserves each cell exactly once", () => {
  for (const part of partitions(sample)) {
    for (let x = part.min - 1; x <= part.max + 1; x++) {
      const moved = shift(sample, part, x);
      expect(occupied(moved)).toEqual(new Set([1]));
      expect(measures(moved)).toEqual(measures(sample));
      expect(moved.rooms.every((r) => area(r) > 0)).toBe(true);
    }
  }
  const next = shift(sample, partitions(sample)[0], 57);
  expect(differences(sample, next).map((o) => o.delta)).toEqual([
    1.28, -0.72, -0.56,
  ]);
  expect(sample.rooms[0].x1).toEqual(55);
});
it("split, rename and join without deleting an unrelated room; reject invalid edges", () => {
  const p = divide(sample, "studio", "z", "north");
  expect(measures(p).count).toBe(4);
  expect(neighbors(p, p.rooms[0]).map((r) => r.id)).toEqual(["north"]);
  expect(merge(p, "studio", "north")).toEqual(sample);
  expect(() => merge(p, "meeting", "studio")).toThrow();
  expect(() => divide(p, "lounge", "z", "wc")).toThrow();
  expect(() => resize(p, "x", 5.7)).toThrow();
  expect(() => resize(p, "x", 9.003)).toThrow();
  const larger = resize(p, "z", 7);
  expect(occupied(larger)).toEqual(new Set([1]));
  expect(measures(larger).area).toBe(63);
});
it("the GLB scene is in metres and the camera cutaway only hides the near facades", () => {
  const building = solid(sample);
  try {
    const mesh = building.root
      .getObjectByName("Room_studio")!
      .getObjectByName("Slab")!;
    const size = new T.Box3().setFromObject(mesh).getSize(new T.Vector3());
    expect(size.toArray()).toEqual([5.5, 0.07, 6.4]);
    const far = building.root.children.filter(
      (c) => c.name.startsWith("Wall_") && c.userData.at === 0,
    );
    const near = building.root.children.filter(
      (c) =>
        c.name.startsWith("Wall_") &&
        c.userData.at === 64 &&
        c.userData.axis === "z",
    );
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((n) => n.visible)).toBe(true);
    building.cutaway(0.5);
    expect(near.every((n) => !n.visible)).toBe(true);
    expect(far.every((n) => n.visible)).toBe(true);
    const bounds = new T.Box3().setFromObject(building.root);
    expect(bounds.max.y).toBeCloseTo(sample.heightM);
  } finally {
    building.dispose();
  }
});
