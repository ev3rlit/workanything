import { useSyncExternalStore } from "react";
import { authScope, api } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { desktopPersonalCall, hasDesktopPersonalStore } from "./personalStore";
import { UI_DESIGN_LIMITS, readUiDesign } from "./uiDesign";

export type DesignView = {
  width: number;
  height: number;
  selected: string;
  selecting: boolean;
  hidden: boolean;
  measured: boolean;
  source: string;
};
const views = new Map<string, DesignView>(),
  listeners = new Set<() => void>();
let version = 0;
const windowKey = "workanything.ui-design-window.v1";
export let designWindowId: string = crypto.randomUUID();
if (typeof window !== "undefined") {
  try {
    designWindowId = sessionStorage.getItem(windowKey) || designWindowId;
    sessionStorage.setItem(windowKey, designWindowId);
  } catch {
    /* Session-only fallback. */
  }
  // Duplicated browser tabs can inherit sessionStorage. Distinguish them without a user pairing step.
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(windowKey),
      instance = crypto.randomUUID();
    channel.onmessage = (event) => {
      const data = event.data;
      if (
        data?.type === "claim" &&
        data.id === designWindowId &&
        data.instance !== instance
      )
        channel.postMessage({ type: "collision", instance: data.instance });
      else if (data?.type === "collision" && data.instance === instance) {
        designWindowId = crypto.randomUUID();
        try {
          sessionStorage.setItem(windowKey, designWindowId);
        } catch {
          /* optional */
        }
      }
    };
    channel.postMessage({ type: "claim", id: designWindowId, instance });
    window.addEventListener("pagehide", () => channel.close(), { once: true });
  }
}
const selectionWrites = new Map<string, Promise<unknown>>();
const key = (session: DocumentSession, id: string) =>
  `workanything.ui-design-view.v1.${authScope(session.auth)}.${session.canvasId}.${id}`;
export function designView(
  session: DocumentSession,
  object: CanvasObject,
): DesignView {
  const name = key(session, object.id);
  const sources: unknown[] = [object.data.uiDesign];
  let current = object;
  const seen = new Set<string>();
  while (readUiDesign(current)?.baseId && seen.size < 16) {
    const baseId = readUiDesign(current)!.baseId!;
    if (seen.has(baseId)) break;
    seen.add(baseId);
    const base = session.snapshot().objects.find((item) => item.id === baseId);
    sources.push(base?.data.uiDesign ?? null);
    if (!base) break;
    current = base;
  }
  const source = JSON.stringify(sources);
  let view = views.get(name);
  if (view && view.source !== source) {
    view = { ...view, source, measured: false };
    views.set(name, view);
  }
  if (!view) {
    let width = object.width || 1440;
    try {
      width = Number(localStorage.getItem(name)) || width;
    } catch {
      /* Optional personal view. */
    }
    view = {
      width: Math.min(
        UI_DESIGN_LIMITS.maxWidth,
        Math.max(UI_DESIGN_LIMITS.minWidth, width),
      ),
      height: Math.max(400, object.height),
      selected: "",
      selecting: false,
      hidden: false,
      measured: false,
      source,
    };
    views.set(name, view);
  }
  return view;
}
export function updateDesignView(
  session: DocumentSession,
  object: CanvasObject,
  patch: Partial<DesignView>,
) {
  const before = designView(session, object),
    next = {
      ...before,
      ...patch,
      ...(patch.width && patch.width !== before.width
        ? { measured: false }
        : {}),
    };
  if (
    Object.keys(patch).every(
      (field) =>
        before[field as keyof DesignView] === next[field as keyof DesignView],
    )
  )
    return;
  views.set(key(session, object.id), next);
  if (patch.width)
    try {
      localStorage.setItem(key(session, object.id), String(patch.width));
    } catch {
      /* Document storage is separate. */
    }
  version++;
  listeners.forEach((listener) => listener());
}
export function useDesignViews() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}
export function designCanvasObject(
  session: DocumentSession,
  object: CanvasObject,
): CanvasObject {
  if (object.kind !== "ui-design") return object;
  const view = designView(session, object);
  return { ...object, width: view.width, height: view.height };
}
async function sendDesignSelection(
  session: DocumentSession,
  selection: Record<string, unknown>,
) {
  const payload = {
    windowId: designWindowId,
    canvasId: session.canvasId,
    ...selection,
  };
  if (session.personal) {
    if (!hasDesktopPersonalStore())
      return (
        await import("./browserDesignBridge")
      ).publishBrowserDesignSelection(session, selection);
    return desktopPersonalCall("uiDesignSelection", payload);
  }
  return api(
    "/ui-design/selection",
    session.auth.token,
    "POST",
    payload,
    session.auth.serverUrl,
  );
}
export function publishDesignSelection(
  session: DocumentSession,
  selection: Record<string, unknown>,
) {
  const scope = authScope(session.auth);
  const pending = (selectionWrites.get(scope) ?? Promise.resolve())
    .catch(() => {})
    .then(() => sendDesignSelection(session, selection));
  selectionWrites.set(scope, pending);
  void pending
    .finally(() => {
      if (selectionWrites.get(scope) === pending) selectionWrites.delete(scope);
    })
    .catch(() => {});
  return pending;
}
