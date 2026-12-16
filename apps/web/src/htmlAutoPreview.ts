import type { CanvasObject, DocumentSession } from "./document";
import { saveHtmlPreviewImage, updateHtmlRun } from "./htmlPreview";

export type AutomaticHtmlPreview = {
  owner: string;
  source: string;
  hash: string;
  nonce: string;
  request: string;
  width: number;
  height: number;
};
type Entry = {
  session: DocumentSession;
  id: string;
  job: AutomaticHtmlPreview;
};
type Slot = {
  job: AutomaticHtmlPreview | null;
  attemptedHash: string;
  listeners: Set<() => void>;
};
const sessions = new WeakMap<DocumentSession, Map<string, Slot>>();
const queue: Entry[] = [];
let active: Entry | null = null;
function slot(session: DocumentSession, id: string) {
  let store = sessions.get(session);
  if (!store) {
    store = new Map();
    sessions.set(session, store);
  }
  let value = store.get(id);
  if (!value) {
    value = { job: null, attemptedHash: "", listeners: new Set() };
    store.set(id, value);
  }
  return value;
}
function notify(value: Slot) {
  value.listeners.forEach((listener) => listener());
}
function current(entry: Entry) {
  const object = entry.session
    .snapshot()
    .objects.find((item) => item.id === entry.id);
  return (
    entry.session.editable &&
    !entry.session.viewOnly &&
    object?.kind === "html" &&
    object.data.htmlExperience !== "session" &&
    object.data.htmlExperience !== "intelligence" &&
    object.text === entry.job.source
  );
}
function pump() {
  if (active) return;
  while (queue.length) {
    const entry = queue.shift()!;
    if (!current(entry)) continue;
    active = entry;
    const value = slot(entry.session, entry.id);
    value.job = entry.job;
    notify(value);
    return;
  }
}
export function automaticHtmlPreview(session: DocumentSession, id: string) {
  return slot(session, id).job;
}
export function subscribeAutomaticHtmlPreview(
  session: DocumentSession,
  id: string,
  listener: () => void,
) {
  const value = slot(session, id);
  value.listeners.add(listener);
  return () => {
    value.listeners.delete(listener);
  };
}
/** One hidden render at a time; queued source changes replace older work. */
export function queueAutomaticHtmlPreview(
  session: DocumentSession,
  object: CanvasObject,
  hash: string,
  owner: string,
) {
  const value = slot(session, object.id);
  if (
    value.attemptedHash === hash ||
    value.job?.hash === hash ||
    queue.some(
      (entry) =>
        entry.session === session &&
        entry.id === object.id &&
        entry.job.hash === hash,
    )
  )
    return;
  if (
    !object.text.trim() ||
    new TextEncoder().encode(object.text).length > 1_000_000
  ) {
    value.attemptedHash = hash;
    updateHtmlRun(session, object.id, {
      previewError:
        "HTML 프리뷰는 UTF-8 1,000,000바이트 이내의 HTML에서 만듭니다.",
    });
    return;
  }
  const width = Math.max(
    64,
    Number.isFinite(object.width) ? object.width : 800,
  );
  const height = Math.max(
    64,
    Number.isFinite(object.height) ? object.height : 600,
  );
  const scale = Math.min(
    1,
    1600 / Math.max(width, height),
    Math.sqrt(1_500_000 / (width * height)),
  );
  const job = {
    owner,
    source: object.text,
    hash,
    nonce: crypto.randomUUID(),
    request: crypto.randomUUID(),
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
  queue.push({ session, id: object.id, job });
  updateHtmlRun(session, object.id, { previewError: "" });
  pump();
}
/** Cancellation is retryable on activation; actual failures remember their hash. */
export function cancelAutomaticHtmlPreview(
  session: DocumentSession,
  id: string,
  owner: string,
) {
  for (let index = queue.length - 1; index >= 0; index--)
    if (
      queue[index].session === session &&
      queue[index].id === id &&
      queue[index].job.owner === owner
    )
      queue.splice(index, 1);
  if (
    active?.session === session &&
    active.id === id &&
    active.job.owner === owner
  ) {
    active = null;
    const value = slot(session, id);
    value.job = null;
    notify(value);
    queueMicrotask(pump);
  }
}
export function finishAutomaticHtmlPreview(
  session: DocumentSession,
  id: string,
  job: AutomaticHtmlPreview,
  error = "",
) {
  const value = slot(session, id);
  if (value.job !== job) return;
  value.attemptedHash = job.hash;
  updateHtmlRun(session, id, { previewError: error });
  cancelAutomaticHtmlPreview(session, id, job.owner);
}
export async function saveAutomaticHtmlPreview(
  session: DocumentSession,
  id: string,
  job: AutomaticHtmlPreview,
  png: string,
) {
  const assertCurrent = () => {
    if (slot(session, id).job !== job || !active || !current(active))
      throw Error(
        "코드나 문서 상태가 바뀌어 이전 프리뷰를 저장하지 않았습니다.",
      );
  };
  await saveHtmlPreviewImage(session, id, job.source, png, assertCurrent, true);
}
