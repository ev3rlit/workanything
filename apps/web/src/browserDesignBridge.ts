import * as Y from "yjs";
import { useSyncExternalStore } from "react";
import {
  COMMAND_ORIGIN,
  decode,
  encode,
  objectFromMap,
  type DocumentSession,
} from "./document";
import { validateImport } from "./importExport";
import { designWindowId } from "./uiDesignSession";

type Link = { id: string; owner: string; windowId: string; seq: number };
type Status = {
  connected: boolean;
  paired: boolean;
  busy: boolean;
  message: string;
};
const storageKey = "workanything.browser-design-link.v1";
let link: Link | null = null;
try {
  link = JSON.parse(
    sessionStorage.getItem(storageKey) ?? "null",
  ) as Link | null;
} catch {
  /* Connection is optional. */
}
let current: DocumentSession | null = null,
  title = "",
  dirty = true,
  selection: Record<string, unknown> | null = null;
let controller: AbortController | null = null,
  running = false,
  processing = false,
  generation = 0;
let ack: { key: string; error?: string } | undefined;
const receipts = new Map<string, { key: string; error?: string }>();
const listeners = new Set<() => void>();
let status: Status = {
  connected: Boolean(link),
  paired: false,
  busy: false,
  message: link ? "브라우저 CLI 연결 확인 중…" : "",
};
function notify(patch: Partial<Status>) {
  status = { ...status, ...patch };
  listeners.forEach((listener) => listener());
}
function remember() {
  try {
    if (link) sessionStorage.setItem(storageKey, JSON.stringify(link));
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* In-memory link remains usable. */
  }
}
export function useBrowserDesignLink() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
}
async function request(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  method = "POST",
) {
  const response = await fetch(`/api/ui-design/browser${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(link ? { Authorization: `Bearer ${link.owner}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    credentials: "omit",
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(
      Error(value.message ?? "CLI 연결 요청에 실패했습니다."),
      { status: response.status, code: value.code },
    );
  return value;
}
const secret = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
const vector = (doc: Y.Doc) =>
  JSON.stringify(
    [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort(
      (a, b) => a[0] - b[0],
    ),
  );
function wake() {
  if (!processing) controller?.abort();
  void pump();
}
export function bindBrowserDesignSession(
  session: DocumentSession,
  name: string,
) {
  current = session;
  title = name;
  selection = null;
  dirty = true;
  generation++;
  wake();
  const update = () => {
    dirty = true;
    wake();
  };
  session.doc.on("update", update);
  return () => {
    session.doc.off("update", update);
    if (current === session) {
      current = null;
      selection = null;
      generation++;
      controller?.abort();
    }
  };
}
export function updateBrowserDesignTitle(
  session: DocumentSession,
  name: string,
) {
  if (current === session && title !== name) {
    title = name;
    dirty = true;
    wake();
  }
}
export async function applyBrowserDesignUpdate(
  session: DocumentSession,
  pending: { key: string; canvasId: string; before: string; delta: string },
) {
  const previous = receipts.get(pending.key);
  if (previous) {
    ack = previous;
    return previous;
  }
  let result: { key: string; error?: string } = { key: pending.key };
  const baseline = new Y.Doc(),
    candidate = new Y.Doc();
  try {
    baseline.getMap("objects");
    Y.applyUpdate(baseline, decode(pending.before));
    if (
      current !== session ||
      session.canvasId !== pending.canvasId ||
      !session.editable ||
      vector(baseline) !== vector(session.doc)
    )
      throw Error(
        "브라우저 문서 또는 원문이 변경됐습니다. 현재 선택을 다시 읽고 차이를 확인하세요.",
      );
    candidate.getMap("objects");
    Y.applyUpdate(candidate, Y.encodeStateAsUpdate(session.doc));
    Y.applyUpdate(candidate, decode(pending.delta));
    validateImport(
      [...candidate.getMap<Y.Map<unknown>>("objects").values()].map(
        objectFromMap,
      ),
    );
    session.undoManager.stopCapturing();
    session.doc.transact(
      () => Y.applyUpdate(session.doc, decode(pending.delta)),
      COMMAND_ORIGIN,
    );
    session.undoManager.stopCapturing();
    await session.flushLocal();
    if (session.snapshot().localError)
      throw Error(
        "변경은 이 브라우저에 있지만 저장 확인에 실패했습니다. 저장 상태를 확인하세요.",
      );
    dirty = true;
  } catch (error) {
    result = {
      key: pending.key,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    baseline.destroy();
    candidate.destroy();
  }
  receipts.set(pending.key, result);
  if (receipts.size > 50) receipts.delete(receipts.keys().next().value!);
  ack = result;
  return result;
}
async function pump() {
  if (running || !link || !current) return;
  if (link.windowId !== designWindowId) {
    link = null;
    remember();
    notify({
      connected: false,
      paired: false,
      message: "복제한 창은 새 CLI 연결 파일을 발급해 주세요.",
    });
    return;
  }
  running = true;
  try {
    while (link && current) {
      const session = current,
        epoch = generation;
      const activeLink: Link = link;
      const state = dirty
        ? encode(Y.encodeStateAsUpdate(session.doc))
        : undefined;
      dirty = false;
      controller = new AbortController();
      activeLink.seq++;
      remember();
      const receipt = ack;
      try {
        const result = await request(
          `/${activeLink.id}/poll`,
          {
            seq: activeLink.seq,
            canvasId: session.canvasId,
            title,
            state,
            selection,
            ack: receipt,
          },
          controller.signal,
        );
        if (link !== activeLink || generation !== epoch) continue;
        if (ack === receipt) ack = undefined;
        notify({
          connected: true,
          paired: Boolean(result.connection?.paired) || status.paired,
          message:
            result.connection?.paired || status.paired
              ? "외부 CLI가 이 창의 개인 시안에 연결됨"
              : "연결 파일을 CLI에서 여세요. 2분 안에 연결할 수 있습니다.",
        });
        if (result.pending) {
          processing = true;
          try {
            await applyBrowserDesignUpdate(session, result.pending);
          } finally {
            processing = false;
          }
        }
      } catch (error) {
        if (link !== activeLink || generation !== epoch) continue;
        dirty ||= Boolean(state);
        if ((error as Error).name === "AbortError") continue;
        notify({
          message: error instanceof Error ? error.message : String(error),
        });
        if ([401, 404].includes((error as { status?: number }).status ?? 0)) {
          link = null;
          remember();
          notify({
            connected: false,
            paired: false,
            message:
              "CLI 연결이 끝났습니다. 개인 문서는 보존됩니다. 새 연결 파일을 발급할 수 있습니다.",
          });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    running = false;
    controller = null;
    if (link && current) void pump();
  }
}
export async function createBrowserDesignLink() {
  if (!current || !current.editable)
    throw Error("편집 가능한 개인 캔버스를 먼저 여세요.");
  if (link) await disconnectBrowserDesignLink();
  notify({ busy: true, message: "개인 시안 CLI 연결 파일 준비 중…" });
  try {
    await current.flushLocal();
    if (!current || !current.editable)
      throw Error(
        "활성 개인 캔버스가 바뀌었습니다. 연결할 문서를 다시 여세요.",
      );
    const owner = secret(),
      pairSecret = secret(),
      session = current;
    const value = await request("/connect", {
      ownerSecret: owner,
      pairSecret,
      windowId: designWindowId,
      canvasId: session.canvasId,
      title,
      state: encode(Y.encodeStateAsUpdate(session.doc)),
    });
    link = { id: value.id, owner, windowId: designWindowId, seq: 0 };
    dirty = true;
    ack = undefined;
    receipts.clear();
    remember();
    notify({
      connected: true,
      paired: false,
      message:
        "연결 파일을 CLI에서 여세요. 이 창의 활성 개인 캔버스만 연결됩니다.",
    });
    void pump();
    return {
      format: "workanything.browser-design-link.v1",
      server: location.origin,
      id: link.id,
      pairSecret,
      canvasId: session.canvasId,
      title,
    };
  } finally {
    notify({ busy: false });
  }
}
export async function disconnectBrowserDesignLink() {
  const previous = link;
  if (!previous) return;
  controller?.abort();
  try {
    await request(`/${previous.id}`, undefined, undefined, "DELETE");
  } finally {
    if (link === previous) link = null;
    remember();
    notify({
      connected: false,
      paired: false,
      message: "CLI 연결을 종료했습니다. 개인 문서는 그대로 보관됩니다.",
    });
  }
}
export async function publishBrowserDesignSelection(
  session: DocumentSession,
  value: Record<string, unknown>,
) {
  if (!link || current !== session)
    throw Error(
      "이 브라우저 개인 시안은 ‘CLI 연결 파일’로 외부 도구에 연결할 수 있습니다.",
    );
  selection = value.objectId
    ? { windowId: designWindowId, canvasId: session.canvasId, ...value }
    : null;
  wake();
}
