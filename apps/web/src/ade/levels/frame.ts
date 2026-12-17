// This entry runs only in the nested, opaque HTML renderer.
import * as THREE from "three";
import type { createView } from "../../../../../packages/harbor-plugin/view";
import type { Change } from "@workanything/ade-sdk";

type Factory = (
  module: { exports: unknown },
  exports: unknown,
  require: (path: string) => unknown,
) => void;
function load(files: Record<string, string>) {
  const cache = new Map<string, unknown>();
  const factories = new Map<string, Factory>();
  const register = (name: string, fn: Factory) => factories.set(name, fn);
  Object.assign(globalThis, { register });
  for (const [name, source] of Object.entries(files)) {
    const script = document.createElement("script");
    script.textContent =
      "register(" +
      JSON.stringify(name) +
      ",function(module,exports,require){\n" +
      source +
      "\n});\n//# sourceURL=level/" +
      name;
    document.head.append(script);
    script.remove();
  }
  function require(path: string): unknown {
    if (path === "three") return THREE;
    const name =
      path === "@workanything/harbor-camera"
        ? "camera.ts"
        : path.replace(/^\.\//, "");
    const file =
      name.endsWith(".ts") || name.endsWith(".json") ? name : name + ".ts";
    if (cache.has(file)) return cache.get(file);
    const factory = factories.get(file);
    if (!factory) throw Error("모듈을 찾지 못했습니다 · " + path);
    const module = { exports: {} };
    cache.set(file, module.exports);
    factory(module, module.exports, require);
    cache.set(file, module.exports);
    return module.exports;
  }
  return (require("./view") as { createView: typeof createView }).createView;
}

const pair = new MessageChannel();
const port = pair.port1;
const scope = {};
const views = new Map<string, ReturnType<typeof start>>();
let factory: typeof createView;
const fail = (error: unknown, id?: string) =>
  port.postMessage({
    type: "error",
    id,
    error: error instanceof Error ? error.message.slice(0, 400) : "WebGL 2",
  });
window.addEventListener("error", (event) =>
  fail(event.error ?? Error(event.message)),
);
window.addEventListener("unhandledrejection", (event) => fail(event.reason));
function start(
  id: string,
  view: string,
  reduced: boolean,
  quality: { width: number; focus: boolean },
) {
  const target = document.createElement("canvas");
  target.style.cssText = "width:100%;height:100%";
  document.body.append(target);
  let alive = true;
  const subscriptions = new Map<string, (value: Change<unknown>) => void>();
  let sending = false,
    pending: number | undefined;
  function present(canvas: HTMLCanvasElement, dusk: number) {
    if (!alive) return;
    if (sending) {
      pending = dusk;
      return;
    }
    sending = true;
    void createImageBitmap(canvas)
      .then((bitmap) => {
        if (alive)
          port.postMessage({ type: "frame", id, bitmap, dusk }, [bitmap]);
        else bitmap.close();
      })
      .catch((e) => fail(e, id));
  }
  const leave = factory(view)({
    target,
    scope,
    reduced,
    quality: () => quality,
    fail: (e) => fail(e, id),
    present,
    publish: (_, fps) => port.postMessage({ type: "fps", id, fps }),
    subscribe: (key, fn) => {
      subscriptions.set(key, fn);
      fn({ status: "unlinked" });
      return () => subscriptions.delete(key);
    },
  });
  return {
    dispose() {
      alive = false;
      leave();
      target.remove();
    },
    receive(m: MessageEvent["data"]) {
      switch (m.type) {
        case "ack":
          sending = false;
          if (pending !== undefined) {
            const dusk = pending;
            pending = undefined;
            present(target, dusk);
          }
          break;
        case "quality":
          quality = m.quality;
          break;
        case "input":
          subscriptions.get(m.key)?.(m.change);
          break;
        case "blur":
          target.dispatchEvent(new Event("blur"));
          break;
        case "wheel":
          target.dispatchEvent(new WheelEvent(m.type, m));
          break;
        case "keydown":
        case "keyup":
          target.dispatchEvent(new KeyboardEvent(m.type, m));
          break;
        case "pointermove":
        case "pointerdown":
        case "lostpointercapture":
          target.style.height = m.height + "px";
          target.dispatchEvent(
            new PointerEvent(m.type, { ...m, isPrimary: true }),
          );
          break;
      }
    },
  };
}
port.onmessage = ({ data: m }) => {
  try {
    if (m.type === "init") {
      factory = load(m.files);
      return;
    }
    if (m.type === "start")
      views.set(m.id, start(m.id, m.view, m.reduced, m.quality));
    else if (m.type === "stop") {
      views.get(m.id)?.dispose();
      views.delete(m.id);
    } else views.get(m.id)?.receive(m);
  } catch (e) {
    fail(e, m.id);
  }
};
parent.postMessage(
  {
    scope: "workanything.ade-html.v1",
    nonce: (window as Window & { levelNonce?: string }).levelNonce,
  },
  "*",
  [pair.port2],
);
