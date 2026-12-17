import { createHarbor } from "./renderer";
import { HarborCamera } from "@workanything/harbor-camera";
import type { Lighting } from "./light";

type World = ReturnType<typeof createHarbor>;
let shared: World | undefined;
let users = 0;
let closeTimer: number | undefined;
function release() {
  if (--users === 0) {
    closeTimer = window.setTimeout(() => {
      shared?.dispose();
      shared = undefined;
    }, 1800);
  }
}

type Visit = {
  target: HTMLCanvasElement;
  camera: HarborCamera;
  light: Lighting;
  quality: () => { focus: boolean; width: number };
  reduced: boolean;
  publish: (fps: number) => void;
  fail: (reason?: unknown) => void;
  present?(target: HTMLCanvasElement, dusk: number): void;
};

export function enter({
  target,
  camera,
  light,
  quality,
  reduced,
  publish,
  fail,
  present,
}: Visit) {
  const context = target.getContext("2d", { alpha: false });
  if (!context) throw Error("Canvas 2D");
  const ctx = context;
  if (!shared || shared.canvas.getContext("webgl2")?.isContextLost()) {
    shared?.dispose();
    shared = createHarbor();
  }
  const world = shared;
  users++;
  clearTimeout(closeTimer);
  let last = -Infinity,
    next = 0,
    request = 0,
    started = 0,
    count = 0;
  let slow = 0,
    previous: number[] | undefined;
  function resume() {
    cancelAnimationFrame(request);
    started = count = next = 0;
    last = -Infinity;
    slow = 0;
    previous = undefined;
    camera.release();
    if (!document.hidden) request = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    if (document.hidden) return;
    if (now >= next - 1) {
      const { width: desired, focus } = quality();
      const elapsed = now - last;
      const interval = 1000 / (focus ? 60 : 30);
      next = Math.max(now + interval * 0.75, (next || now) + interval);
      last = now;
      // Slow software rasterizers stay interactive without queueing full
      // resolution frames. Re-evaluate the budget after a visibility change.
      if (Number.isFinite(elapsed) && elapsed > 105)
        slow = Math.min(6, slow + 1);
      else if (elapsed < 49) slow = Math.max(0, slow - 0.1);
      const width =
        !reduced && slow >= 4
          ? Math.min(desired, focus ? 768 : 480)
          : desired > world.maxWidth
            ? 1920
            : desired;
      const frame = camera.frame(
        Number.isFinite(elapsed) ? elapsed / 1000 : 0,
        reduced,
      );
      // Use rAF's shared timestamp so a returning view rejoins the same
      // orbit, wind and tide as its sibling. Only navigation is per view.
      if (!reduced) frame[7] = now / 1000;
      if (camera.light !== undefined) frame[8] = camera.light;
      const settings = { ...light, dusk: frame[8] };
      const state = [
        ...frame.slice(0, 9),
        settings.fog,
        settings.clouds,
        settings.wind,
        settings.lights,
        width,
      ];
      if (!reduced || !previous || state.some((n, i) => n !== previous?.[i])) {
        try {
          const eye = world.draw(frame, settings, width);
          camera.accept(frame, eye);
          if (target.width !== width || target.height !== world.canvas.height) {
            target.width = width;
            target.height = world.canvas.height;
          }
          ctx.drawImage(world.canvas, 0, 0);
          if (!previous) target.dataset.live = "true";
          if (!previous || previous[8] !== frame[8])
            target.dataset.dusk = String(frame[8]);
          present?.(target, frame[8]);
          previous = state;
          if (!started) started = now;
          else {
            count++;
            if (now - started >= 750) {
              publish((count * 1000) / (now - started));
              started = now;
              count = 0;
            }
          }
        } catch (reason) {
          fail(reason);
          return;
        }
      }
    }
    request = requestAnimationFrame(tick);
  }
  world.canvas.addEventListener("webglcontextlost", fail);
  document.addEventListener("visibilitychange", resume);
  resume();
  return () => {
    cancelAnimationFrame(request);
    document.removeEventListener("visibilitychange", resume);
    world.canvas.removeEventListener("webglcontextlost", fail);
    camera.release();
    delete target.dataset.live;
    delete target.dataset.dusk;
    release();
  };
}
