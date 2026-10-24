import type { DocumentSession } from "./document";
import { authScope } from "./api";
import { setPersonalTransfer, getPersonalTransfer } from "./personalStore";
import type { UiScreen } from "./progressiveUi";
import type { UiStreamEvent } from "./progressiveStream";

export type UiDraft = {
  runId: string;
  baseRevision: string;
  baseScreen: string;
  screen: UiScreen;
  status: "streaming" | "ready" | "canceled" | "error";
  source: "fixture" | "model" | "file";
  capability: "patch-stream" | "final-only";
  errors: string[];
  events: UiStreamEvent[];
};
export type UiLocalState = { mode: "canvas" | "edit" | "connect"; selected?: string; draft?: UiDraft; storageError?: string };
const empty: UiLocalState = { mode: "canvas" };
const entries = new Map<string, UiLocalState>();
const listeners = new Map<string, Set<() => void>>();
const writes = new Map<string, Promise<void>>();
export const uiLocalKey = (session: DocumentSession, objectId: string) => `pui.${authScope(session.auth)}.${objectId}.${session.canvasId}`;
export const uiLocalSnapshot = (key: string) => entries.get(key) ?? empty;
export function uiLocalSubscribe(key: string, callback: () => void) {
  const group = listeners.get(key) ?? new Set(); group.add(callback); listeners.set(key, group);
  return () => { group.delete(callback); if (!group.size) listeners.delete(key); };
}
export function updateUiLocal(key: string, patch: Partial<UiLocalState>) {
  entries.set(key, { ...uiLocalSnapshot(key), ...patch });
  for (const callback of listeners.get(key) ?? []) callback();
}
export async function restoreUiDraft(key: string) {
  if (uiLocalSnapshot(key).draft) return;
  const saved = await getPersonalTransfer<UiDraft>(key);
  if (saved && !uiLocalSnapshot(key).draft) updateUiLocal(key, { draft: { ...saved, status: saved.status === "streaming" ? "canceled" : saved.status } });
}
export function saveUiDraft(key: string, draft: UiDraft) {
  updateUiLocal(key, { draft });
  const immutable = structuredClone(draft);
  const next = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(() => setPersonalTransfer(key, immutable));
  writes.set(key, next);
  void next.then(() => { if (writes.get(key) === next) writes.delete(key); }).catch(() => updateUiLocal(key, { storageError: "개인 초안을 저장하지 못했습니다. JSON을 내려받아 보존하세요." }));
  return next;
}

/** A labeled test producer. These are incoming JSONL patches, never a finished UI split for display. */
export function fixedUiStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = [
    { op: "add", path: "/root", value: "layout" },
    { op: "add", path: "/elements/layout", value: { type: "Stack", props: { direction: "vertical", gap: 16, padding: 24 }, children: ["title", "description", "name", "button"] } },
    { op: "add", path: "/elements/title", value: { type: "Heading", props: { text: "함께 만드는 다음 화면", level: 1 }, children: [] } },
    { op: "add", path: "/elements/description", value: { type: "Text", props: { text: "이 화면은 고정 JSONL 송신원의 패치를 받는 즉시 조립됩니다.", muted: true }, children: [] } },
    { op: "add", path: "/elements/name", value: { type: "Input", props: { name: "name", label: "프로젝트 이름", placeholder: "새 프로젝트" }, children: [] } },
    { op: "add", path: "/elements/button", value: { type: "Button", props: { label: "프로젝트 만들기" }, children: [] } },
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new ReadableStream({
    start(controller) {
      let index = 0;
      const send = () => {
        if (signal.aborted) { controller.close(); return; }
        if (index === lines.length) { controller.close(); return; }
        controller.enqueue(encoder.encode(JSON.stringify(lines[index++]) + "\n"));
        timer = setTimeout(send, 420);
      };
      signal.addEventListener("abort", () => { clearTimeout(timer); try { controller.close(); } catch { /* already closed */ } }, { once: true });
      send();
    },
    cancel() { clearTimeout(timer); },
  });
}
