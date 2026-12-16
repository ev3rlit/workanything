import * as T from "three";
export type Inspection = ReturnType<typeof inspect>;
export function inspect(root: T.Object3D) {
  const meshes: {
    name: string;
    vertices: number;
    triangles: number;
    uv: boolean;
    normals: boolean;
    errors: number;
    flat: number;
    uvOutside: number;
    degenerateUV: number;
    material: string[];
  }[] = [];
  const bones: {
    name: string;
    parent: string;
    position: number[];
    rotation: number[];
  }[] = [];
  const bounds = new T.Box3();
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3();
  const ua = new T.Vector2(),
    ub = new T.Vector2(),
    uc = new T.Vector2();
  let triangles = 0,
    vertices = 0,
    skins = 0,
    badSkin = 0;
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if ((o as T.Bone).isBone)
      bones.push({
        name: o.name,
        parent: o.parent?.name ?? "",
        position: o.position.toArray(),
        rotation: [o.rotation.x, o.rotation.y, o.rotation.z],
      });
    const mesh = o as T.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry,
      pos = geometry.getAttribute("position"),
      uv = geometry.getAttribute("uv"),
      normals = geometry.getAttribute("normal"),
      index = geometry.getIndex();
    const n = index?.count ?? pos?.count ?? 0;
    const row = {
      name: o.name || "Mesh " + (meshes.length + 1),
      vertices: pos?.count ?? 0,
      triangles: Math.floor(n / 3),
      uv: !!uv && uv.count === pos?.count,
      normals: !!normals && normals.count === pos?.count,
      errors: Number(!pos || !n || n % 3 !== 0 || pos.itemSize !== 3),
      flat: 0,
      uvOutside: 0,
      degenerateUV: 0,
      material: (Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material]
      ).map((m) => m.name || m.type),
    };
    meshes.push(row);
    triangles += row.triangles;
    vertices += row.vertices;
    if (meshes.length > 8192 || triangles > 2_000_000 || vertices > 4_000_000)
      throw Error("메시 검사 한도 초과");
    if (!pos) return;
    if ((mesh as T.SkinnedMesh).isSkinnedMesh) {
      skins++;
      const count = (mesh as T.SkinnedMesh).skeleton?.bones?.length ?? 0;
      const joints = geometry.getAttribute("skinIndex"),
        weights = geometry.getAttribute("skinWeight");
      if (
        !count ||
        !weights ||
        !joints ||
        joints.count !== pos.count ||
        weights.count !== pos.count
      )
        badSkin++;
      else
        for (let i = 0; i < pos.count; i++) {
          let sum = 0;
          for (let k = 0; k < 4; k++) {
            const w = weights.getComponent(i, k),
              j = joints.getComponent(i, k);
            if (
              w < 0 ||
              !Number.isFinite(w) ||
              !Number.isInteger(j) ||
              j < 0 ||
              (w > 0 && j >= count)
            )
              badSkin++;
            sum += w;
          }
          if (Math.abs(sum - 1) > 0.001) badSkin++;
        }
    }
    for (let i = 0; i < pos.count; i++) {
      a.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (![a.x, a.y, a.z].every(Number.isFinite)) row.errors++;
      else bounds.expandByPoint(a);
      if (row.normals) {
        const d = b.fromBufferAttribute(normals, i).lengthSq();
        if (!Number.isFinite(d) || d < 1e-12) row.errors++;
      }
      if (row.uv) {
        ua.set(uv.getX(i), uv.getY(i));
        if (!Number.isFinite(ua.x) || !Number.isFinite(ua.y)) row.errors++;
        else if (ua.x < 0 || ua.x > 1 || ua.y < 0 || ua.y > 1) row.uvOutside++;
      }
    }
    for (let i = 0; i + 2 < n; i += 3) {
      const ix = index ? index.getX(i) : i,
        iy = index ? index.getX(i + 1) : i + 1,
        iz = index ? index.getX(i + 2) : i + 2;
      if (
        ![ix, iy, iz].every(
          (v) => Number.isInteger(v) && v >= 0 && v < pos.count,
        )
      ) {
        row.errors++;
        continue;
      }
      a.fromBufferAttribute(pos, ix);
      b.fromBufferAttribute(pos, iy);
      c.fromBufferAttribute(pos, iz);
      if (b.sub(a).cross(c.sub(a)).lengthSq() <= 1e-24) row.flat++;
      if (row.uv) {
        ua.set(uv.getX(ix), uv.getY(ix));
        ub.set(uv.getX(iy), uv.getY(iy));
        uc.set(uv.getX(iz), uv.getY(iz));
        if (Math.abs(ub.sub(ua).cross(uc.sub(ua))) < 1e-10) row.degenerateUV++;
      }
    }
  });
  return {
    meshes,
    bones,
    skins,
    badSkin,
    triangles,
    vertices,
    size: bounds.getSize(new T.Vector3()).toArray(),
    errors: meshes.reduce((s, m) => s + m.errors, 0) + badSkin,
    flat: meshes.reduce((s, m) => s + m.flat, 0),
    missingUV: meshes.filter((m) => !m.uv).length,
    missingNormals: meshes.filter((m) => !m.normals).length,
  };
}
export function withinBudget(
  result: Inspection,
  max: number,
  requireUV: boolean,
  noFlat: boolean,
) {
  return (
    result.triangles > 0 &&
    result.triangles <= max &&
    !result.errors &&
    (!requireUV || !result.missingUV) &&
    (!noFlat || !result.flat)
  );
}
