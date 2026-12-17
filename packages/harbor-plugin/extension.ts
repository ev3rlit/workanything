import type { RendererApi } from "@workanything/ade-sdk/object";
import type { channels } from "./manifest";
import { createView } from "./view";

type Api = RendererApi<{ view: string }, typeof channels>;
const api = (window as Window & { workAnything?: Api }).workAnything!;
const target = document.querySelector("canvas")!;
const poster = document.querySelector("img")!;
const error = document.querySelector("output")!;
const motion = api.channels.motion;
let editing = false,
  visible = true,
  view: string | undefined,
  reduced = motion.getSnapshot();
let mount: ReturnType<typeof createView> | undefined;
let leave: (() => void) | undefined;
function pause() {
  leave?.();
  leave = undefined;
}
function fail() {
  pause();
  error.hidden = false;
}
function resume() {
  if (leave || !visible || !mount) return;
  error.hidden = true;
  try {
    leave = mount({
      target,
      scope: api,
      reduced,
      quality: () => ({
        focus: editing,
        width: editing
          ? 1600
          : innerWidth < 360
            ? 640
            : innerWidth < 650
              ? 960
              : 1280,
      }),
      subscribe: (input, callback) => api.channels.subscribe(input, callback),
      publish: (output, value) => {
        void api.channels.publish(output, value).catch(() => {});
      },
      fail,
    });
  } catch {
    fail();
  }
}
motion.subscribe(() => {
  reduced = motion.getSnapshot();
  pause();
  resume();
});
api.onState(({ object, editing: focus }) => {
  const changed = view !== object.data.view;
  if (changed) {
    pause();
    view = object.data.view;
    mount = createView(view);
    const asset = view === "bridge" ? "bridge.jpg" : "overlook.jpg";
    void api
      .asset(asset)
      .then(({ dataUrl }) => {
        if (view === object.data.view) poster.src = dataUrl;
      })
      .catch(() => {
        /* The live surface can still run without a poster. */
      });
  }
  const entering = focus && !editing;
  editing = focus;
  if (changed || entering) resume();
  if (entering) target.focus({ preventScroll: true });
  if (!focus && document.activeElement === target) target.blur();
});
const observer = new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  if (visible) resume();
  else pause();
});
observer.observe(target);
target.addEventListener("pointerdown", () => {
  if (editing) resume();
});
window.addEventListener("pagehide", () => {
  observer.disconnect();
  pause();
});
