import { api, readScopedBinding, scopedLocalKey, writeLocal } from "./api";
import type { DocumentSession } from "./document";

/** Device::actor qualifies a personal project-file session before checking
 * PTY ownership. Keep this transient identifier out of document changes. */
export function terminalActor(
  auth: Pick<DocumentSession["auth"], "scope" | "user" | "projectSession">,
) {
  return auth.scope === "personal" && auth.projectSession
    ? auth.user.id + ":" + auth.projectSession
    : auth.user.id;
}

export type RuntimeBinding = {
  terminalId?: string;
  databaseId?: string;
  deviceId?: string;
  unconfirmedTerminal?: boolean;
};
type LaunchState = {
  busy: boolean;
  error: string;
  shells: string[];
  shell: string;
};
type RecordState = {
  state: LaunchState;
  listeners: Set<() => void>;
  pending?: Promise<void>;
  bindingVersion: number;
};
const records = new WeakMap<DocumentSession, Map<string, RecordState>>();
const bindings = new WeakMap<DocumentSession, Map<string, RuntimeBinding>>();
const workspaceTasks = new WeakMap<
  DocumentSession,
  Map<string, { generation: number; task: Promise<void> }>
>();
const activity = new WeakMap<
  DocumentSession,
  { active: boolean; version: number }
>();
function canvasActivity(session: DocumentSession) {
  let state = activity.get(session);
  if (!state) activity.set(session, (state = { active: true, version: 0 }));
  return state;
}
export function setTerminalCanvasActive(
  session: DocumentSession,
  active: boolean,
) {
  const state = canvasActivity(session);
  if (state.active !== active) {
    state.active = active;
    state.version++;
  }
}

function record(session: DocumentSession, id: string) {
  let map = records.get(session);
  if (!map) records.set(session, (map = new Map()));
  let value = map.get(id);
  if (!value)
    map.set(
      id,
      (value = {
        state: { busy: false, error: "", shells: [], shell: "" },
        listeners: new Set(),
        bindingVersion: 0,
      }),
    );
  return value;
}
export const terminalLaunchState = (session: DocumentSession, id: string) =>
  record(session, id).state;
export function subscribeTerminalLaunch(
  session: DocumentSession,
  id: string,
  changed: () => void,
) {
  const value = record(session, id);
  value.listeners.add(changed);
  return () => {
    value.listeners.delete(changed);
  };
}
function update(
  session: DocumentSession,
  id: string,
  patch: Partial<LaunchState>,
) {
  const value = record(session, id);
  value.state = { ...value.state, ...patch };
  for (const changed of value.listeners) changed();
}
export function readRuntimeBinding(
  session: DocumentSession,
  id: string,
): RuntimeBinding {
  return (
    bindings.get(session)?.get(id) ??
    readScopedBinding("runtime", session.auth, session.canvasId, id, {})
  );
}
export function writeRuntimeBinding(
  session: DocumentSession,
  id: string,
  value: RuntimeBinding,
) {
  let map = bindings.get(session);
  if (!map) bindings.set(session, (map = new Map()));
  map.set(id, value);
  record(session, id).bindingVersion++;
  writeLocal(
    scopedLocalKey("runtime", session.auth, session.canvasId, id),
    value,
  );
  window.dispatchEvent(new Event("workanything-runtime"));
}
export function confirmTerminalBinding(
  session: DocumentSession,
  id: string,
  terminalId: string,
) {
  const binding = readRuntimeBinding(session, id);
  if (binding.terminalId === terminalId && binding.unconfirmedTerminal) {
    const { unconfirmedTerminal: _, ...confirmed } = binding;
    writeRuntimeBinding(session, id, confirmed);
  }
}
function ensureObject(session: DocumentSession, id: string) {
  if (
    session.viewOnly ||
    session.doc.isDestroyed ||
    !session
      .snapshot()
      .objects.some((object) => object.id === id && object.kind === "terminal")
  )
    throw new Error("현재 편집 화면의 터미널에서 시작하세요.");
}
async function ensureWorkspace(
  session: DocumentSession,
  root: string,
  workspaceId: string,
  generation: number,
  isActive: () => boolean,
) {
  let map = workspaceTasks.get(session);
  if (!map) workspaceTasks.set(session, (map = new Map()));
  const existing = map.get(workspaceId);
  if (existing?.generation === generation) return existing.task;
  const task = (async () => {
    const value = await api<{ workspaces: { workspaceId: string }[] }>(
      `${root}/workspaces`,
      session.auth.token,
    );
    if (!isActive())
      throw new Error(
        "시작 중 대상이 바뀌었습니다. 원하는 터미널에서 다시 시작하세요.",
      );
    if (
      value.workspaces.some(
        (workspace) => workspace.workspaceId === workspaceId,
      )
    )
      return;
    if (workspaceId !== "main")
      throw new Error("선택한 작업 공간을 연결 설정에서 먼저 연결하세요.");
    await api(`${root}/workspaces`, session.auth.token, "POST", {
      workspaceId,
      path: ".",
    });
  })();
  map.set(workspaceId, { generation, task });
  try {
    await task;
  } finally {
    if (map.get(workspaceId)?.task === task) map.delete(workspaceId);
  }
}

/** Attach an active personal terminal or handle an explicit owned-terminal gesture.
 * Document command/text fields are never execution inputs.
 */
export function startCanvasTerminal(
  session: DocumentSession,
  id: string,
  preferredShell?: string,
): Promise<void> {
  const current = record(session, id);
  if (current.pending) return current.pending;
  const bindingVersion = current.bindingVersion;
  const scope = canvasActivity(session),
    scopeVersion = scope.version;
  const scopeActive = () => scope.active && scope.version === scopeVersion;
  const initialObject = session.objects.get(id);
  let invalidated = false;
  const observe = () => {
    if (session.objects.get(id) !== initialObject) invalidated = true;
  };
  const observing = Boolean(initialObject) && !session.doc.isDestroyed;
  if (observing) session.objects.observe(observe);
  const validIntent = () => {
    ensureObject(session, id);
    if (
      !scopeActive() ||
      invalidated ||
      current.bindingVersion !== bindingVersion
    )
      throw new Error(
        "시작 중 대상이 바뀌었습니다. 원하는 터미널에서 다시 시작하세요.",
      );
  };
  update(session, id, { busy: true, error: "" });
  const task = (async () => {
    validIntent();
    const binding = readRuntimeBinding(session, id);
    const object = session.snapshot().objects.find((item) => item.id === id);
    const workspaceId =
      typeof object?.data.workspaceRef === "string"
        ? object.data.workspaceRef
        : "main";
    if (binding.deviceId)
      throw new Error("다른 기기의 터미널은 해당 기기 소유자가 시작합니다.");
    const capability = await api<{
      enabled: boolean;
      deviceOwned?: boolean;
      localOwner?: boolean;
      shells: string[];
    }>("/runtime", session.auth.token);
    validIntent();
    if (!capability.deviceOwned || !capability.localOwner)
      throw new Error("내 기기의 터미널은 데스크톱 앱에서 시작하세요.");
    if (!capability.enabled)
      throw new Error("연결 설정에서 개인 실행과 작업 폴더를 확인하세요.");
    const shell = preferredShell || capability.shells[0];
    if (!shell || !capability.shells.includes(shell))
      throw new Error("실행 가능한 셸을 선택하세요.");
    update(session, id, { shells: capability.shells, shell });
    const root = `/canvases/${session.canvasId}/runtime`;
    if (binding.terminalId) {
      const value = await api<{ sessions: { id: string; status: string }[] }>(
        `${root}/terminals`,
        session.auth.token,
      );
      validIntent();
      if (
        value.sessions.some(
          (item) => item.id === binding.terminalId && item.status === "running",
        )
      ) {
        confirmTerminalBinding(session, id, binding.terminalId);
        return;
      }
    }
    if (binding.unconfirmedTerminal)
      throw new Error(
        "이전 시작 응답을 확인하지 못했습니다. 속성의 ‘터미널 세션·출력 고정’에서 기존 세션을 확인해 연결하세요.",
      );
    await ensureWorkspace(
      session,
      root,
      workspaceId,
      scopeVersion,
      scopeActive,
    );
    validIntent();
    const created = await api<{ session: { id: string } }>(
      `${root}/terminals`,
      session.auth.token,
      "POST",
      { workspaceId, shell, cols: 80, rows: 24 },
    ).catch((error) => {
      if (current.bindingVersion === bindingVersion)
        writeRuntimeBinding(session, id, {
          ...binding,
          unconfirmedTerminal: true,
        });
      throw new Error(
        `${error instanceof Error ? error.message : "터미널 시작 실패"} · 생성 응답을 확인하지 못했습니다. 속성에서 기존 세션을 확인하세요.`,
      );
    });
    try {
      validIntent();
    } catch (error) {
      if (scopeActive())
        await api(
          `${root}/terminals/${created.session.id}`,
          session.auth.token,
          "DELETE",
        ).catch(() => {});
      else if (current.bindingVersion === bindingVersion)
        writeRuntimeBinding(session, id, {
          ...binding,
          terminalId: created.session.id,
          unconfirmedTerminal: true,
        });
      throw error;
    }
    writeRuntimeBinding(session, id, {
      ...binding,
      terminalId: created.session.id,
    });
  })();
  current.pending = task
    .catch((error) => {
      update(session, id, {
        error:
          error instanceof Error
            ? error.message
            : "터미널을 시작하지 못했습니다.",
      });
      throw error;
    })
    .finally(() => {
      if (observing) session.objects.unobserve(observe);
      current.pending = undefined;
      update(session, id, { busy: false });
    });
  return current.pending;
}
