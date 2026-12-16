import { describe, it, expect } from "vitest";
import {
  Mesh,
  MeshStandardMaterial,
  BoxGeometry,
  Group,
  Quaternion,
} from "three";
import { lumi, release } from "../game/lumi";
import { defaultDesign } from "../game/garden";
import { classic, finish, factor, fragment, satin } from "./appearance";
import { inspect, withinBudget } from "./inspect";
import { retarget } from "./motion";
import { fileKey, parseFiles, uniqueNames } from "./formats";
import { modelSchema, inspectBundle, preset } from "./schema";
import { resolved } from "./store";
import { moveCamera } from "./viewer";

describe("linked 3D source and views", () => {
  it("clamps camera without moving the source and tints only the specified mesh", () => {
    const config = preset("front").camera;
    expect(
      moveCamera(config, { yaw: -46, distance: 100, pitch: -144 }),
    ).toMatchObject({ yaw: -46, pitch: -85, distance: 6 });
    expect(config.yaw).toBe(0);
    const rig = lumi({
      ...defaultDesign,
      finish: { ...satin, tint: "#ff00ff", pattern: "ribbon" },
    });
    const get = (name: string) =>
      (
        rig.root.getObjectByName(name) as Mesh<
          BoxGeometry,
          MeshStandardMaterial
        >
      ).material;
    expect(get("Hood").color.getHexString()).toBe("ff00ff");
    expect(get("Cape").color.getHexString()).not.toBe("ff00ff");
    const pattern = finish.parse({
      ...satin,
      frequency: 1,
      amount: 0.6,
      pattern: "dots",
    });
    expect(factor(pattern, 0.25, 0.25)).toBeCloseTo(0.4);
    expect(factor(pattern, 0.25, 0.75)).toBe(1);
    expect(fragment(pattern)).toContain("waUv.x");
    expect(finish.safeParse({ ...pattern, pattern: "return" }).success).toBe(
      false,
    );
    release(rig.root);
  });
  it("regenerates the geometry and maps local joint deltas onto a different bind rotation", () => {
    const source = lumi(defaultDesign),
      dest = lumi({
        ...defaultDesign,
        concept: 1,
        shape: { ...classic, sides: 24 },
      });
    const old = inspect(source.root),
      next = inspect(dest.root);
    expect(
      next.meshes.find((o) => o.name === "Cape")!.triangles,
    ).toBeGreaterThan(old.meshes.find((o) => o.name === "Cape")!.triangles);
    expect(withinBudget(next, 1, true, true)).toBe(false);
    const to = dest.root.getObjectByName("LeftArm")!;
    to.name = "SleevePivot";
    to.rotation.z = 0.3;
    const targetBind = to.quaternion.clone();
    const result = retarget(source.root, dest.root, [
      { from: "LeftArm", to: to.name },
    ]);
    expect(result.mapped).toHaveLength(5);
    const q = result.clips[0].tracks.find(
      (o) => o.name === "SleevePivot.quaternion",
    )!;
    expect(
      new Quaternion().fromArray(q.values).angleTo(targetBind),
    ).toBeLessThan(0.001);
    expect(
      new Quaternion().fromArray(q.values, 4).angleTo(targetBind),
    ).toBeGreaterThan(0.1);
    release(source.root);
    release(dest.root);
  });
  it("rejects stale or out-of-range typed inputs", () => {
    const model = modelSchema.parse({});
    const change = (value: number) => ({
      status: "connected" as const,
      packet: { value, sequence: 1, time: 0, stream: "a" },
    });
    expect(
      resolved(model, { inputs: { light: change(8), roughness: change(0.2) } }),
    ).toMatchObject({ light: 8, finish: { roughness: 0.2 } });
    expect(() => resolved(model, { inputs: { light: change(11) } })).toThrow(
      "범위",
    );
    expect(() =>
      resolved(model, { inputs: { frequency: { status: "denied" } } }),
    ).toThrow("연결");
    expect(model.light).not.toBe(8);
  });
  it("limits attachments and rejects paths and missing data", async () => {
    expect(fileKey("./A%20B.bin")).toBe("A B.bin");
    for (const s of [
      "https://x.invalid/file",
      "%2e%2e%2fsecret",
      "..",
      "private\\x",
      "data:text/html,Hello",
    ])
      expect(() => fileKey(s)).toThrow();
    const file = new File(["v 0 0 0"], "zero.obj");
    expect(() => inspectBundle([file, file], (o) => o.size)).toThrow();
    expect(() => inspectBundle([file], () => 33 * 1024 * 1024)).toThrow();
    await expect(
      parseFiles([file], new AbortController().signal),
    ).rejects.toThrow();
    const root = new Group();
    for (let i = 0; i < 3; i++) {
      const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
      mesh.name = "M";
      root.add(mesh);
    }
    uniqueNames(root);
    expect(new Set(root.children.map((o) => o.name)).size).toBe(3);
    release(root);
  });
});
