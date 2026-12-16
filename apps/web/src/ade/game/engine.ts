import type { Settings, State } from "./garden";

export type Focus = "world" | "keeper" | "echo" | "fragments";
export type SceneItem = { focus: Focus; name: string; children: string[] };
export type Environment = {
  canvas: HTMLCanvasElement;
  settings: Settings;
  signal: AbortSignal;
};
export type Engine = {
  render: (state: State, settings: Settings, focus: Focus) => void;
  suspend: (paused: boolean) => void;
  dispose: () => void;
  inspect: () => {
    items: SceneItem[];
    draws?: number;
    triangles?: number;
    gpu?: number;
    gpuSequence?: number;
    renderer: string;
  };
};
export type Factory = (env: Environment) => Promise<Engine>;

export function sceneItem(focus: Focus, names: string[]): SceneItem {
  return {
    focus,
    name: { world: "정원", keeper: "루미", echo: "메아리", fragments: "별빛" }[
      focus
    ],
    children: names,
  };
}
export const WIDTH = 960,
  HEIGHT = 540;
export function gpuTimer(
  ctx: WebGLRenderingContext | WebGL2RenderingContext | null,
) {
  const gl = ctx && "createQuery" in ctx ? ctx : undefined;
  const ext = gl?.getExtension("EXT_disjoint_timer_query_webgl2");
  let pending: WebGLQuery | null = null,
    ms: number | undefined;
  let frame = 0,
    sequence = 0;
  return {
    measure(run: () => void) {
      if (!gl || !ext || gl.isContextLost()) {
        ms = undefined;
        run();
        return;
      }
      if (pending && gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          ms = gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6;
          sequence++;
        } else ms = undefined;
        gl.deleteQuery(pending);
        pending = null;
      }
      if (
        !pending &&
        frame++ % 8 === 0 &&
        !gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)
      ) {
        pending = gl.createQuery();
        if (pending) {
          gl.beginQuery(ext.TIME_ELAPSED_EXT, pending);
          try {
            run();
          } finally {
            gl.endQuery(ext.TIME_ELAPSED_EXT);
          }
          return;
        }
      }
      run();
    },
    get time() {
      return ms;
    },
    get sequence() {
      return sequence;
    },
    dispose() {
      if (pending) gl?.deleteQuery(pending);
      pending = null;
    },
  };
}
export function abortIfClosed(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("중단했습니다.", "AbortError");
}
export function bob(tick: number, gravity: number) {
  // A periodic small hop, in metres. Gravity changes only the flight curve.
  const time = (tick % 18) / 30;
  return Math.max(0, 0.5 * gravity * time * (0.6 - time));
}
