import { createPortal } from "react-dom";
import {
  Monitor,
  MousePointer2,
  RefreshCw,
  Unplug,
  Link2,
  ArrowUp,
  CornerDownLeft,
} from "lucide-react";
import { StreamControls } from "./ade/live/visibility";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api, fetchApi, uploadSessionAsset, type Member } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { patchData } from "./dataObjects";
import { Media } from "./content";
import { clearLiveFrame, drawLiveFrame } from "./liveFrame";
import "./native-window.css";

type NativeSession = {
  id: string;
  objectId: string;
  label: string;
  owner: string;
  ownerName: string;
  controller: string;
  shared: boolean;
  canControl: boolean;
  canManage: boolean;
  width: number;
  height: number;
  revision: number;
  status: "live" | "ended";
  notice: string;
};
type Capture = {
  image: string;
  mime: string;
  width: number;
  height: number;
  revision: number;
  capturedAt: string;
};
type RecordState = {
  enabled: boolean;
  loading: boolean;
  error: string;
  sessions: NativeSession[];
  localOwner?: boolean;
};
function snapshotTime(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number")
    return "캡처 시각 없음";
  const number = /^\d+(?:\.\d+)?$/.test(String(value)) ? Number(value) : NaN;
  const date = new Date(
    Number.isFinite(number)
      ? number * (number < 1e12 ? 1000 : 1)
      : String(value),
  );
  return Number.isFinite(date.getTime())
    ? date.toLocaleString("ko-KR")
    : "캡처 시각 확인 불가";
}
const records = new WeakMap<
  DocumentSession,
  Map<string, ReturnType<typeof createRecord>>
>();
function createRecord(session: DocumentSession, objectId: string) {
  const listeners = new Set<() => void>(),
    root = `/canvases/${session.canvasId}/runtime/native-windows`;
  let state: RecordState = {
      enabled: false,
      loading: true,
      error: "",
      sessions: [],
    },
    timer: ReturnType<typeof setInterval> | undefined,
    request: Promise<void> | undefined;
  const patch = (next: Partial<RecordState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const refresh = () => {
    if (request) return request;
    request = (async () => {
      try {
        const cap = await api<{
          enabled: boolean;
          deviceOwned?: boolean;
          localOwner?: boolean;
        }>("/runtime/native-window", session.auth.token);
        if (!cap.enabled) {
          patch({
            enabled: false,
            localOwner: false,
            loading: false,
            sessions: [],
            error: cap.deviceOwned
              ? "이 기기는 외부 창 연결을 지원하지 않습니다. Linux X11 기기에서 정확한 창을 등록해 연결하거나 저장한 PNG를 확인하세요."
              : "운영자가 별도 Linux X11 창 호스트를 연결하면 사용할 수 있습니다.",
          });
          return;
        }
        const value = await api<{ sessions: NativeSession[] }>(
          root,
          session.auth.token,
        );
        patch({
          enabled: true,
          localOwner: cap.deviceOwned === true && cap.localOwner === true,
          loading: false,
          sessions: value.sessions.filter((item) => item.objectId === objectId),
          error: "",
        });
      } catch (error) {
        patch({
          enabled: false,
          localOwner: false,
          loading: false,
          sessions: [],
          error: error instanceof Error ? error.message : "창 호스트 연결 실패",
        });
      } finally {
        request = undefined;
      }
    })();
    return request;
  };
  return {
    root,
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!timer) {
        void refresh();
        timer = setInterval(() => void refresh(), 1500);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size && timer) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
    refresh,
    async act(id: string, operation: Record<string, unknown>) {
      try {
        return await api<{ state: NativeSession; capture?: Capture }>(
          `${root}/${id}/actions`,
          session.auth.token,
          "POST",
          operation,
        );
      } finally {
        await refresh();
      }
    },
  };
}
function useNative(object: CanvasObject, session: DocumentSession) {
  const record = useMemo(() => {
    let map = records.get(session);
    if (!map) {
      map = new Map();
      records.set(session, map);
    }
    let found = map.get(object.id);
    if (!found) {
      found = createRecord(session, object.id);
      map.set(object.id, found);
    }
    return found;
  }, [object.id, session]);
  const state = useSyncExternalStore(record.subscribe, record.snapshot);
  return { record, state, active: state.sessions[0] ?? null };
}
type Props = {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
};
export function NativeWindowContent({
  object,
  session,
  readOnly = false,
}: Props) {
  const stream = useContext(StreamControls);
  const { record, state, active } = useNative(object, session),
    frameCanvas = useRef<HTMLCanvasElement>(null),
    [interact, setInteract] = useState(false),
    [frame, setFrame] = useState<{
      width: number;
      height: number;
    } | null>(null),
    [error, setError] = useState("");
  const snapshot = (
    object.data.nativeWindow as
      { snapshot?: { assetUrl?: string; capturedAt?: string } } | undefined
  )?.snapshot;
  useEffect(() => {
    setFrame(null);
    setError("");
    const canvas = frameCanvas.current;
    if (!canvas) return;
    clearLiveFrame(canvas);
    if (!active || active.status !== "live") return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    const abort = new AbortController();
    const poll = async () => {
      try {
        const response = await fetchApi(
          `${record.root}/${active.id}/frame`,
          session.auth.token,
          {
            signal: abort.signal,
          },
        );
        if (!response.ok) {
          const value = await response.json();
          throw Error(value.message ?? "창 프레임 접근 실패");
        }
        const blob = await response.blob();
        if (!alive) return;
        const painted = await drawLiveFrame(canvas, blob, () => alive);
        if (!painted || !alive) return;
        setFrame(painted);
        setError("");
      } catch (error) {
        if (alive) {
          clearLiveFrame(canvas);
          setFrame(null);
          setError(error instanceof Error ? error.message : "창 캡처 실패");
        }
      }
      if (alive) timer = setTimeout(() => void poll(), 500);
    };
    void poll();
    return () => {
      alive = false;
      abort.abort();
      clearTimeout(timer);
      clearLiveFrame(canvas);
    };
  }, [active?.id, active?.status, record, session]);
  const control =
    active?.status === "live" &&
    !!active.canControl &&
    !readOnly &&
    session.editable &&
    !!frame;
  useEffect(() => setInteract(false), [active?.id, control, stream?.editing]);
  const quick =
    stream?.slot && stream.editing
      ? createPortal(
          <WindowControls
            {...{
              session,
              object,
              readOnly,
              record,
              state,
              active,
              control,
              interact,
              setInteract,
            }}
          />,
          stream.slot,
        )
      : null;
  return (
    <div className="native-window-content">
      {quick}
      {!stream ? (
        <div
          className="native-window-bar"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span>
            {active?.label ?? "외부 OS 창"} ·{" "}
            {active ? (active.shared ? "팀 공유" : "개인") : "연결 안 됨"}
          </span>
          {active?.status === "live" ? (
            <button
              disabled={!control}
              aria-pressed={interact}
              onClick={() => setInteract(!interact)}
            >
              입력 모드
            </button>
          ) : (
            <span>{snapshot?.assetUrl ? "정적 캡처" : "연결 안 됨"}</span>
          )}
        </div>
      ) : null}
      <div
        className={`native-window-stage ${interact && control ? "interact" : ""}`}
        onPointerDown={(event) => {
          if (!interact || !control || !active || !frame) return;
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect(),
            ratio = Math.min(
              bounds.width / frame.width,
              bounds.height / frame.height,
            ),
            x =
              (event.clientX -
                bounds.left -
                (bounds.width - frame.width * ratio) / 2) /
              ratio,
            y =
              (event.clientY -
                bounds.top -
                (bounds.height - frame.height * ratio) / 2) /
              ratio;
          if (x >= 0 && y >= 0 && x < frame.width && y < frame.height)
            void record
              .act(active.id, { type: "click", x, y })
              .catch((error) => setError(error.message));
        }}
        onWheel={(event) => {
          if (interact && control && active) {
            event.stopPropagation();
            void record
              .act(active.id, {
                type: "scroll",
                deltaY: Math.max(-1000, Math.min(1000, event.deltaY)),
              })
              .catch((error) => setError(error.message));
          }
        }}
      >
        <canvas
          ref={frameCanvas}
          hidden={!frame}
          role="img"
          aria-label="등록한 외부 OS 창의 실시간 화면"
        />
        {!frame &&
          (snapshot?.assetUrl ? (
            <Media
              object={{
                ...object,
                kind: "image",
                data: { url: snapshot.assetUrl },
              }}
              session={session}
            />
          ) : stream ? (
            <div className="wa-stream-idle">
              <Monitor size={24} />
              <span>
                {stream.editing
                  ? active?.notice ||
                    state.error ||
                    (active?.status === "ended"
                      ? "등록한 창이 닫혔습니다."
                      : "")
                  : object.title}
              </span>
            </div>
          ) : (
            <p>
              {state.loading
                ? "창 연결 확인 중…"
                : active?.notice ||
                  state.error ||
                  "개인정보 보호를 위해 운영자가 명시적으로 등록한 창만 연결할 수 있습니다."}
            </p>
          ))}
      </div>
      {error && (
        <p className="native-window-error" role="alert">
          {error}
        </p>
      )}
      {!stream ? (
        <div className="native-window-state">
          {active?.status === "live"
            ? `Linux X11 · ${frame?.width ?? active.width}×${frame?.height ?? active.height} · 입력 담당 ${active.controller === session.auth.user.id ? "나" : "다른 참여자"}`
            : snapshot?.assetUrl
              ? `저장된 정적 PNG · ${snapshotTime(snapshot.capturedAt)}`
              : "저장한 스냅샷은 창이나 호스트가 종료되어도 유지됩니다."}
        </div>
      ) : null}
    </div>
  );
}
type Registration = { id: string; label: string };
/** A deliberate text transfer must never implicitly submit a command in the app. */
function WindowText({
  record,
  id,
  busy,
}: {
  record: ReturnType<typeof createRecord>;
  id: string;
  busy: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [sending, send] = useState(false);
  const [error, report] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const key = draft.length === 0;
  const label = key ? "선택한 창에 Enter 키 보내기" : "선택한 창에 문자 보내기";
  async function submit() {
    if (sending || busy) return;
    send(true);
    report("");
    try {
      await record.act(
        id,
        key ? { type: "key", key: "Return" } : { type: "text", text: draft },
      );
      if (!key) setDraft("");
    } catch (error) {
      report(
        error instanceof Error ? error.message : "문자를 보내지 못했습니다.",
      );
    } finally {
      send(false);
      input.current?.focus({ preventScroll: true });
    }
  }
  return (
    <>
      <input
        autoFocus
        ref={input}
        type="text"
        value={draft}
        autoComplete="off"
        spellCheck={false}
        aria-label="선택한 창에 보낼 문자"
        aria-description="Enter로 문자만 보냅니다. 원격 창에 Enter 키를 보낼 때는 빈 입력 옆의 버튼을 누르세요."
        readOnly={sending || busy}
        maxLength={4096}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.repeat)
            return;
          e.preventDefault();
          e.stopPropagation();
          if (!key) void submit();
        }}
      />
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={sending || busy}
        onClick={(e) => {
          if (e.detail < 2) void submit();
        }}
      >
        {key ? <CornerDownLeft size={16} /> : <ArrowUp size={16} />}
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
function WindowControls({
  session,
  object,
  readOnly,
  record,
  state,
  active,
  control,
  interact,
  setInteract,
}: Props &
  ReturnType<typeof useNative> & {
    control: boolean;
    interact: boolean;
    setInteract: (v: boolean) => void;
  }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [list, setList] = useState<Registration[]>([]),
    [chosen, select] = useState("");
  const canConnect =
    state.enabled &&
    state.localOwner &&
    session.editable &&
    !readOnly &&
    !object.data.locked;
  const [reload, refresh] = useState(0);
  useEffect(() => {
    if (active || !canConnect) return;
    let current = true;
    setError("");
    void api<{ registrations: Registration[] }>(
      record.root + "/registrations",
      session.auth.token,
    )
      .then(({ registrations }) => {
        if (current) {
          setList(registrations);
          select((id) => (registrations.some((r) => r.id === id) ? id : ""));
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [active, canConnect, record, session, reload]);
  const run = async () => {
    if (busy || !canConnect) return;
    setBusy(true);
    setError("");
    try {
      if (active?.canManage)
        await api(record.root + "/" + active.id, session.auth.token, "DELETE");
      else if (!active && chosen)
        await api(record.root, session.auth.token, "POST", {
          objectId: object.id,
          registrationId: chosen,
        });
      select("");
      setList([]);
      await record.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "기기 상태를 확인하세요.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {active ? (
        <>
          <span title={active.label}>
            {active.label}
            {active.shared ? " · 팀 공유" : ""}
          </span>
          {interact && control ? (
            <WindowText
              key={active.id}
              record={record}
              id={active.id}
              busy={busy}
            />
          ) : null}
          <button
            title="창 입력"
            aria-label="창 입력"
            aria-pressed={interact}
            disabled={!control}
            onClick={() => setInteract(!interact)}
          >
            <MousePointer2 size={16} />
          </button>
          {active.canManage && !readOnly ? (
            <button
              title="창 연결 해제"
              aria-label="창 연결 해제"
              disabled={busy}
              onClick={() => void run()}
            >
              <Unplug size={16} />
            </button>
          ) : null}
        </>
      ) : canConnect ? (
        <>
          <select
            aria-label="등록한 창 선택"
            value={chosen}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">
              {list.length ? "등록한 창 선택" : "등록한 창 없음"}
            </option>
            {list.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            title="창 목록 새로 고침"
            aria-label="창 목록 새로 고침"
            disabled={busy}
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCw size={16} />
          </button>
          <button
            title="개인 창 연결"
            aria-label="개인 창 연결"
            disabled={busy || !chosen}
            onClick={() => void run()}
          >
            <Link2 size={16} />
          </button>
        </>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
export function NativeWindowPanel({
  object,
  session,
  projectId,
  readOnly = false,
}: Props & { projectId: string }) {
  const { record, state, active } = useNative(object, session),
    [registrations, setRegistrations] = useState<
      { id: string; label: string }[]
    >([]),
    [registration, setRegistration] = useState(""),
    [members, setMembers] = useState<Member[]>([]),
    [target, setTarget] = useState(""),
    [text, setText] = useState(""),
    [sharePending, setSharePending] = useState<boolean | undefined>(undefined),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const editable = session.editable && !readOnly,
    operator =
      editable &&
      (state.localOwner === true ||
        (!session.personal &&
          session.auth.user.serverAdmin === true &&
          session.snapshot().role === "admin")),
    latest = useRef(0);
  useEffect(() => {
    let alive = true;
    if (operator && state.enabled)
      void api<{ registrations: { id: string; label: string }[] }>(
        `${record.root}/registrations`,
        session.auth.token,
      )
        .then((value) => {
          if (alive) {
            setRegistrations(value.registrations);
            setRegistration(value.registrations[0]?.id ?? "");
          }
        })
        .catch(() => {});
    if (!session.personal)
      void api<{ members: Member[] }>(
        `/projects/${projectId}/members`,
        session.auth.token,
      )
        .then((value) => {
          if (alive) setMembers(value.members);
        })
        .catch(() => {});
    return () => {
      alive = false;
      latest.current++;
    };
  }, [operator, projectId, record, session, state.enabled]);
  useEffect(() => setTarget(active?.controller ?? ""), [active?.controller]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "창 작업 실패");
    } finally {
      setBusy(false);
      await record.refresh();
    }
  };
  useEffect(() => {
    latest.current++;
  }, [active?.id, active?.controller, active?.shared, active?.canControl]);
  const snapshot = async () => {
    if (!active) return;
    const generation = latest.current,
      result = await record.act(active.id, { type: "snapshot" });
    if (!result.capture) throw Error("PNG 캡처 응답이 없습니다");
    const capture = result.capture,
      bytes = Uint8Array.from(atob(capture.image), (character) =>
        character.charCodeAt(0),
      );
    const asset = await uploadSessionAsset(
      new Blob([bytes], { type: "image/png" }),
      `${object.title}.png`,
      session,
      projectId,
    );
    const current = await api<{ session: NativeSession }>(
      `${record.root}/${active.id}/state`,
      session.auth.token,
    );
    if (
      generation !== latest.current ||
      !session.editable ||
      !current.session.canControl ||
      current.session.id !== active.id ||
      current.session.controller !== active.controller ||
      current.session.revision !== capture.revision
    )
      throw Error(
        "창 또는 입력 권한이 바뀌어 PNG를 문서에 고정하지 않았습니다",
      );
    patchData(session, object.id, {
      nativeWindow: {
        snapshot: {
          assetUrl: asset.url,
          capturedAt: capture.capturedAt,
          width: capture.width,
          height: capture.height,
          revision: capture.revision,
        },
      },
    });
  };
  return (
    <section className="native-window-panel inspector-section">
      <h3>외부 OS 창</h3>
      <p className="fine-print">
        연결한 내 기기의 Linux X11에서 직접 등록한 창만 연결합니다. 공유 전에는
        연결한 사용자만 화면을 보며, OS 입력은 문서 undo와 별개입니다.
      </p>
      {state.error && (
        <p>
          {state.error ||
            "창 호스트를 연결하지 않아도 문서 편집·공유는 계속 사용할 수 있습니다."}
        </p>
      )}
      {operator && state.enabled && !active && (
        <>
          <label className="field-label">
            {session.personal ? "내 기기에 등록한 창" : "운영자가 등록한 창"}
            <select
              aria-label="등록한 외부 창"
              value={registration}
              onChange={(event) => setRegistration(event.target.value)}
            >
              <option value="">창 선택</option>
              {registrations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !registration}
            onClick={() =>
              void run(async () => {
                const consumed = registration;
                await api(record.root, session.auth.token, "POST", {
                  objectId: object.id,
                  registrationId: consumed,
                });
                const remaining = registrations.filter(
                  (item) => item.id !== consumed,
                );
                setRegistrations(remaining);
                setRegistration(remaining[0]?.id ?? "");
              })
            }
          >
            개인 창 연결
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const value = await api<{
                  registrations: { id: string; label: string }[];
                }>(`${record.root}/registrations`, session.auth.token);
                setRegistrations(value.registrations);
                setRegistration(value.registrations[0]?.id ?? "");
              })
            }
          >
            등록 목록 새로 고침
          </button>
          {!registrations.length && (
            <p className="fine-print">
              연결하려는 정확한 창의 ID·PID·제목을 CLI에서 명시 등록한 뒤 목록을
              새로 고치세요. 등록은 한 번의 연결에만 사용합니다. 연결을 해제한
              창은 다시 등록해야 합니다.
            </p>
          )}
        </>
      )}
      {active && (
        <>
          <p>
            {active.label} · {active.shared ? "팀에 공유 중" : "개인 연결"} ·{" "}
            {active.status === "live" ? "실시간" : "종료됨"}
          </p>
          {active.canManage && editable && (
            <>
              {!session.personal && (
                <>
                  <label className="native-window-consent">
                    <input
                      type="checkbox"
                      aria-label="외부 창 팀 공유"
                      checked={sharePending ?? active.shared}
                      disabled={busy}
                      onChange={(event) => {
                        const shared = event.target.checked;
                        setSharePending(shared);
                        void run(() =>
                          record.act(active.id, { type: "share", shared }),
                        ).finally(() => setSharePending(undefined));
                      }}
                    />
                    이 창의 내용을 현재 캔버스 참여자에게 공개합니다.
                  </label>
                  <label className="field-label">
                    입력 담당자
                    <select
                      aria-label="외부 창 입력 담당자"
                      value={target}
                      disabled={busy || !active.shared}
                      onChange={(event) => setTarget(event.target.value)}
                    >
                      {members
                        .filter((member) => member.role !== "viewer")
                        .map((member) => (
                          <option
                            key={member.userId ?? member.id}
                            value={member.userId ?? member.id}
                          >
                            {member.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    disabled={busy || !active.shared || !target}
                    onClick={() =>
                      void run(() =>
                        record.act(active.id, {
                          type: "control",
                          userId: target,
                        }),
                      )
                    }
                  >
                    입력 담당자 변경
                  </button>
                </>
              )}
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    api(
                      `${record.root}/${active.id}`,
                      session.auth.token,
                      "DELETE",
                    ),
                  )
                }
              >
                창 연결 해제
              </button>
            </>
          )}
          {active.canControl && editable && active.status === "live" && (
            <>
              <label className="field-label">
                선택 창에 문자 입력
                <input
                  aria-label="외부 창 문자 입력"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  maxLength={4096}
                />
              </label>
              <button
                disabled={busy || !text}
                onClick={() =>
                  void run(async () => {
                    await record.act(active.id, { type: "text", text });
                    setText("");
                  })
                }
              >
                문자 보내기
              </button>
              <div className="button-row">
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      record.act(active.id, { type: "key", key: "Return" }),
                    )
                  }
                >
                  Enter
                </button>
                <button disabled={busy} onClick={() => void run(snapshot)}>
                  {session.personal
                    ? "개인 문서에 PNG 고정"
                    : "팀 문서에 PNG 게시"}
                </button>
              </div>
            </>
          )}
        </>
      )}
      <p className="fine-print">
        {session.personal
          ? "PNG 고정은 현재 화면을 개인 문서와 이 기기에 저장합니다. 창 연결을 해제해도 고정한 PNG는 남습니다."
          : "PNG 게시 시 현재 화면이 팀 문서와 프로젝트 첨부에 저장됩니다. 라이브 공유를 회수해도 게시한 PNG는 문서에 남습니다."}
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export default NativeWindowPanel;
