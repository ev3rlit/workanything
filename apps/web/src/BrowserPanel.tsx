import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  api,
  fetchApi,
  readScopedBinding,
  scopedLocalKey,
  uploadSessionAsset,
  writeLocal,
  type Member,
} from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { Media } from "./content";
import { patchData, reviewData } from "./dataObjects";
import { ReviewComments } from "./ReviewObjects";
import "./browser.css";

type Source = {
  status: "fresh" | "stale" | "unknown" | "reported";
  revision?: string;
  fingerprint?: string;
  workspaceId?: string;
  reason?: string;
  verification?: string;
  checkedAt?: number;
  current?: { revision: string; fingerprint: string };
};
type Pick = {
  selector: string;
  tag: string;
  text: string;
  bounds: { x: number; y: number; width: number; height: number };
  revision: number;
  source: Source;
};
type BrowserSession = {
  id: string;
  objectId: string;
  owner: string;
  ownerName: string;
  controller: string;
  shared: boolean;
  canControl: boolean;
  canManage: boolean;
  url: string;
  publicUrl: string;
  title: string;
  device: { device: string; width: number; height: number; zoom: number };
  revision: number;
  tabs: { id: string; title: string; url: string }[];
  activeTab: string;
  notice: string;
  source: Source;
};
type Capture = {
  image: string;
  mime: string;
  publicUrl: string;
  revision: number;
  source: Source;
  pick: Pick | null;
  capturedAt: string;
};
type RecordState = {
  enabled: boolean;
  loading: boolean;
  error: string;
  sessions: BrowserSession[];
  active: BrowserSession | null;
  pick: Pick | null;
  metrics?: { frames: number; frameBytes: number; frameMs: number };
  localOwner?: boolean;
};
type RecordValue = {
  state: RecordState;
  subscribe: (listener: () => void) => () => void;
  snapshot: () => RecordState;
  refresh: () => Promise<void>;
  choose: (id: string) => void;
  create: (body: unknown) => Promise<void>;
  act: (
    operation: Record<string, unknown>,
  ) => Promise<{ state: BrowserSession; pick?: Pick; capture?: Capture }>;
  remove: () => Promise<void>;
};
const sessionRecords = new WeakMap<DocumentSession, Map<string, RecordValue>>();
function browserRecord(
  session: DocumentSession,
  objectId: string,
): RecordValue {
  let records = sessionRecords.get(session);
  if (!records) {
    records = new Map();
    sessionRecords.set(session, records);
  }
  const localRecords = records;
  const key = scopedLocalKey(
      "browser",
      session.auth,
      session.canvasId,
      objectId,
    ),
    existing = records.get(key);
  if (existing) return existing;
  const listeners = new Set<() => void>(),
    root = `/canvases/${session.canvasId}/runtime/browsers`;
  let state: RecordState = {
      enabled: false,
      loading: true,
      error: "",
      sessions: [],
      active: null,
      pick: null,
    },
    binding = readScopedBinding(
      "browser",
      session.auth,
      session.canvasId,
      objectId,
      "",
    ),
    timer: ReturnType<typeof setInterval> | undefined,
    request: Promise<void> | undefined,
    actions: Promise<unknown> = Promise.resolve(),
    disposed: ReturnType<typeof setTimeout> | undefined;
  const patch = (value: Partial<RecordState>) => {
    state = { ...state, ...value };
    record.state = state;
    for (const callback of listeners) callback();
  };
  const refresh = async () => {
    if (request) return request;
    request = (async () => {
      try {
        const cap = await api<{
          enabled: boolean;
          deviceOwned?: boolean;
          localOwner?: boolean;
        }>("/runtime/browser", session.auth.token);
        if (!cap.enabled) {
          patch({
            enabled: false,
            localOwner: false,
            loading: false,
            error: "운영자가 실행 host와 별도 BrowserHost를 연결해야 합니다.",
            sessions: [],
            active: null,
          });
          return;
        }
        const result = await api<{
            sessions: BrowserSession[];
            metrics: RecordState["metrics"];
          }>(root, session.auth.token),
          matching = result.sessions.filter(
            (item) => item.objectId === objectId,
          ),
          active =
            matching.find((item) => item.id === binding) ??
            matching.find((item) => item.owner === session.auth.user.id) ??
            matching.find((item) => item.shared) ??
            null;
        patch({
          enabled: true,
          localOwner: cap.deviceOwned === true && cap.localOwner === true,
          loading: false,
          error: "",
          sessions: matching,
          active,
          metrics: result.metrics,
        });
      } catch (error) {
        patch({
          enabled: false,
          localOwner: false,
          loading: false,
          error:
            error instanceof Error
              ? error.message
              : "브라우저 상태를 확인할 수 없습니다",
          active: null,
        });
      }
    })().finally(() => {
      request = undefined;
    });
    return request;
  };
  const record: RecordValue = {
    state,
    subscribe(callback) {
      clearTimeout(disposed);
      listeners.add(callback);
      if (listeners.size === 1) {
        void refresh();
        timer = setInterval(() => void refresh(), 1500);
      }
      return () => {
        listeners.delete(callback);
        if (!listeners.size) {
          clearInterval(timer);
          disposed = setTimeout(() => localRecords.delete(key), 10000);
        }
      };
    },
    snapshot: () => state,
    refresh,
    choose(id) {
      binding = id;
      writeLocal(key, id);
      patch({
        active: state.sessions.find((item) => item.id === id) ?? null,
        pick: null,
      });
    },
    async create(body) {
      const result = await api<{ session: BrowserSession }>(
        root,
        session.auth.token,
        "POST",
        body,
      );
      binding = result.session.id;
      writeLocal(key, binding);
      patch({ active: result.session, error: "", enabled: true });
      await refresh();
    },
    async act(operation) {
      // Preserve pointer-down/up and text order even when HTTP requests have different latency.
      const targetId = state.active?.id;
      const work = actions.then(async () => {
        if (!state.active) throw new Error("연결된 브라우저 세션이 없습니다");
        if (state.active.id !== targetId)
          throw new Error("브라우저 세션이 바뀌었습니다");
        try {
          const result = await api<{
            state: BrowserSession;
            pick?: Pick;
            capture?: Capture;
          }>(
            `${root}/${state.active.id}/actions`,
            session.auth.token,
            "POST",
            operation,
          );
          patch({
            active: result.state,
            error: "",
            ...(result.pick ? { pick: result.pick } : {}),
          });
          return result;
        } catch (error) {
          patch({
            error:
              error instanceof Error ? error.message : "브라우저 작업 실패",
          });
          throw error;
        }
      });
      actions = work.catch(() => {});
      return work;
    },
    async remove() {
      if (state.active)
        await api(`${root}/${state.active.id}`, session.auth.token, "DELETE");
      binding = "";
      writeLocal(key, "");
      patch({ active: null, pick: null });
      await refresh();
    },
  };
  localRecords.set(key, record);
  return record;
}
function useBrowser(object: CanvasObject, session: DocumentSession) {
  const record = useMemo(
    () => browserRecord(session, object.id),
    [object.id, session],
  );
  return {
    record,
    state: useSyncExternalStore(record.subscribe, record.snapshot),
  };
}
function sourceLabel(source: Source | undefined) {
  return source?.status === "fresh"
    ? "소스 일치"
    : source?.status === "stale"
      ? "이전 소스의 실행물"
      : "소스 확인 불가";
}
type Props = {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
};
export function BrowserContent({ object, session, readOnly = false }: Props) {
  const { record, state } = useBrowser(object, session),
    [mode, setMode] = useState<"move" | "interact" | "pick">("move"),
    [frame, setFrame] = useState<{
      url: string;
      width: number;
      height: number;
      zoom: number;
      revision: number;
    } | null>(null),
    [error, setError] = useState(""),
    stage = useRef<HTMLDivElement>(null),
    image = useRef<HTMLImageElement>(null),
    keyboard = useRef<HTMLTextAreaElement>(null),
    pressed = useRef(false),
    composing = useRef(false),
    lastMove = useRef(0),
    active = state.active
      ? {
          ...state.active,
          canControl: state.active.canControl && !readOnly,
          canManage: state.active.canManage && !readOnly,
        }
      : null,
    pollMode = useRef(mode);
  pollMode.current = mode;
  useEffect(() => {
    setFrame(null);
    setError("");
    if (!active) return;
    let alive = true,
      url = "",
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await fetchApi(
          `/canvases/${session.canvasId}/runtime/browsers/${active.id}/frame`,
          session.auth.token,
          {
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          const value = await response.json();
          throw new Error(
            value.message ?? "브라우저 프레임에 접근할 수 없습니다",
          );
        }
        const blob = await response.blob(),
          next = URL.createObjectURL(blob);
        if (!alive) {
          URL.revokeObjectURL(next);
          return;
        }
        if (url) URL.revokeObjectURL(url);
        url = next;
        setFrame({
          url,
          width: Number(response.headers.get("x-wa-frame-width")),
          height: Number(response.headers.get("x-wa-frame-height")),
          zoom: Number(response.headers.get("x-wa-frame-zoom")),
          revision: Number(response.headers.get("x-wa-frame-revision")),
        });
        setError("");
      } catch (error) {
        if (alive) {
          setError(
            error instanceof Error ? error.message : "브라우저 연결 실패",
          );
          setFrame(null);
        }
      }
      if (alive)
        timer = setTimeout(
          () => void poll(),
          pollMode.current === "interact" || pollMode.current === "pick"
            ? 600
            : 1500,
        );
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [active?.id, session]);
  useEffect(() => {
    if (!active?.canControl) setMode("move");
  }, [active?.canControl]);
  const send = (value: Record<string, unknown>) =>
    void record.act(value).catch(() => {});
  const point = (clientX: number, clientY: number) => {
    const bounds = image.current?.getBoundingClientRect();
    if (
      !bounds ||
      !frame ||
      !active ||
      frame.width !== active.device.width ||
      frame.height !== active.device.height ||
      frame.zoom !== active.device.zoom
    )
      return null;
    const scale = Math.min(
        bounds.width / frame.width,
        bounds.height / frame.height,
      ),
      left = bounds.left + (bounds.width - frame.width * scale) / 2,
      top = bounds.top + (bounds.height - frame.height * scale) / 2,
      x = (clientX - left) / scale,
      y = (clientY - top) / scale;
    if (x < 0 || y < 0 || x > frame.width || y > frame.height) return null;
    return { x, y };
  };
  const snapshot = object.data.snapshot as
    { url?: string; source?: Source; observedAt?: string } | undefined;
  if (!active)
    return (
      <div className="browser-content">
        <div className="browser-state">
          {state.loading
            ? "BrowserHost 연결 확인 중…"
            : state.error ||
              "속성에서 개인 브라우저를 시작하거나 공유된 세션을 선택하세요."}
        </div>
        {snapshot?.url ? (
          <>
            <div className="browser-state">
              저장된 캡처 · 캡처 시점 {sourceLabel(snapshot.source)} · 현재 소스
              미확인
            </div>
            <Media
              object={{ ...object, kind: "image", data: { url: snapshot.url } }}
              session={session}
            />
          </>
        ) : null}
      </div>
    );
  return (
    <div className="browser-content">
      <div
        className="browser-bar"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span title={active.publicUrl}>
          {active.shared ? "팀 공유" : "개인"} ·{" "}
          {active.canControl ? "내 입력" : "관찰 전용"} ·{" "}
          {sourceLabel(active.source)}
        </span>
        <button
          aria-pressed={mode === "interact"}
          disabled={!active.canControl}
          onClick={() => {
            setMode(mode === "interact" ? "move" : "interact");
            keyboard.current?.focus({ preventScroll: true });
          }}
        >
          페이지 조작
        </button>
        <button
          aria-pressed={mode === "pick"}
          disabled={!active.canControl}
          onClick={() => setMode(mode === "pick" ? "move" : "pick")}
        >
          요소 선택
        </button>
      </div>
      {state.error || error ? (
        <p role="alert" className="browser-error">
          {state.error || error}
        </p>
      ) : null}
      <div
        ref={stage}
        className={`browser-stage ${mode}`}
        onPointerDown={(event) => {
          if (mode === "move") return;
          event.stopPropagation();
          window.dispatchEvent(
            new CustomEvent("workanything-design-select", {
              detail: { id: object.id },
            }),
          );
          const p = point(event.clientX, event.clientY);
          if (!p) return;
          if (mode === "pick") {
            send({ type: "pick", ...p });
            return;
          }
          // Keep the keyboard bridge focused after a real pointer press; the
          // browser's default action would otherwise focus the canvas ancestor.
          event.preventDefault();
          pressed.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          keyboard.current?.focus({ preventScroll: true });
          send({
            type: "mouse",
            event: "down",
            button: event.button === 2 ? "right" : "left",
            ...p,
          });
        }}
        onPointerMove={(event) => {
          if (
            mode !== "interact" ||
            !pressed.current ||
            Date.now() - lastMove.current < 40
          )
            return;
          lastMove.current = Date.now();
          const p = point(event.clientX, event.clientY);
          if (p) send({ type: "mouse", event: "move", ...p });
        }}
        onPointerUp={(event) => {
          if (!pressed.current) return;
          pressed.current = false;
          const p = point(event.clientX, event.clientY);
          if (p)
            send({
              type: "mouse",
              event: "up",
              button: event.button === 2 ? "right" : "left",
              ...p,
            });
        }}
        onPointerCancel={() => {
          pressed.current = false;
        }}
        onContextMenu={(event) => {
          if (mode === "interact") event.preventDefault();
        }}
        onWheel={(event) => {
          if (event.ctrlKey || event.metaKey || mode !== "interact") return;
          event.preventDefault();
          event.stopPropagation();
          send({
            type: "scroll",
            deltaX: Math.max(-3000, Math.min(3000, event.deltaX)),
            deltaY: Math.max(-3000, Math.min(3000, event.deltaY)),
          });
        }}
      >
        {frame ? (
          <img
            ref={image}
            src={frame.url}
            data-frame-zoom={frame.zoom}
            data-frame-revision={frame.revision}
            alt={active.title || "실제 브라우저 화면"}
            draggable={false}
          />
        ) : (
          <p>실제 페이지 프레임을 불러오는 중…</p>
        )}
        {state.pick && frame && mode === "pick" ? (
          <svg
            className="browser-pick-overlay"
            viewBox={`0 0 ${frame.width} ${frame.height}`}
            preserveAspectRatio="xMidYMid meet"
            aria-label="선택 요소 경계"
          >
            <rect
              x={state.pick.bounds.x * frame.zoom}
              y={state.pick.bounds.y * frame.zoom}
              width={state.pick.bounds.width * frame.zoom}
              height={state.pick.bounds.height * frame.zoom}
            />
          </svg>
        ) : null}
        <textarea
          ref={keyboard}
          aria-label="웹 페이지 키보드 입력"
          className="browser-keyboard"
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            if (event.data) send({ type: "text", text: event.data });
            event.currentTarget.value = "";
          }}
          onPaste={(event) => {
            event.preventDefault();
            send({
              type: "text",
              text: event.clipboardData.getData("text/plain").slice(0, 16384),
            });
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              setMode("move");
              return;
            }
            if (
              mode !== "interact" ||
              !active.canControl ||
              composing.current ||
              event.nativeEvent.isComposing ||
              event.key === "Process"
            )
              return;
            if (
              event.key.length === 1 &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey
            ) {
              event.preventDefault();
              send({ type: "text", text: event.key });
              return;
            }
            if (
              ["v", "V"].includes(event.key) &&
              (event.ctrlKey || event.metaKey)
            )
              return;
            const key = event.key === " " ? "Space" : event.key;
            if (
              !/^(Enter|Tab|Backspace|Delete|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Space|[a-zA-Z0-9])$/.test(
                key,
              )
            )
              return;
            event.preventDefault();
            send({
              type: "key",
              key: [
                event.ctrlKey ? "Control" : "",
                event.metaKey ? "Meta" : "",
                event.altKey ? "Alt" : "",
                event.shiftKey ? "Shift" : "",
                key,
              ]
                .filter(Boolean)
                .join("+"),
            });
          }}
        />
      </div>
      <div className="browser-state">
        {mode === "move"
          ? "프레임 조작 · 내부 조작은 페이지 조작 버튼"
          : "내부 조작 · Escape로 캔버스에 돌아가기"}{" "}
        · 최대 2fps
      </div>
    </div>
  );
}
export default function BrowserPanel({
  object,
  session,
  projectId,
  readOnly = false,
}: Props & { projectId: string }) {
  const { record, state } = useBrowser(object, session),
    active = state.active
      ? {
          ...state.active,
          canControl: state.active.canControl && !readOnly,
          canManage: state.active.canManage && !readOnly,
        }
      : null,
    stored = object.data.browser as
      { publicUrl?: string; workspaceId?: string } | undefined,
    [url, setUrl] = useState(
      typeof stored?.publicUrl === "string" ? stored.publicUrl : "",
    ),
    [workspace, setWorkspace] = useState(
      typeof stored?.workspaceId === "string" ? stored.workspaceId : "main",
    ),
    [device, setDevice] = useState("desktop"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [members, setMembers] = useState<Member[]>([]),
    [controller, setController] = useState(""),
    [sharePending, setSharePending] = useState<boolean | undefined>(undefined);
  const editable = session.editable && !readOnly;
  const operator =
    !readOnly &&
    (state.localOwner === true ||
      (!session.personal &&
        session.auth.user.serverAdmin === true &&
        session.snapshot().role === "admin"));
  const staleComments = Object.values(reviewData(object).comments ?? {}).filter(
    (comment) =>
      comment.anchor?.kind === "browser" &&
      comment.anchor.sourceFingerprint &&
      active?.source.current?.fingerprint &&
      comment.anchor.sourceFingerprint !== active.source.current.fingerprint,
  ).length;
  useEffect(() => {
    let alive = true;
    if (session.personal) {
      setMembers([]);
      return;
    }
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
    };
  }, [projectId, session]);
  useEffect(() => {
    if (active) {
      setController(active.controller);
      setDevice(active.device.device);
    }
  }, [active?.id, active?.controller, active?.device.device]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "브라우저 작업 실패");
    } finally {
      setBusy(false);
    }
  };
  const saveCapture = async (element: boolean) => {
    const result = await record.act({ type: "capture", element });
    if (!result.capture) return;
    const capture = result.capture,
      bytes = Uint8Array.from(atob(capture.image), (char) =>
        char.charCodeAt(0),
      );
    const asset = await uploadSessionAsset(
      new Blob([bytes], { type: capture.mime }),
      `${object.title}.png`,
      session,
      projectId,
    );
    patchData(session, object.id, {
      snapshot: {
        kind: "browser",
        url: asset.url,
        assetId: asset.id,
        observedAt: capture.capturedAt,
        sourceRef: capture.publicUrl,
        source: capture.source,
        browserRevision: capture.revision,
        element: capture.pick,
      },
    });
  };
  return (
    <section className="browser-panel inspector-section">
      <h3>실행 브라우저</h3>
      <p className="fine-print">
        {session.personal
          ? "연결 설정에서 승인한 내 기기의 격리 Chromium입니다."
          : "연결한 실행 기기의 격리 Chromium입니다."}{" "}
        앱의 로그인·쿠키·환경을 페이지에 전달하지 않습니다. 입력은 문서 undo와
        별개입니다.
      </p>
      <button className="secondary" onClick={() => void record.refresh()}>
        세션 새로 고침
      </button>
      {state.error && <p role="alert">{state.error}</p>}
      <label className="field-label">
        브라우저 세션
        <select
          aria-label="브라우저 세션"
          value={active?.id ?? ""}
          onChange={(event) => record.choose(event.target.value)}
        >
          <option value="">세션 없음</option>
          {state.sessions.map((item) => (
            <option key={item.id} value={item.id}>
              {item.ownerName} · {item.shared ? "팀 공유" : "개인"} ·{" "}
              {item.title}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        실제 URL · 실행 host에만 보관
        <input
          aria-label="실행 브라우저 URL"
          type="url"
          value={url}
          placeholder="https://"
          onChange={(event) => setUrl(event.target.value)}
        />
      </label>
      <label className="field-label">
        화면 크기
        <select
          aria-label="브라우저 화면 크기"
          value={device}
          onChange={(event) => {
            setDevice(event.target.value);
            if (active?.canControl)
              void run(() =>
                record.act({
                  type: "viewport",
                  device: event.target.value,
                  ...({
                    desktop: { width: 1280, height: 800 },
                    tablet: { width: 768, height: 1024 },
                    phone: { width: 390, height: 844 },
                  }[event.target.value] ?? {}),
                }),
              );
          }}
        >
          <option value="desktop">데스크톱 1280×800</option>
          <option value="tablet">태블릿 768×1024</option>
          <option value="phone">휴대폰 390×844</option>
        </select>
      </label>
      <label className="field-label">
        소스 작업 공간 · 논리 ID
        <input
          aria-label="프리뷰 작업 공간"
          value={workspace}
          onChange={(event) => setWorkspace(event.target.value)}
        />
      </label>
      {!active ? (
        <button
          className="primary"
          disabled={busy || !operator || !state.enabled || !url.trim()}
          onClick={() =>
            void run(() =>
              record.create({
                objectId: object.id,
                url,
                device,
                workspaceId: workspace || undefined,
                shared: false,
              }),
            )
          }
        >
          개인 브라우저 시작
        </button>
      ) : (
        <>
          <div className="button-row">
            <button
              className="secondary"
              disabled={busy || !active.canControl}
              onClick={() =>
                void run(() => record.act({ type: "navigate", url }))
              }
            >
              URL로 이동
            </button>
            <button
              className="secondary"
              disabled={busy || !active.canControl}
              onClick={() => void run(() => record.act({ type: "reload" }))}
            >
              다시 로드
            </button>
          </div>
          <div className="button-row">
            <button
              disabled={busy || !active.canControl}
              onClick={() => void run(() => record.act({ type: "back" }))}
            >
              뒤로
            </button>
            <button
              disabled={busy || !active.canControl}
              onClick={() => void run(() => record.act({ type: "forward" }))}
            >
              앞으로
            </button>
          </div>
          <label className="field-label">
            페이지 확대
            <select
              aria-label="브라우저 확대"
              value={String(active.device.zoom)}
              disabled={busy || !active.canControl}
              onChange={(event) =>
                void run(() =>
                  record.act({
                    type: "zoom",
                    zoom: Number(event.target.value),
                  }),
                )
              }
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
                <option key={value} value={value}>
                  {value * 100}%
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            탭
            <select
              aria-label="브라우저 탭"
              value={active.activeTab}
              disabled={busy || !active.canControl}
              onChange={(event) =>
                void run(() =>
                  record.act({ type: "tab", tabId: event.target.value }),
                )
              }
            >
              {active.tabs.map((tab) => (
                <option key={tab.id} value={tab.id}>
                  {tab.title || tab.url || "새 탭"}
                </option>
              ))}
            </select>
          </label>
          <div className="browser-source">
            <strong>{sourceLabel(active.source)}</strong>
            <p>
              {active.source.reason ??
                (active.source.status === "reported"
                  ? "제공자 보고만 있음 · 연결된 작업 공간 비교 필요"
                  : active.source.verification === "loaded-page-marker"
                    ? "로드된 페이지가 보고한 빌드 버전과 현재 작업 공간을 비교합니다."
                    : "")}
            </p>
            <code>{active.source.revision ?? "반영 버전 없음"}</code>
            {active.source.current && (
              <p>
                현재 소스: <code>{active.source.current.revision}</code>
              </p>
            )}
          </div>
          <button
            disabled={busy || !active.canControl}
            onClick={() => void run(() => record.act({ type: "source" }))}
          >
            반영 소스 다시 확인
          </button>
          {active.canManage && (
            <>
              {!session.personal && (
                <>
                  <label className="browser-consent">
                    <input
                      aria-label="브라우저 팀 공유"
                      type="checkbox"
                      checked={sharePending ?? active.shared}
                      disabled={busy}
                      onChange={(event) => {
                        const shared = event.target.checked;
                        setSharePending(shared);
                        void run(() =>
                          record.act({ type: "share", shared }),
                        ).finally(() => setSharePending(undefined));
                      }}
                    />
                    이 실제 세션의 화면을 팀과 공유
                  </label>
                  <p className="fine-print">
                    페이지에 로그인했다면 다른 참여자도 그 로그인 화면을 봅니다.
                    쿠키 원문은 문서·다른 개인 세션에 복사하지 않습니다.
                  </p>
                  <label className="field-label">
                    입력 담당자
                    <select
                      aria-label="브라우저 입력 담당자"
                      value={controller}
                      onChange={(event) => setController(event.target.value)}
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
                    disabled={
                      busy || (!active.shared && controller !== active.owner)
                    }
                    onClick={() =>
                      void run(() =>
                        record.act({ type: "control", userId: controller }),
                      )
                    }
                  >
                    브라우저 입력 담당 지정
                  </button>
                </>
              )}
              <button
                disabled={busy}
                onClick={() => void run(() => record.remove())}
              >
                브라우저 종료
              </button>
            </>
          )}
          <div className="button-row">
            <button
              disabled={busy || !active.canControl || !editable}
              onClick={() => void run(() => saveCapture(false))}
            >
              화면을 문서에 고정
            </button>
            <button
              disabled={busy || !active.canControl || !state.pick || !editable}
              onClick={() => void run(() => saveCapture(true))}
            >
              선택 요소 고정
            </button>
          </div>
          <button
            disabled={busy || !editable}
            onClick={() =>
              patchData(session, object.id, {
                "browser.publicUrl": active.publicUrl,
                "browser.workspaceId": workspace,
                "browser.device": active.device,
              })
            }
          >
            공개 주소·화면 크기만 기록
          </button>
          {state.pick && (
            <details open>
              <summary>선택한 요소</summary>
              <code>{state.pick.selector}</code>
              <p>{state.pick.text}</p>
              <p>
                {Math.round(state.pick.bounds.width)}×
                {Math.round(state.pick.bounds.height)}
              </p>
            </details>
          )}
          {active.notice && <p role="status">{active.notice}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {state.metrics && (
        <details>
          <summary>실행 host 전송 비용</summary>
          <p>
            렌더 {state.metrics.frames}프레임 ·{" "}
            {Math.round(state.metrics.frameBytes / 1024)}KiB · 캡처{" "}
            {Math.round(state.metrics.frameMs)}ms
          </p>
        </details>
      )}
      {staleComments > 0 ? (
        <p className="browser-review-stale" role="status">
          이전 소스에서 작성한 의견 {staleComments}개 · 재검토 필요
        </p>
      ) : null}
      <p className="fine-print">
        의견에는 작성 당시 공개 주소·소스 버전·선택 요소를 문서에 함께
        기록합니다.
      </p>
      <ReviewComments
        object={object}
        session={session}
        readOnly={readOnly}
        anchor={{
          kind: "browser",
          sourceRef: active?.publicUrl,
          sourceRevision: active?.source.revision,
          sourceFingerprint: active?.source.fingerprint,
          sourceTitle: active?.title ?? object.title,
          browserRevision: active?.revision,
          ...(state.pick
            ? {
                selector: state.pick.selector,
                bounds: state.pick.bounds,
                sourceText: state.pick.text,
              }
            : {}),
        }}
      />
    </section>
  );
}
