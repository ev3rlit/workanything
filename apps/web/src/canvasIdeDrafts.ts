import { authScope } from "./api";
import type { DocumentSession } from "./document";
import { getPersonalTransfer, setPersonalTransfer } from "./personalStore";

export type IdeCellDraft = { source: string; value: string; updatedAt: string };
type Saved = { version: 1; drafts: Record<string, IdeCellDraft> };
export type IdeDraftState = {
  loaded: boolean;
  drafts: Record<string, IdeCellDraft>;
  error: string;
  pending: boolean;
  blocked: boolean;
};
const empty: IdeDraftState = {
  loaded: false,
  drafts: {},
  error: "",
  pending: false,
  blocked: false,
};
const states = new Map<string, IdeDraftState>(),
  listeners = new Map<string, Set<() => void>>(),
  writes = new Map<string, Promise<void>>(),
  versions = new Map<string, number>();
const MAX_BYTES = 8 * 1024 * 1024;
export const ideDraftKey = (
  session: DocumentSession,
  viewId: string,
  fileId: string,
) =>
  `ide-file-drafts.v1.${authScope(session.auth)}.${session.canvasId}.${viewId}.${fileId}`;
export const ideDraftSnapshot = (key: string) => states.get(key) ?? empty;
export function subscribeIdeDrafts(key: string, callback: () => void) {
  const group = listeners.get(key) ?? new Set();
  group.add(callback);
  listeners.set(key, group);
  return () => {
    group.delete(callback);
    if (!group.size) listeners.delete(key);
  };
}
function update(key: string, patch: Partial<IdeDraftState>) {
  states.set(key, { ...ideDraftSnapshot(key), ...patch });
  for (const listener of listeners.get(key) ?? []) listener();
}
function validSaved(value: unknown): value is Saved {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const saved = value as Saved;
  return (
    saved.version === 1 &&
    saved.drafts &&
    typeof saved.drafts === "object" &&
    !Array.isArray(saved.drafts) &&
    Object.keys(saved).every((key) => ["version", "drafts"].includes(key)) &&
    Object.entries(saved.drafts).every(
      ([key, draft]) =>
        /^\d+:\d+$/.test(key) &&
        draft &&
        typeof draft === "object" &&
        typeof draft.source === "string" &&
        new TextEncoder().encode(draft.source).length <= 1_000_000 &&
        typeof draft.value === "string" &&
        draft.value.length <= 65536 &&
        typeof draft.updatedAt === "string",
    ) &&
    new TextEncoder().encode(JSON.stringify(saved)).length <= MAX_BYTES
  );
}
export async function restoreIdeDrafts(key: string, retry = false) {
  if (ideDraftSnapshot(key).loaded && !retry) return;
  const version = versions.get(key) ?? 0;
  await writes.get(key)?.catch(() => {});
  if ((versions.get(key) ?? 0) !== version) return;
  try {
    const saved = await getPersonalTransfer<unknown>(key);
    if ((versions.get(key) ?? 0) !== version) return;
    if (saved !== null && !validSaved(saved)) {
      update(key, {
        loaded: true,
        blocked: true,
        error:
          "보존된 셀 초안 형식을 읽을 수 없습니다. 저장 원본을 덮어쓰지 않았습니다. 파일 원문 보기에서 계속 편집할 수 있습니다.",
      });
      return;
    }
    update(key, {
      loaded: true,
      drafts: saved?.drafts ?? {},
      error: "",
      blocked: false,
    });
  } catch {
    if ((versions.get(key) ?? 0) === version)
      update(key, {
        loaded: true,
        blocked: true,
        error:
          "셀 초안 저장소를 읽지 못했습니다. 다시 시도하거나 파일 원문 보기에서 편집하세요. 기존 복구본은 보존했습니다.",
      });
  }
}
function persist(key: string) {
  const state = ideDraftSnapshot(key),
    version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  const saved: Saved = { version: 1, drafts: structuredClone(state.drafts) };
  if (new TextEncoder().encode(JSON.stringify(saved)).length > MAX_BYTES) {
    update(key, {
      error:
        "이 보기의 셀 복구 초안이 8MiB를 넘었습니다. 보존 초안을 복사하고 적용하거나 원문 보기에서 편집하세요.",
      pending: false,
    });
    return;
  }
  update(key, { pending: true });
  const write = (writes.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(() => setPersonalTransfer(key, saved));
  writes.set(key, write);
  void write
    .then(
      () => {
        if (versions.get(key) === version)
          update(key, { pending: false, error: "" });
      },
      () => {
        if (versions.get(key) === version)
          update(key, {
            pending: false,
            error:
              "셀 복구 초안을 저장하지 못했습니다. 이 보기를 닫기 전에 초안을 복사해 보존하세요. 다시 저장을 눌러 재시도할 수 있습니다.",
          });
      },
    )
    .finally(() => {
      if (writes.get(key) === write) writes.delete(key);
    });
}
export function saveIdeCellDraft(
  key: string,
  cell: string,
  source: string,
  value: string,
) {
  if (
    !/^\d+:\d+$/.test(cell) ||
    source.length > 1_000_000 ||
    value.length > 65536
  )
    throw new Error("셀 초안 크기나 위치가 유효하지 않습니다.");
  const state = ideDraftSnapshot(key);
  if (!state.loaded || state.blocked)
    throw new Error(
      "셀 복구 초안 저장소가 준비되지 않았습니다. 다시 불러오세요.",
    );
  update(key, {
    drafts: {
      ...state.drafts,
      [cell]: { source, value, updatedAt: new Date().toISOString() },
    },
  });
  persist(key);
}
export function clearIdeCellDraft(key: string, cell: string) {
  const state = ideDraftSnapshot(key),
    drafts = { ...state.drafts };
  if (!Object.hasOwn(drafts, cell)) return;
  delete drafts[cell];
  update(key, { drafts });
  persist(key);
}
export const retryIdeDraftSave = (key: string) => persist(key);
export async function waitIdeDraftWrites(key: string) {
  await writes.get(key)?.catch(() => {});
}
