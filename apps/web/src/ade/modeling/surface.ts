import { Mesh, MeshStandardMaterial, type Object3D } from "three";
import { fragment, type Finish } from "./appearance";
export function applyFinish(root: Object3D, value: Finish) {
  const shader = fragment(value);
  root.traverse((o) => {
    if (!(o instanceof Mesh) || (value.target && o.name !== value.target))
      return;
    const apply = (original: MeshStandardMaterial) => {
      const next =
        original instanceof MeshStandardMaterial
          ? original.clone()
          : new MeshStandardMaterial();
      next.color.set(value.tint);
      next.roughness = value.roughness;
      next.metalness = value.metalness;
      next.onBeforeCompile = (s) => {
        s.vertexShader =
          "varying vec2 waUv;\n" +
          s.vertexShader.replace(
            "#include <uv_vertex>",
            "#include <uv_vertex>\nwaUv = uv;",
          );
        s.fragmentShader =
          "varying vec2 waUv;\n" +
          s.fragmentShader.replace(
            "#include <color_fragment>",
            "#include <color_fragment>\n" + shader,
          );
      };
      next.customProgramCacheKey = () => shader;
      next.userData = { ...next.userData, workanythingFinish: value };
      return next;
    };
    o.material = Array.isArray(o.material)
      ? o.material.map(apply)
      : apply(o.material);
  });
}
