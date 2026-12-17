import runtime, { notices } from "virtual:wa-level-runtime";
import { htmlPreviewDocument } from "../../htmlFrameDocument";
import { compileScene } from "../compute";
import type { LevelSource } from "./source";

type Quality = { width: number; focus: boolean };
type Options = {
  target: HTMLCanvasElement;
  view: string;
  reduced: boolean;
  quality: Quality;
  publish: (fps: number) => void;
  fail: (message: string) => void;
};
type Handler = (message: {
  type: string;
  bitmap?: ImageBitmap;
  dusk: number;
  fps: number;
  error?: string;
}) => void;
const pools = new WeakMap<object, Map<string, ReturnType<typeof open>>>();
function open(source: LevelSource) {
  const nonce = crypto.randomUUID();
  const frame = document.createElement("iframe");
  const listeners = new Map<string, Handler>();
  const controller = new AbortController();
  const { signal } = controller;
  frame.sandbox.add("allow-scripts");
  frame.title = "레벨 실행 환경";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.inert = true;
  frame.referrerPolicy = "no-referrer";
  frame.style.cssText =
    "position:fixed;top:0;left:0;pointer-events:none;border:0;opacity:0;width:2px;height:2px";
  let port: MessagePort | undefined;
  const connection = new Promise<MessagePort>((resolve) => {
    window.addEventListener(
      "message",
      (e) => {
        if (
          port ||
          e.source !== frame.contentWindow ||
          e.origin !== "null" ||
          e.data?.scope !== "workanything.ade-html.v1" ||
          e.data.nonce !== nonce ||
          e.ports.length !== 1
        )
          return;
        port = e.ports[0];
        port.onmessage = ({ data }) => {
          if (!data || typeof data.type !== "string") return;
          if (data.type === "error" && !data.id) {
            listeners.forEach((fn) => fn(data));
            return;
          }
          const fn = listeners.get(data.id);
          if (fn) fn(data);
          else if (data.bitmap instanceof ImageBitmap) data.bitmap.close();
        };
        resolve(port);
      },
      { signal },
    );
  });
  frame.srcdoc = htmlPreviewDocument(
    "",
    nonce,
    "window.levelNonce=" +
      JSON.stringify(nonce) +
      ";\n/*! " +
      notices.replaceAll("*/", "* /") +
      " */\n" +
      runtime,
  );
  document.body.append(frame);
  const ready = Promise.all([
    connection,
    compileScene(source.files, signal),
  ]).then(([channel, files]) => {
    if (!signal.aborted) channel.postMessage({ type: "init", files });
    return channel;
  });
  return {
    ready,
    listeners,
    dispose() {
      controller.abort();
      port?.close();
      frame.remove();
    },
  };
}
export function mountLevel(
  scope: object,
  key: string,
  source: LevelSource,
  options: Options,
) {
  let pool = pools.get(scope);
  if (!pool) {
    pool = new Map();
    pools.set(scope, pool);
  }
  let engine = pool.get(key);
  if (!engine) {
    engine = open(source);
    pool.set(key, engine);
  }
  const { target, view, reduced, fail, publish } = options;
  const ctx = target.getContext("2d", { alpha: false });
  const id = crypto.randomUUID();
  const events = new AbortController();
  const { signal } = events;
  let lastSample = -Infinity;
  let quality = options.quality;
  let port: MessagePort | undefined;
  const inputs = new Map<string, unknown>();
  const send = (type: string, payload: object = {}) =>
    port?.postMessage({ ...payload, type, id });
  const timeout = setTimeout(
    () => fail("레벨 실행 시간이 초과되었습니다."),
    30000,
  );
  target.dataset.harbor = view;
  engine.listeners.set(id, (m) => {
    if (m.type === "error") {
      fail(String(m.error ?? "WebGL 2").slice(0, 400));
      return;
    }
    if (
      m.type === "fps" &&
      Number.isFinite(m.fps) &&
      m.fps >= 0 &&
      m.fps <= 1000 &&
      performance.now() - lastSample >= 250
    ) {
      lastSample = performance.now();
      publish(m.fps);
    }
    if (m.type !== "frame" || !(m.bitmap instanceof ImageBitmap)) return;
    const { bitmap } = m;
    try {
      if (
        !ctx ||
        bitmap.width > 4096 ||
        bitmap.height > 4096 ||
        !Number.isFinite(m.dusk)
      )
        throw Error();
      if (target.width !== bitmap.width) target.width = bitmap.width;
      if (target.height !== bitmap.height) target.height = bitmap.height;
      ctx.drawImage(bitmap, 0, 0);
      target.dataset.dusk = String(m.dusk);
      if (!target.dataset.live) target.dataset.live = "true";
      clearTimeout(timeout);
    } catch {
      fail("화면을 표시할 수 없습니다.");
    } finally {
      bitmap.close();
      send("ack");
    }
  });
  void engine.ready
    .then((channel) => {
      if (signal.aborted) return;
      port = channel;
      send("start", { view, reduced, quality });
      for (const [key, change] of inputs) send("input", { key, change });
    })
    .catch((error) => {
      if (!signal.aborted) fail(String(error));
    });
  const blur = () => send("blur");
  target.addEventListener("blur", blur, { signal });
  window.addEventListener("blur", blur, { signal });
  target.addEventListener(
    "wheel",
    (e) => {
      if (!quality.focus || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      send("wheel", { deltaY: e.deltaY, deltaMode: e.deltaMode });
    },
    { signal, passive: false },
  );
  for (const type of ["keydown", "keyup"] as const)
    target.addEventListener(
      type,
      (e) => {
        if (
          !quality.focus ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          !/^(Key[WASDQEPRN]|Arrow(Up|Down|Left|Right)|Digit[1-6]|Shift(Left|Right))$/.test(
            e.code,
          )
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        send(type, { code: e.code, repeat: e.repeat });
      },
      { signal },
    );
  for (const type of [
    "pointerdown",
    "pointermove",
    "lostpointercapture",
  ] as const)
    target.addEventListener(
      type,
      (e) => {
        if (!quality.focus || !e.isPrimary) return;
        if (type === "pointerdown") {
          if (e.button !== 0 || e.ctrlKey || e.metaKey) return;
          target.focus({ preventScroll: true });
          target.setPointerCapture(e.pointerId);
          e.preventDefault();
          e.stopPropagation();
        }
        if (type === "pointermove" && !target.hasPointerCapture(e.pointerId))
          return;
        send(type, {
          pointerId: e.pointerId,
          clientX: e.clientX,
          clientY: e.clientY,
          height: target.getBoundingClientRect().height,
        });
      },
      { signal },
    );
  return {
    input(key: string, change: unknown) {
      inputs.set(key, change);
      send("input", { key, change });
    },
    resize(next: Quality) {
      quality = next;
      send("quality", { quality });
      if (!quality.focus) blur();
    },
    dispose() {
      clearTimeout(timeout);
      events.abort();
      send("stop");
      engine.listeners.delete(id);
      if (!engine.listeners.size) {
        engine.dispose();
        pool.delete(key);
      }
      delete target.dataset.live;
      delete target.dataset.dusk;
    },
  };
}
