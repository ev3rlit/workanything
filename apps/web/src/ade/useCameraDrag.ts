import { useLayoutEffect, useRef, type PointerEvent } from "react";

type Start<T> = {
  id: number;
  x: number;
  y: number;
  camera: T;
  pan: boolean;
  move: boolean;
  node: HTMLCanvasElement;
  events: AbortController;
};

/** A viewport owns its pointer until release. Cancellation also restores its
 * local camera, before Escape can reach the surrounding sheet or workspace. */
export function useCameraDrag<T>(
  enabled: boolean,
  restore?: (camera: T) => void,
) {
  const drag = useRef<Start<T> | undefined>(undefined);
  const rollback = useRef(restore);
  useLayoutEffect(() => {
    rollback.current = restore;
  });
  function release(cancel: boolean, id?: number) {
    const start = drag.current;
    if (!start || (id !== undefined && start.id !== id)) return;
    drag.current = undefined;
    start.events.abort();
    delete start.node.dataset.editorEscape;
    if (start.node.hasPointerCapture(start.id))
      start.node.releasePointerCapture(start.id);
    if (cancel) rollback.current?.(start.camera);
    return start;
  }
  useLayoutEffect(() => {
    if (enabled)
      return () => {
        release(true);
      };
  }, [enabled]);
  function begin(e: PointerEvent<HTMLCanvasElement>, camera: T) {
    if (!enabled || e.button !== 0 || !e.isPrimary || drag.current) return;
    e.stopPropagation();
    const node: HTMLCanvasElement = e.currentTarget;
    node.focus({ preventScroll: true });
    node.setPointerCapture(e.pointerId);
    node.dataset.editorEscape = "draft";
    const events = new AbortController();
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      camera,
      move: false,
      pan: e.shiftKey,
      node,
      events,
    };
    window.addEventListener("blur", () => release(true), {
      signal: events.signal,
    });
    node.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key !== "Escape" || ev.isComposing) return;
        ev.preventDefault();
        ev.stopPropagation();
        release(true);
      },
      { signal: events.signal },
    );
  }
  function cancel(e: PointerEvent<HTMLCanvasElement>) {
    release(true, e.pointerId);
  }
  return { drag, begin, cancel, finish: (id: number) => release(false, id) };
}
