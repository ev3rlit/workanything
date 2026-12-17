import { HarborCamera, openingView } from "@workanything/harbor-camera";
import type { Change } from "@workanything/ade-sdk";
import { controls, defaults, inputs, windOffset, type Control } from "./light";
import { enter } from "./session";

type Viewport = {
  target: HTMLCanvasElement;
  scope: object;
  reduced: boolean;
  quality(): { focus: boolean; width: number };
  subscribe(
    input: Control,
    callback: (change: Change<unknown>) => void,
  ): () => void;
  publish(output: "fps", value: number): void;
  fail(reason?: unknown): void;
  present?(target: HTMLCanvasElement, dusk: number): void;
};

// A camera belongs to the object and outlives temporary pauses. Only a live
// mount owns input listeners, subscriptions or a share of the WebGL context.
export function createView(initial: unknown) {
  const view = openingView(initial);
  const camera = new HarborCamera(view);
  return function mount({
    target,
    scope,
    reduced,
    quality,
    subscribe,
    publish,
    fail,
    present,
  }: Viewport) {
    target.dataset.harbor = view;
    const light = defaults();
    const stop: (() => void)[] = [];
    const events = new AbortController();
    const { signal } = events;
    let drag: { id: number; x: number; y: number } | undefined;
    function reset() {
      camera.release();
      drag = undefined;
    }
    function dispose() {
      events.abort();
      reset();
      for (const end of stop.splice(0).reverse()) end();
      camera.light = undefined;
    }
    try {
      for (const key of inputs)
        stop.push(
          subscribe(key, ({ status, packet }) => {
            const value = packet?.value;
            const n =
              status === "connected" &&
              typeof value === "number" &&
              Number.isFinite(value)
                ? Math.min(1, Math.max(0, value))
                : undefined;
            if (key === "dusk") camera.light = n ?? controls.dusk.value;
            if (key === "wind" && !reduced) {
              light.windOffset =
                n !== undefined && packet
                  ? windOffset(
                      scope,
                      { source: packet.stream, output: key },
                      n,
                      performance.now() / 1000,
                    )
                  : 0;
            }
            light[key] = n ?? controls[key].value;
          }),
        );
      stop.push(
        enter({
          target,
          camera,
          light,
          quality,
          reduced,
          publish: (fps) => publish("fps", fps),
          fail,
          present,
        }),
      );
    } catch (error) {
      dispose();
      throw error;
    }
    window.addEventListener("blur", reset, { signal });
    target.addEventListener("blur", reset, { signal });
    target.addEventListener(
      "wheel",
      (e) => {
        if (!quality().focus || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        camera.zoom(
          e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1),
        );
      },
      { signal, passive: false },
    );
    function key(e: KeyboardEvent) {
      const down = e.type === "keydown";
      if (!quality().focus || (down && (e.ctrlKey || e.metaKey || e.altKey)))
        return;
      if (camera.key(e.code, down, e.repeat)) {
        e.stopPropagation();
        e.preventDefault();
      }
    }
    target.addEventListener("keydown", key, { signal });
    target.addEventListener("keyup", key, { signal });
    target.addEventListener(
      "pointerdown",
      (e) => {
        if (
          !quality().focus ||
          !e.isPrimary ||
          e.button !== 0 ||
          e.ctrlKey ||
          e.metaKey
        )
          return;
        target.focus({ preventScroll: true });
        if (e.isTrusted) target.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
        e.preventDefault();
        e.stopPropagation();
      },
      { signal },
    );
    target.addEventListener(
      "pointermove",
      (e) => {
        if (!quality().focus || !drag || drag.id !== e.pointerId) return;
        const scale =
          1.75 / Math.max(120, target.getBoundingClientRect().height);
        camera.look((e.clientX - drag.x) * scale, (drag.y - e.clientY) * scale);
        drag.x = e.clientX;
        drag.y = e.clientY;
      },
      { signal },
    );
    target.addEventListener(
      "lostpointercapture",
      () => {
        drag = undefined;
      },
      { signal },
    );
    return dispose;
  };
}
