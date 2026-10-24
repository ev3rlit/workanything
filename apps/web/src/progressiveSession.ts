import type { DocumentSession } from "./document";
import { authScope } from "./api";
import {
  setPersonalTransfer,
  getPersonalTransfer,
  deletePersonalTransfer,
} from "./personalStore";
import { UI_LIMITS, validateScreen, type UiScreen } from "./progressiveUi";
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
export type UiLocalState = {
  mode: "canvas" | "edit" | "connect";
  selected?: string;
  draft?: UiDraft;
  previewDraft?: boolean;
  storageError?: string;
};
const empty: UiLocalState = { mode: "canvas" };
const entries = new Map<string, UiLocalState>();
const listeners = new Map<string, Set<() => void>>();
const writes = new Map<string, Promise<void>>();
const versions = new Map<string, number>();
const retiredRuns = new Map<string, Set<string>>();
const cleared = new Set<string>();
export const uiLocalKey = (session: DocumentSession, objectId: string) =>
  `pui.${authScope(session.auth)}.${objectId}.${session.canvasId}`;
export const uiLocalSnapshot = (key: string) => entries.get(key) ?? empty;
export function uiLocalSubscribe(key: string, callback: () => void) {
  const group = listeners.get(key) ?? new Set();
  group.add(callback);
  listeners.set(key, group);
  return () => {
    group.delete(callback);
    if (!group.size) listeners.delete(key);
  };
}
export function updateUiLocal(key: string, patch: Partial<UiLocalState>) {
  entries.set(key, { ...uiLocalSnapshot(key), ...patch });
  for (const callback of listeners.get(key) ?? []) callback();
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
/** Stored private data is still input: never hand malformed recovery records to the renderer. */
function validSavedDraft(value: unknown, screenId?: string): value is UiDraft {
  if (
    !record(value) ||
    typeof value.runId !== "string" ||
    !/^[-a-zA-Z0-9_.:]{1,128}$/.test(value.runId) ||
    typeof value.baseRevision !== "string" ||
    value.baseRevision.length > 1024 ||
    typeof value.baseScreen !== "string" ||
    value.baseScreen.length > UI_LIMITS.bytes ||
    !["streaming", "ready", "canceled", "error"].includes(
      String(value.status),
    ) ||
    !["fixture", "model", "file"].includes(String(value.source)) ||
    !["patch-stream", "final-only"].includes(String(value.capability)) ||
    !Array.isArray(value.errors) ||
    value.errors.length > 100 ||
    value.errors.some((e) => typeof e !== "string" || e.length > 20000) ||
    !Array.isArray(value.events) ||
    value.events.length > 20000 ||
    value.events.some(
      (e) =>
        !record(e) ||
        !Number.isSafeInteger(e.seq) ||
        Number(e.seq) < 1 ||
        !finite(e.receivedAt) ||
        !finite(e.appliedAt) ||
        !Number.isSafeInteger(e.elements) ||
        Number(e.elements) < 0 ||
        Number(e.elements) > UI_LIMITS.elements ||
        !Number.isSafeInteger(e.patches) ||
        Number(e.patches) < 0,
    ) ||
    !record(value.screen) ||
    !record(value.screen.ui) ||
    (screenId && value.screen.screenId !== screenId)
  )
    return false;
  try {
    if (validateScreen(JSON.parse(value.baseScreen)).length) return false;
    const screen = value.screen;
    const ui = value.screen.ui;
    // Before the first root patch, the last safe draft may be an empty shell.
    const partial = {
      ...screen,
      ui: {
        ...ui,
        root: ui.root === "" ? undefined : ui.root,
      },
    };
    return !validateScreen(partial, { partial: true }).length;
  } catch {
    return false;
  }
}
export async function restoreUiDraft(key: string, screenId?: string) {
  if (uiLocalSnapshot(key).draft || cleared.has(key)) return;
  const version = versions.get(key) ?? 0;
  await writes.get(key)?.catch(() => {});
  if ((versions.get(key) ?? 0) !== version || cleared.has(key)) return;
  const saved = await getPersonalTransfer<unknown>(key);
  if (
    (versions.get(key) ?? 0) !== version ||
    cleared.has(key) ||
    uiLocalSnapshot(key).draft
  )
    return;
  if (saved === null) return;
  if (!validSavedDraft(saved, screenId))
    throw new Error(
      "보존 초안의 형식 또는 화면 ID가 유효하지 않습니다. 저장 원문은 삭제하지 않았습니다.",
    );
  if (!retiredRuns.get(key)?.has(saved.runId))
    updateUiLocal(key, {
      draft: {
        ...saved,
        status: saved.status === "streaming" ? "canceled" : saved.status,
      },
    });
}
function queueWrite(
  key: string,
  operation: () => Promise<void>,
  version: number,
) {
  const next = (writes.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(operation);
  writes.set(key, next);
  void next
    .then(() => {
      if (writes.get(key) === next) {
        writes.delete(key);
        updateUiLocal(key, { storageError: undefined });
      }
    })
    .catch(() => {
      if (versions.get(key) === version)
        updateUiLocal(key, {
          storageError:
            "개인 초안 저장소를 갱신하지 못했습니다. 재시도하거나 JSON을 내려받아 보존하세요.",
        });
    });
  return next;
}
export function saveUiDraft(key: string, draft: UiDraft) {
  if (retiredRuns.get(key)?.has(draft.runId)) return Promise.resolve();
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  cleared.delete(key);
  const immutable = structuredClone(draft);
  updateUiLocal(key, { draft: immutable });
  return queueWrite(key, () => setPersonalTransfer(key, immutable), version);
}
/** Deletes after all earlier writes; stale scheduled publications cannot revive this run. */
export function clearUiDraft(key: string, expectedRunId?: string) {
  const current = uiLocalSnapshot(key).draft;
  if (expectedRunId && current && current.runId !== expectedRunId)
    return Promise.resolve();
  const retired = retiredRuns.get(key) ?? new Set<string>();
  const runId = expectedRunId ?? current?.runId;
  if (runId) retired.add(runId);
  retiredRuns.set(key, retired);
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  cleared.add(key);
  updateUiLocal(key, { draft: undefined, previewDraft: true });
  return queueWrite(key, () => deletePersonalTransfer(key), version);
}

/** A labeled test producer. These are incoming JSONL patches, never a finished UI split for display. */
export function fixedUiStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = [
    { op: "add", path: "/root", value: "layout" },
    {
      op: "add",
      path: "/elements/layout",
      value: {
        type: "Stack",
        props: { direction: "vertical", gap: 16, padding: 24 },
        children: ["title", "description", "name", "button"],
      },
    },
    {
      op: "add",
      path: "/elements/title",
      value: {
        type: "Heading",
        props: { text: "함께 만드는 다음 화면", level: 1 },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/description",
      value: {
        type: "Text",
        props: {
          text: "이 화면은 고정 JSONL 송신원의 패치를 받는 즉시 조립됩니다.",
          muted: true,
        },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/name",
      value: {
        type: "Input",
        props: {
          name: "name",
          label: "프로젝트 이름",
          placeholder: "새 프로젝트",
        },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/button",
      value: {
        type: "Button",
        props: { label: "프로젝트 만들기" },
        children: [],
      },
    },
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new ReadableStream({
    start(controller) {
      let index = 0;
      const send = () => {
        if (signal.aborted) {
          controller.close();
          return;
        }
        if (index === lines.length) {
          controller.close();
          return;
        }
        controller.enqueue(
          encoder.encode(JSON.stringify(lines[index++]) + "\n"),
        );
        timer = setTimeout(send, 420);
      };
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        },
        { once: true },
      );
      send();
    },
    cancel() {
      clearTimeout(timer);
    },
  });
}
