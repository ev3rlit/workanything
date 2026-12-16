import * as T from "three";
import { classic } from "../modeling/appearance";
import { applyFinish } from "../modeling/surface";
import { bob } from "./engine";
import type { Design, State } from "./garden";

export function material(color: string, emissive?: string) {
  return new T.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.79,
    metalness: 0.06,
    emissive: emissive ?? "#000",
    emissiveIntensity: emissive ? 1.25 : 0,
  });
}
type Point3 = [number, number, number];
export function place<G extends T.BufferGeometry, M extends T.Material>(
  parent: T.Object3D,
  name: string,
  geometry: G,
  mat: M,
  position: Point3,
  scale?: Point3,
) {
  const mesh = new T.Mesh(geometry, mat);
  mesh.name = name;
  mesh.position.set(...position);
  if (scale) mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}
export function group(
  parent: T.Object3D,
  name: string,
  position: Point3 = [0, 0, 0],
) {
  const node = new T.Group();
  node.name = name;
  node.position.set(...position);
  parent.add(node);
  return node;
}
export function star(radius = 0.1, depth = 0.045) {
  const shape = new T.Shape();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4,
      r = i % 2 ? radius * 0.36 : radius;
    if (!i) shape.moveTo(r, 0);
    else shape.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  shape.closePath();
  const g = new T.ExtrudeGeometry(shape, {
    depth,
    bevelThickness: depth * 0.18,
    bevelSize: depth * 0.22,
    bevelSegments: 1,
  });
  g.center();
  return g;
}
// Rigid skeletal parts keep the hood's silhouette clean. The shoulders, legs and
// head share stable node names for timeline animation and GLB retargeting.
export function lumi(design: Design) {
  const root = new T.Group();
  root.name = "Lumi";
  const { hood, sides, hem } = design.shape ?? classic;
  function joint(parent: T.Object3D, name: string, position: Point3) {
    const bone = new T.Bone();
    bone.name = name;
    bone.position.set(...position);
    parent.add(bone);
    return bone;
  }
  const hips = joint(root, "Hips", [0, 0.24, 0]),
    body = joint(hips, "Spine", [0, 0.21, 0]),
    head = joint(body, "Head", [0, 0.56, 0]);
  const cloth = material(design.palette[design.concept]),
    gold = material("#ffbc51", "#67350a"),
    cream = material("#fff4cb");
  const trim = material(["#177d77", "#c55532", "#7956c3"][design.concept]);
  const denim = material("#182b4a"),
    navy = material("#0a1331"),
    light = material("#fff1ac", "#ffd37a");
  const sphere = new T.SphereGeometry(1, 18, 12);
  const oval = (
    parent: T.Object3D,
    name: string,
    m: T.Material,
    p: Point3,
    size: Point3,
  ) => place(parent, name, sphere, m, p, size);
  // Bell cape with a dark folded lining and contrasting hem.
  place(
    body,
    "Cape",
    new T.CylinderGeometry(0.145, hem, 0.49, sides),
    cloth,
    [0, 0, 0],
  );
  place(
    body,
    "Hem",
    new T.CylinderGeometry(hem - 0.003, hem + 0.017, 0.05, sides),
    gold,
    [0, -0.228, 0],
  );
  place(
    body,
    "Collar",
    new T.TorusGeometry(0.202, 0.065, 7, 20),
    trim,
    [0, 0.152, 0],
  ).rotation.x = Math.PI / 2;
  place(body, "Clasp", star(0.106), gold, [0, 0.11, 0.255]);
  oval(head, "Hood", cloth, [0, 0, 0], [0.52 * hood, 0.48 * hood, 0.47 * hood]);
  oval(head, "Rim", trim, [0, -0.031, 0.258], [0.459, 0.396, 0.26]);
  oval(head, "Mask", navy, [0, -0.036, 0.298], [0.427, 0.355, 0.252]);
  const arms: T.Bone[] = [],
    legs: T.Bone[] = [];
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? "Right" : "Left";
    const arm = joint(body, side + "Arm", [sign * 0.234, 0.082, 0]);
    arms.push(arm);
    oval(
      arm,
      "Sleeve" + side,
      trim,
      [sign * 0.09, -0.07, 0],
      [0.107, 0.16, 0.118],
    ).rotation.z = sign * 0.5;
    oval(
      arm,
      "Paw" + side,
      denim,
      [sign * 0.156, -0.155, 0.035],
      [0.098, 0.106, 0.096],
    );
    const leg = joint(hips, side + "Leg", [sign * 0.148, 0, 0]);
    legs.push(leg);
    oval(leg, "Boot" + side, denim, [0, -0.118, 0.051], [0.132, 0.12, 0.175]);
    oval(
      head,
      "Eye" + side,
      light,
      [sign * 0.147, -0.023, 0.537],
      [0.047, 0.108, 0.027],
    );
    oval(
      head,
      "Blush" + side,
      gold,
      [sign * 0.244, -0.118, 0.493],
      [0.033, 0.016, 0.018],
    );
    if (design.concept === 0) {
      const leaf = oval(
        head,
        "Leaf" + side,
        sign > 0 ? cloth : trim,
        [sign * 0.144, 0.56, 0],
        [0.115, sign > 0 ? 0.27 : 0.196, 0.072],
      );
      leaf.rotation.z = -sign * (sign > 0 ? 0.63 : 0.94);
      const tip = place(
        leaf,
        "Tip" + side,
        new T.ConeGeometry(0.48, 0.72, 6),
        leaf.material,
        [0, 1, 0],
      );
      tip.scale.z = 0.8;
    } else if (design.concept === 2) {
      const stick = place(
        head,
        "Antenna" + side,
        new T.CylinderGeometry(0.012, 0.022, 0.365, 6),
        trim,
        [sign * 0.218, 0.532, 0],
      );
      stick.rotation.z = -sign * 0.44;
      oval(
        head,
        "Pearl" + side,
        gold,
        [sign * 0.302, 0.714, 0],
        [0.053, 0.053, 0.053],
      );
      const wing = oval(
        body,
        "Wing" + side,
        trim,
        [sign * 0.39, 0.04, -0.22],
        [0.219, 0.431, 0.055],
      );
      wing.rotation.z = -sign * 0.78;
      oval(wing, "WingSpot" + side, cloth, [0, 0.24, 0.51], [0.68, 0.5, 0.63]);
      oval(wing, "WingPearl" + side, cream, [0, 0.4, 1.11], [0.26, 0.16, 0.43]);
    }
  }
  if (design.concept === 1) {
    place(
      head,
      "Handle",
      new T.TorusGeometry(0.178, 0.03, 8, 18),
      gold,
      [0, 0.55, 0],
    );
    place(head, "Star", star(0.096), light, [0, 0.584, 0.032]);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * i) / 4;
      oval(
        head,
        "Petal" + i,
        cloth,
        [Math.sin(a) * 0.34, 0.082, Math.cos(a) * 0.34],
        [0.189, 0.343, 0.165],
      );
    }
  } else if (design.concept === 0)
    oval(head, "Seed", gold, [0, 0.437, 0.085], [0.084, 0.09, 0.073]);
  if (design.finish) applyFinish(root, design.finish);
  const tracks = [...arms, ...legs].map(
    (bone, i) =>
      new T.QuaternionKeyframeTrack(
        bone.name + ".quaternion",
        [0, 0.25, 0.5, 0.75, 1],
        [0, 1, 0, -1, 0].flatMap((n) =>
          new T.Quaternion()
            .setFromAxisAngle(
              new T.Vector3(1, 0, 0),
              n * (i % 2 === 0 ? 1 : -1) * (i < 2 ? 0.64 : -0.56),
            )
            .toArray(),
        ),
      ),
  );
  const clip = new T.AnimationClip("LumiWalk", 1, [
    ...tracks,
    new T.VectorKeyframeTrack(
      "Hips.position",
      [0, 0.25, 0.5, 0.75, 1],
      [0, 0.24, 0, 0, 0.32, 0, 0, 0.24, 0, 0, 0.32, 0, 0, 0.24, 0],
    ),
  ]);
  root.animations = [clip];
  function pose(animation: State["animation"], tick: number, gravity: number) {
    const t = tick / 30,
      moving = animation === "walk",
      pulse = animation === "pulse";
    const stride = moving ? Math.sin(t * Math.PI * 3.333) : 0;
    hips.position.y =
      0.24 +
      (moving ? bob(tick, gravity) * 0.27 : 0.011 * (1 + Math.sin(t * 3))) +
      (pulse ? 0.065 : 0);
    body.rotation.x =
      animation === "weak" ? 0.32 : animation === "fade" ? 0.72 : 0;
    head.rotation.x = -0.095 + Math.sin(t * 3) * 0.032;
    head.rotation.z = animation === "clear" ? 0.16 : Math.cos(t * 2) * 0.03;
    arms.forEach((v, i) => {
      v.rotation.x = pulse ? -1.24 : stride * 0.68 * (i ? 1 : -1);
      v.rotation.z =
        (i ? 1 : -1) * (animation === "clear" ? 1.66 : pulse ? 0.84 : 0);
    });
    legs.forEach((v, i) => (v.rotation.x = stride * 0.51 * (i ? -1 : 1)));
  }
  return { root, pose, clip };
}
export function release(root: T.Object3D) {
  const materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>(),
    textures = new Set<T.Texture>();
  root.traverse((o) => {
    const mesh = o as T.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material)
      for (const mat of Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material])
        materials.add(mat);
    if ((o as T.InstancedMesh).isInstancedMesh)
      (o as T.InstancedMesh).dispose();
    if ((o as T.SkinnedMesh).isSkinnedMesh)
      (o as T.SkinnedMesh).skeleton?.dispose();
  });
  for (const geo of geometries) geo.dispose();
  for (const mat of materials) {
    for (const value of Object.values(mat))
      if (value instanceof T.Texture) textures.add(value);
    mat.dispose();
  }
  for (const tex of textures) {
    tex.dispose();
    if (typeof ImageBitmap !== "undefined" && tex.image instanceof ImageBitmap)
      tex.image.close();
  }
  root.clear();
}
