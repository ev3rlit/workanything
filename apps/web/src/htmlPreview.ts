import type { CanvasObject, DocumentSession } from "./document";

export const DEFAULT_HTML = `<!doctype html>
<html lang="ko"><meta charset="utf-8">
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;font:16px system-ui;background:#fff;color:#202631}button{font:inherit;padding:8px 16px}</style>
<h1>HTML 미리보기</h1><button onclick="this.textContent='클릭했습니다'">눌러 보세요</button></html>`;

export function createHtmlObject(
  text = DEFAULT_HTML,
  title = "HTML 화면",
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind: "html",
    title,
    x: 64,
    y: 80,
    width: 800,
    height: 680,
    z: 1,
    color: "#ffffff",
    text,
    data: {},
    contentVersion: 1,
  };
}

type HtmlRun = {
  source: string | null;
  generation: number;
  nonce: string;
  input: boolean;
  escapeArmed: boolean;
  status: string;
  error: string;
};
type Record = { value: HtmlRun; listeners: Set<() => void> };
const stores = new WeakMap<DocumentSession, Map<string, Record>>();
const templateStarts = new Map<string, string>();
function record(session: DocumentSession, id: string) {
  let store = stores.get(session);
  if (!store) {
    store = new Map();
    stores.set(session, store);
  }
  let item = store.get(id);
  if (!item) {
    item = {
      value: {
        source: null,
        generation: 0,
        nonce: "",
        input: false,
        escapeArmed: false,
        status: "중지됨",
        error: "",
      },
      listeners: new Set(),
    };
    store.set(id, item);
  }
  return item;
}
export function htmlRunSnapshot(session: DocumentSession, id: string) {
  return record(session, id).value;
}
export function subscribeHtmlRun(
  session: DocumentSession,
  id: string,
  listener: () => void,
) {
  const item = record(session, id);
  item.listeners.add(listener);
  return () => {
    item.listeners.delete(listener);
  };
}
export function updateHtmlRun(
  session: DocumentSession,
  id: string,
  patch: Partial<HtmlRun>,
) {
  const item = record(session, id);
  item.value = {
    ...item.value,
    ...patch,
    ...(patch.input !== undefined || patch.source === null
      ? { escapeArmed: false }
      : {}),
  };
  item.listeners.forEach((listener) => listener());
}
export function startHtmlRun(session: DocumentSession, id: string) {
  const object = session.snapshot().objects.find((item) => item.id === id);
  if (!session.editable || session.viewOnly || object?.kind !== "html")
    throw Error("편집 가능한 HTML 오브젝트에서 실행하세요.");
  if (!object.text.trim()) throw Error("실행할 HTML을 입력하세요.");
  if (new TextEncoder().encode(object.text).length > 1_000_000)
    throw Error("HTML은 UTF-8 1,000,000바이트 이내로 입력하세요.");
  const previous = htmlRunSnapshot(session, id);
  updateHtmlRun(session, id, {
    source: object.text,
    generation: previous.generation + 1,
    nonce: crypto.randomUUID(),
    input: false,
    status: "화면 여는 중…",
    error: "",
  });
}
export function stopHtmlRun(
  session: DocumentSession,
  id: string,
  status = "중지됨",
) {
  updateHtmlRun(session, id, { source: null, input: false, status, error: "" });
}
/** Only the local, explicit creation gesture may start a fresh template once. */
export function allowHtmlTemplateStart(object: CanvasObject) {
  if (templateStarts.size >= 16)
    templateStarts.delete(templateStarts.keys().next().value!);
  templateStarts.set(object.id, object.text);
}
export function consumeHtmlTemplateStart(
  session: DocumentSession,
  object: CanvasObject,
) {
  const source = templateStarts.get(object.id);
  templateStarts.delete(object.id);
  if (source !== undefined && source === object.text)
    startHtmlRun(session, object.id);
}

/** Derived execution only. The shared HTML stays byte-for-byte in Object.text. */
function htmlFrameBridge(nonce: string) {
  let input = false,
    armed = false,
    escapeDown = false;
  let locked = !!document.pointerLockElement;
  const send = (type: string, message = "") =>
    parent.postMessage(
      {
        channel: "workanything.html.v1",
        nonce,
        type,
        message: String(message).slice(0, 2000),
      },
      "*",
    );
  const arm = (value: boolean) => {
    if (armed === value) return;
    armed = value;
    send(value ? "escape-armed" : "escape-reset");
  };
  window.addEventListener("message", (event) => {
    const value = event.data;
    if (
      event.source !== parent ||
      value?.channel !== "workanything.html.v1" ||
      value.nonce !== nonce ||
      value.type !== "input" ||
      typeof value.active !== "boolean"
    )
      return;
    input = value.active;
    escapeDown = false;
    arm(false);
    if (!input && document.pointerLockElement) document.exitPointerLock();
  });
  window.addEventListener("error", (event) => send("error", event.message));
  window.addEventListener("unhandledrejection", (event) =>
    send("error", event.reason?.message || event.reason),
  );
  window.addEventListener("load", () => send("ready"), { once: true });
  window.addEventListener(
    "keydown",
    (event) => {
      if (!input || event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Escape") {
        if (!["Shift", "Control", "Alt", "Meta"].includes(event.key))
          arm(false);
        return;
      }
      if (event.repeat || escapeDown) return;
      escapeDown = true;
      if (!armed) {
        arm(true);
        return;
      } // First Escape belongs to the HTML app.
      input = false;
      arm(false);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (document.pointerLockElement) document.exitPointerLock();
      send("escape");
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Escape") escapeDown = false;
    },
    true,
  );
  window.addEventListener("pointerdown", () => arm(false), true);
  window.addEventListener("wheel", () => arm(false), {
    capture: true,
    passive: true,
  });
  window.addEventListener("compositionstart", () => arm(false), true);
  document.addEventListener("pointerlockchange", () => {
    const next = !!document.pointerLockElement;
    // Chromium may consume the unlocking Escape before DOM keydown. Count
    // that unlock once, but keep HTML input until the next Escape.
    if (input && locked && !next) {
      escapeDown = false;
      arm(true);
    }
    locked = next;
  });
}

export function htmlPreviewDocument(source: string, nonce: string) {
  const policy =
    "default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const script =
    `<script>(${htmlFrameBridge.toString()})(${JSON.stringify(nonce)})` +
    "</" +
    "script>";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${policy}">${script}</head><body>${source}</body></html>`;
}
