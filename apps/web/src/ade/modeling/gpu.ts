import * as T from "three";

// Views retain a 2D frame. Share a single WebGL context for synchronous draws.
let gpu: T.WebGLRenderer | undefined,
  count = 0;
export function acquire() {
  if (!gpu) {
    gpu = new T.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    });
    gpu.setClearColor(0, 0);
    gpu.outputColorSpace = T.SRGBColorSpace;
    gpu.toneMapping = T.ACESFilmicToneMapping;
    gpu.debug.onShaderError = (gl, _program, vertex, fragment) => {
      throw Error(
        [gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)]
          .filter(Boolean)
          .join("\n") || "셰이더 프로그램을 만들지 못했습니다.",
      );
    };
  }
  count++;
  return gpu;
}
export function relinquish() {
  count--;
  if (!count && gpu) {
    gpu.dispose();
    gpu.forceContextLoss();
    gpu = undefined;
  }
}
