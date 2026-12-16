import { LiveVisibility } from "./ade/live/visibility";
import {
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import RemoteDatabasePanel, { DatabaseCanvas } from "./RemoteDatabasePanel";
import {
  readRuntimeBinding,
  writeRuntimeBinding,
  startCanvasTerminal,
  subscribeTerminalLaunch,
  terminalLaunchState,
  confirmTerminalBinding,
  terminalActor,
  type RuntimeBinding,
} from "./terminalLaunch";
import { desktopPersonalCall, hasDesktopPersonalStore } from "./personalStore";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  Database,
  GitBranch,
  Play,
  RefreshCw,
  Save,
  Settings2,
  Square,
  TerminalSquare,
  Unplug,
} from "lucide-react";
import { api, authScope, type Member } from "./api";
import { decode, type CanvasObject, type DocumentSession } from "./document";

type Binding = RuntimeBinding;
type RuntimePanelProps = {
  object: CanvasObject;
  session: DocumentSession;
  projectId: string;
};
function terminalRoot(session: DocumentSession, binding: Binding) {
  if (!binding.deviceId) return `/canvases/${session.canvasId}/runtime`;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(binding.deviceId))
    throw Error("선택한 실행 기기를 다시 확인하세요.");
  return `/canvases/${session.canvasId}/devices/${binding.deviceId}/relay/runtime`;
}

function SharedTerminalPanel({
  object,
  session,
  binding,
  bind,
}: RuntimePanelProps & { binding: Binding; bind: (value: Binding) => void }) {
  const [sessions, setSessions] = useState<TerminalState[]>([]),
    [error, setError] = useState(""),
    [transcript, setTranscript] = useState(""),
    [attempt, setAttempt] = useState(0),
    [copied, setCopied] = useState(false);
  const root = terminalRoot(session, binding);
  useEffect(() => {
    let active = true;
    setError("");
    setSessions([]);
    void api<{ sessions: TerminalState[] }>(
      root + "/terminals",
      session.auth.token,
    )
      .then((value) => {
        if (active) setSessions(value.sessions);
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [root, session, attempt]);
  useEffect(() => {
    setTranscript("");
    setCopied(false);
    const listener = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          scope: string;
          canvasId: string;
          objectId: string;
          deviceId?: string;
          terminalId?: string;
          text: string;
        }>
      ).detail;
      if (
        detail.scope === authScope(session.auth) &&
        detail.canvasId === session.canvasId &&
        detail.objectId === object.id &&
        detail.deviceId === binding.deviceId &&
        detail.terminalId === binding.terminalId
      )
        setTranscript(detail.text);
    };
    window.addEventListener("workanything-terminal-transcript", listener);
    return () =>
      window.removeEventListener("workanything-terminal-transcript", listener);
  }, [binding.deviceId, binding.terminalId, object.id, session]);
  return (
    <section className="inspector-section runtime-panel">
      <h3>공유 기기의 터미널</h3>
      <p className="fine-print">
        소유자가 이 계정에 관찰을 허용한 세션만 표시합니다. 입력은 소유자가
        지정한 한 명만 할 수 있습니다. 이 화면에서 다른 기기의 프로세스를
        만들거나 종료하지 않습니다.
      </p>
      <button
        className="secondary"
        onClick={() => setAttempt((value) => value + 1)}
      >
        공유 터미널 새로고침
      </button>
      <label className="field-label">
        허용된 세션
        <select
          aria-label="공유 터미널 세션"
          value={binding.terminalId ?? ""}
          onChange={(event) =>
            bind({ ...binding, terminalId: event.target.value || undefined })
          }
        >
          <option value="">세션 선택</option>
          {binding.terminalId &&
            !sessions.some((item) => item.id === binding.terminalId) && (
              <option value={binding.terminalId}>
                이전 세션 · 연결 확인 필요
              </option>
            )}
          {sessions.map((item) => (
            <option key={item.id} value={item.id}>
              {item.workspaceId} · {item.status} · {item.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      {!sessions.length && !error && (
        <p className="fine-print">
          허용된 터미널이 없습니다. 기기 소유자에게 관찰 허용을 요청한 뒤 새로
          고치세요.
        </p>
      )}
      {binding.terminalId && (
        <div className="button-row">
          <button
            className="secondary"
            disabled={!transcript}
            onClick={() =>
              void copyTranscript(transcript)
                .then(() => setCopied(true))
                .catch((failure) => setError(failure.message))
            }
          >
            {copied ? "출력 복사됨" : "출력 복사"}
          </button>
          <button
            className="secondary"
            onClick={() => bind({ ...binding, terminalId: undefined })}
          >
            이 화면 연결 해제
          </button>
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error} 기기와 현재 권한을 확인한 뒤 다시 연결하세요.
        </p>
      )}
    </section>
  );
}

function TeamTerminalPanel(props: RuntimePanelProps) {
  const { object, session, projectId } = props,
    [binding, bind] = useBinding(session, object.id);
  const [devices, setDevices] = useState<
      { id: string; ownerId: string; label: string }[]
    >([]),
    [members, setMembers] = useState<Member[]>([]),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    void Promise.all([
      api<{ devices: { id: string; ownerId: string; label: string }[] }>(
        `/canvases/${session.canvasId}/devices`,
        session.auth.token,
      ),
      api<{ members: Member[] }>(
        `/projects/${projectId}/members`,
        session.auth.token,
      ),
    ])
      .then(([value, people]) => {
        if (active) {
          setDevices(
            value.devices.filter((device) =>
              /^[a-zA-Z0-9_-]{1,128}$/.test(device.id),
            ),
          );
          setMembers(people.members);
        }
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [session, projectId, attempt]);
  return (
    <>
      <section className="inspector-section runtime-device-picker">
        <h3>터미널 실행 기기</h3>
        <label className="field-label">
          연결할 기기
          <select
            aria-label="터미널 실행 기기"
            value={binding.deviceId ?? ""}
            onChange={(event) =>
              bind({ deviceId: event.target.value || undefined })
            }
          >
            <option value="">내 기기 · 직접 실행</option>
            {binding.deviceId &&
              !devices.some((device) => device.id === binding.deviceId) && (
                <option value={binding.deviceId}>
                  이전 공유 기기 · 연결 확인 필요
                </option>
              )}
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.label} ·{" "}
                {members.find(
                  (member) => (member.userId ?? member.id) === device.ownerId,
                )?.name ?? "참여자"}
              </option>
            ))}
          </select>
        </label>
        <button
          className="secondary"
          onClick={() => setAttempt((value) => value + 1)}
        >
          기기 목록 새로고침
        </button>
        <p className="fine-print">
          기기·세션 선택은 이 브라우저의 현재 서버·계정에만 보관합니다.
        </p>
        {error && <p role="alert">{error}</p>}
      </section>
      {binding.deviceId ? (
        <SharedTerminalPanel {...props} binding={binding} bind={bind} />
      ) : (
        <LocalRuntimePanel {...props} />
      )}
    </>
  );
}

export default function RuntimePanel(props: RuntimePanelProps) {
  const [advanced, setAdvanced] = useState(false);
  if (props.object.kind === "terminal" && props.session.personal)
    return (
      <section className="inspector-section">
        <h3>터미널</h3>
        <p className="fine-print">
          캔버스의 터미널 화면을 클릭해 입력하세요. 셸 시작·종료는 오브젝트
          안에서 할 수 있습니다.
        </p>
        <details onToggle={(event) => setAdvanced(event.currentTarget.open)}>
          <summary>터미널 세션·출력 고정</summary>
          {advanced ? <LocalRuntimePanel {...props} /> : null}
        </details>
      </section>
    );
  if (props.object.kind === "database")
    return (
      <section className="inspector-section">
        <h3>
          {props.object.data.databaseView === "tables"
            ? "DB 테이블 탐색"
            : "DB 쿼리"}
        </h3>
        <p className="fine-print">
          {props.object.data.databaseView === "tables"
            ? "캔버스에서 테이블을 선택해 데이터와 컬럼 구조를 탐색합니다."
            : "캔버스의 DB 오브젝트에서 SQL을 실행하면 결과가 바로 표시됩니다."}
        </p>
        <details onToggle={(event) => setAdvanced(event.currentTarget.open)}>
          <summary>고급 DB 도구 · SQLite</summary>
          {advanced ? <LocalRuntimePanel {...props} /> : null}
        </details>
      </section>
    );
  return props.object.kind === "terminal" && !props.session.personal ? (
    <TeamTerminalPanel {...props} />
  ) : (
    <LocalRuntimePanel {...props} />
  );
}
async function copyTranscript(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Explicit Copy remains available in shells that deny async clipboard access.
    const previous = document.activeElement as HTMLElement | null,
      field = document.createElement("textarea");
    field.value = text;
    field.style.position = "fixed";
    field.style.left = "-10000px";
    document.body.append(field);
    field.select();
    try {
      if (!document.execCommand("copy"))
        throw Error("출력을 선택해 복사하세요.");
    } finally {
      field.remove();
      previous?.focus({ preventScroll: true });
    }
  }
}
type RuntimeCapabilities = {
  deviceOwned?: boolean;
  localOwner?: boolean;
  enabled: boolean;
  hostId: string;
  shells: string[];
  os: string;
};
type TerminalState = {
  id: string;
  status: string;
  workspaceId: string;
  inputOwner: string;
  ownerId?: string;
  observerCount: number;
  output?: string;
  nextOffset?: number;
  truncated?: boolean;
};
type Rows = { columns: string[]; rows: unknown[][]; truncated: boolean };
type GitResult = {
  view: string;
  output: string;
  truncated: boolean;
  base: string | null;
  head: string | null;
  observedHead: string | null;
  capturedAtUnixSeconds: number;
  workspaceRef: string;
};
function useBinding(
  session: DocumentSession,
  id: string,
): [Binding, (value: Binding) => void] {
  const [binding, setBinding] = useState<Binding>(() =>
    readRuntimeBinding(session, id),
  );
  useEffect(() => {
    const update = () => setBinding(readRuntimeBinding(session, id));
    update();
    window.addEventListener("workanything-runtime", update);
    return () => window.removeEventListener("workanything-runtime", update);
  }, [session, id]);
  return [
    binding,
    (value) => {
      writeRuntimeBinding(session, id, value);
      setBinding(value);
    },
  ];
}

export function DataTable({ result }: { result: Rows }) {
  return (
    <div className="runtime-table">
      <table>
        <thead>
          <tr>
            {result.columns.map((column, i) => (
              <th key={`${column}-${i}`}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j}>
                  {value === null ? (
                    <em>NULL</em>
                  ) : typeof value === "object" ? (
                    JSON.stringify(value)
                  ) : (
                    String(value)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.truncated ? (
        <p>결과 제한에 도달했습니다. 필터나 페이지를 조정하세요.</p>
      ) : null}
    </div>
  );
}

export function RuntimeContent({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  if (object.kind === "database")
    return (
      <DatabaseCanvas object={object} session={session} readOnly={readOnly} />
    );
  const snapshot = object.data.snapshot as
    | {
        text?: string;
        columns?: string[];
        rows?: unknown[][];
        observedAt?: string;
        truncated?: boolean;
      }
    | undefined;
  if (object.kind === "terminal")
    return (
      <LiveTerminal object={object} session={session} readOnly={readOnly} />
    );
  if (snapshot?.columns && snapshot.rows)
    return (
      <>
        <div className="runtime-snapshot-label">
          {session.personal ? "개인 문서에 고정한 결과" : "팀에 공유한 결과"} ·{" "}
          {snapshot.observedAt
            ? new Date(snapshot.observedAt).toLocaleString("ko-KR")
            : ""}
        </div>
        <DataTable
          result={{
            columns: snapshot.columns,
            rows: snapshot.rows,
            truncated: snapshot.truncated ?? false,
          }}
        />
      </>
    );
  if (snapshot?.text !== undefined)
    return (
      <>
        <div className="runtime-snapshot-label">
          {session.personal ? "개인 문서에 고정한 결과" : "팀에 공유한 결과"} ·{" "}
          {snapshot.observedAt
            ? new Date(snapshot.observedAt).toLocaleString("ko-KR")
            : ""}
        </div>
        <pre className="runtime-output">{snapshot.text}</pre>
      </>
    );
  return (
    <div className="runtime-unconnected">
      {object.kind === "database" ? (
        <Database size={25} />
      ) : (
        <GitBranch size={25} />
      )}
      <strong>
        {object.kind === "database"
          ? "DB 테이블"
          : object.kind === "git"
            ? "Git 히스토리"
            : "작업 공간"}
      </strong>
      <p>오브젝트를 선택하고 속성에서 실행 호스트에 연결하세요.</p>
      <small>
        실제 경로·연결·조회 결과는 실행 호스트에만 남습니다.
        <br />
        선택한 결과만 명시적으로 문서에 고정합니다.
      </small>
    </div>
  );
}

function LiveTerminal({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  useSyncExternalStore(session.subscribe, session.snapshot);
  const [binding] = useBinding(session, object.id);
  const launch = useSyncExternalStore(
    useCallback(
      (changed) => subscribeTerminalLaunch(session, object.id, changed),
      [session, object.id],
    ),
    useCallback(
      () => terminalLaunchState(session, object.id),
      [session, object.id],
    ),
  );
  const [selectedShell, setSelectedShell] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<TerminalState | null>(null),
    [error, setError] = useState(""),
    [scroll, setScroll] = useState({ top: 0, base: 0 });
  const inputOwner = useRef(false);
  const ownsPty = useRef(false);
  const displayLive = useContext(LiveVisibility);
  const opened = useRef(false);
  // Rendering may be suspended while the PTY still owns already accepted
  // keystrokes. Revoke the queue on binding/authority changes or unmount.
  const transport = useRef<{
    queue: Promise<void>;
    allowed: boolean;
    owner: boolean;
  } | null>(null);
  useEffect(() => {
    transport.current = {
      queue: Promise.resolve(),
      allowed: false,
      owner: false,
    };
    return () => {
      transport.current = null;
    };
  }, [binding.terminalId, binding.deviceId, object.id, session, readOnly]);
  const restartOnEnter = useRef<(() => void) | null>(null);
  const scrollToBottom = useRef(() => {});
  const snapshot = object.data.snapshot as
    { text?: string; observedAt?: string } | undefined;
  useEffect(() => {
    if (
      opened.current ||
      !displayLive ||
      !session.personal ||
      readOnly ||
      session.viewOnly ||
      binding.deviceId ||
      !hasDesktopPersonalStore()
    )
      return;
    // A visible personal terminal is an open terminal tab, not a start form.
    // Defer to the committed frame so StrictMode's probe cannot open a shell.
    const frame = requestAnimationFrame(() => {
      opened.current = true;
      void startCanvasTerminal(session, object.id).catch(() => {});
    });
    return () => cancelAnimationFrame(frame);
  }, [session, object.id, readOnly, binding.deviceId, displayLive]);
  useEffect(() => {
    if (!displayLive || !binding.terminalId || !ref.current) return;
    setStatus(null);
    setError("");
    const term = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
      fontSize: 12,
      cursorBlink: true,
      scrollback: 2000,
      theme: {
        background: "#172033",
        foreground: "#e5edf9",
        cursor: "#b9d3ff",
        selectionBackground: "#3865a4",
      },
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current);
    fit.fit();
    let active = true,
      offset = 0,
      timer: ReturnType<typeof setTimeout> | undefined;
    const target = transport.current!;
    const reportScroll = (top = term.buffer.active.viewportY) => {
      if (active)
        setScroll({
          top,
          base: term.buffer.active.baseY,
        });
    };
    scrollToBottom.current = () => {
      term.scrollToBottom();
      queueMicrotask(() => reportScroll());
    };
    const scrolling = term.onScroll(reportScroll);
    const path = `${terminalRoot(session, binding)}/terminals/${binding.terminalId}`;
    const observerId = `web-${crypto.randomUUID()}`;
    const publishTranscript = () => {
      if (!active) return;
      reportScroll();
      const lines: string[] = [];
      for (let i = 0; i < term.buffer.active.length; i++)
        lines.push(
          term.buffer.active.getLine(i)?.translateToString(true) ?? "",
        );
      window.dispatchEvent(
        new CustomEvent("workanything-terminal-transcript", {
          detail: {
            scope: authScope(session.auth),
            canvasId: session.canvasId,
            objectId: object.id,
            deviceId: binding.deviceId,
            terminalId: binding.terminalId,
            text: lines.join("\n").trimEnd(),
          },
        }),
      );
    };
    const poll = async () => {
      try {
        const value = await api<{ session: TerminalState }>(
          `${path}?after=${offset}&observer=${observerId}`,
          session.auth.token,
        );
        if (!active) return;
        setStatus(value.session);
        setError("");
        ownsPty.current = value.session.ownerId === terminalActor(session.auth);
        if (value.session.status === "running")
          confirmTerminalBinding(session, object.id, value.session.id);
        const previouslyOwnedInput = inputOwner.current;
        inputOwner.current =
          !readOnly &&
          !session.viewOnly &&
          value.session.inputOwner === terminalActor(session.auth) &&
          (session.editable || ownsPty.current) &&
          value.session.status === "running";
        target.allowed = inputOwner.current;
        target.owner = ownsPty.current;
        if (inputOwner.current && !previouslyOwnedInput)
          void api(path + "/resize", session.auth.token, "POST", {
            cols: Math.max(1, Math.min(500, term.cols)),
            rows: Math.max(1, Math.min(500, term.rows)),
          }).catch((failure) => {
            if (active) setError(failure.message);
          });
        if (value.session.truncated)
          term.writeln(
            "\r\n[이전 출력 일부가 보관 한도를 넘어 생략되었습니다]\r\n",
          );
        if (value.session.output)
          term.write(decode(value.session.output), publishTranscript);
        offset = value.session.nextOffset ?? offset;
      } catch (error) {
        if (active) {
          inputOwner.current = false;
          target.allowed = false;
          setError(
            error instanceof Error
              ? error.message
              : "실행 호스트에 연결할 수 없습니다",
          );
        }
      }
      if (active) timer = setTimeout(() => void poll(), 700);
    };
    void poll();
    const onData = term.onData((text) => {
      if (text === "\r" && !inputOwner.current && restartOnEnter.current) {
        restartOnEnter.current();
        return;
      }
      if (
        !inputOwner.current ||
        readOnly ||
        session.viewOnly ||
        (!session.editable && !ownsPty.current)
      )
        return;
      target.queue = target.queue
        .then(() =>
          transport.current === target &&
          !session.viewOnly &&
          target.allowed &&
          !readOnly &&
          (session.editable || target.owner)
            ? api(path + "/input", session.auth.token, "POST", { text })
            : undefined,
        )
        .then(() => undefined)
        .catch((error) => {
          if (active) setError(error.message);
        });
    });
    let resizeTimer: ReturnType<typeof setTimeout>;
    const resize = new ResizeObserver(() => {
      fit.fit();
      clearTimeout(resizeTimer);
      if (inputOwner.current)
        resizeTimer = setTimeout(() => {
          if (
            !active ||
            !inputOwner.current ||
            readOnly ||
            session.viewOnly ||
            (!session.editable && !ownsPty.current)
          )
            return;
          void api(path + "/resize", session.auth.token, "POST", {
            cols: Math.max(1, Math.min(500, term.cols)),
            rows: Math.max(1, Math.min(500, term.rows)),
          }).catch((error) => {
            if (active) setError(error.message);
          });
        }, 180);
    });
    resize.observe(ref.current);
    return () => {
      active = false;
      inputOwner.current = false;
      ownsPty.current = false;
      clearTimeout(timer);
      clearTimeout(resizeTimer);
      resize.disconnect();
      onData.dispose();
      scrolling.dispose();
      scrollToBottom.current = () => {};
      term.dispose();
    };
  }, [
    binding.terminalId,
    binding.deviceId,
    object.id,
    session,
    readOnly,
    displayLive,
  ]);
  const displayedError =
    error || (status?.status === "running" ? "" : launch.error);
  const mayStart = !readOnly && !session.viewOnly && !binding.deviceId;
  const start = () => {
    setError("");
    void startCanvasTerminal(
      session,
      object.id,
      selectedShell || undefined,
    ).catch(() => {});
  };
  restartOnEnter.current =
    mayStart &&
    !launch.busy &&
    !actionBusy &&
    (!binding.terminalId ||
      (status && status.status !== "running") ||
      displayedError)
      ? start
      : null;
  const stop = async () => {
    if (
      !binding.terminalId ||
      !mayStart ||
      status?.ownerId !== terminalActor(session.auth)
    )
      return;
    inputOwner.current = false;
    if (transport.current) transport.current.allowed = false;
    setActionBusy(true);
    try {
      await api(
        `${terminalRoot(session, binding)}/terminals/${binding.terminalId}`,
        session.auth.token,
        "DELETE",
      );
      setStatus((previous) =>
        previous ? { ...previous, status: "exited" } : previous,
      );
      setError("");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "터미널 종료에 실패했습니다.",
      );
    } finally {
      setActionBusy(false);
    }
  };
  return (
    <div
      className="live-terminal"
      data-local={session.personal}
      data-state={status?.status}
      data-rendering={displayLive}
      data-terminal-viewport-y={scroll.top}
      data-terminal-base-y={scroll.base}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => {
        if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
      }}
    >
      <div className="terminal-toolbar">
        <span>
          {binding.deviceId ? "공유 기기" : "내 기기"} ·{" "}
          {status?.workspaceId ?? "main"}
        </span>
        {mayStart ? (
          <>
            <select
              aria-label="터미널 셸 선택"
              value={selectedShell || launch.shell}
              disabled={launch.busy || status?.status === "running"}
              onChange={(event) => setSelectedShell(event.target.value)}
            >
              {!launch.shells.length ? (
                <option value="">기본 셸</option>
              ) : (
                launch.shells.map((shell) => (
                  <option key={shell} value={shell}>
                    {shell}
                  </option>
                ))
              )}
            </select>
            {status?.status === "running" &&
            status.ownerId === terminalActor(session.auth) ? (
              <button
                disabled={actionBusy || launch.busy}
                aria-label="터미널 종료"
                title="터미널 종료"
                onClick={() => void stop()}
              >
                <Square size={14} />
              </button>
            ) : null}
            <button
              aria-label="연결 설정 열기"
              title="연결 설정"
              disabled={!hasDesktopPersonalStore()}
              onClick={() =>
                void desktopPersonalCall("openRuntimeSettings").catch(
                  (failure) => setError(failure.message),
                )
              }
            >
              <Settings2 size={15} />
            </button>
          </>
        ) : null}
      </div>
      {binding.terminalId ? (
        <>
          <div className="terminal-status">
            {status && status.status !== "running" && mayStart
              ? "셸 종료됨 · Enter로 새 셸 열기 · "
              : null}
            {error
              ? "연결 확인 필요 · 마지막 수신 출력"
              : (status?.status ?? "연결 중")}{" "}
            ·{" "}
            {status?.inputOwner === terminalActor(session.auth) &&
            !readOnly &&
            !session.viewOnly &&
            (session.editable || status.ownerId === terminalActor(session.auth))
              ? "내 입력 제어권"
              : "관찰 전용"}{" "}
            · 관찰자 {status?.observerCount ?? 0}명
            <button
              type="button"
              disabled={scroll.top >= scroll.base}
              style={{
                marginLeft: 8,
                padding: "2px 6px",
                fontSize: 10,
                lineHeight: 1.1,
              }}
              onClick={() => scrollToBottom.current()}
            >
              최신 출력으로 이동
            </button>
          </div>
          <div
            ref={ref}
            className="xterm-container"
            aria-label="실행 호스트 터미널"
          />
        </>
      ) : (
        <div
          className="terminal-start-surface"
          tabIndex={0}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              restartOnEnter.current
            ) {
              event.preventDefault();
              restartOnEnter.current();
            }
          }}
        >
          {snapshot?.text ? (
            <>
              <p>저장된 터미널 출력 · 실행 세션 미연결</p>
              <pre>{snapshot.text}</pre>
            </>
          ) : (
            <>
              <TerminalSquare size={22} />
              <p>
                {launch.busy
                  ? "내 기기의 셸을 시작하고 있습니다…"
                  : hasDesktopPersonalStore()
                    ? "셸 연결을 확인하고 있습니다."
                    : "터미널은 데스크톱 앱에서 사용할 수 있습니다."}
              </p>
              <small>저장된 명령을 자동으로 실행하지 않습니다.</small>
            </>
          )}
        </div>
      )}
      {displayedError ? (
        <div className="terminal-error" role="alert">
          {displayedError}
        </div>
      ) : null}
    </div>
  );
}

function LocalRuntimePanel({ object, session, projectId }: RuntimePanelProps) {
  useSyncExternalStore(session.subscribe, session.snapshot);
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities | null>(
      null,
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [workspaces, setWorkspaces] = useState<{ workspaceId: string }[]>([]),
    [workspaceId, setWorkspaceId] = useState(
      String(object.data.workspaceRef ?? "main"),
    ),
    [localPath, setLocalPath] = useState("");
  const [terminals, setTerminals] = useState<TerminalState[]>([]),
    [shell, setShell] = useState(""),
    [members, setMembers] = useState<Member[]>([]),
    [controlUser, setControlUser] = useState(session.auth.user.id),
    [observeUser, setObserveUser] = useState("");
  const [databases, setDatabases] = useState<{ databaseId: string }[]>([]),
    [databaseId, setDatabaseId] = useState("data"),
    [databasePath, setDatabasePath] = useState("");
  const [tables, setTables] = useState<string[]>([]),
    [table, setTable] = useState(""),
    [sort, setSort] = useState(""),
    [descending, setDescending] = useState(false),
    [filterColumn, setFilterColumn] = useState(""),
    [filterValue, setFilterValue] = useState(""),
    [offset, setOffset] = useState(0);
  const [sql, setSql] = useState(""),
    [job, setJob] = useState(""),
    [result, setResult] = useState<Rows | null>(null),
    [transcript, setTranscript] = useState(""),
    [gitView, setGitView] = useState("log"),
    [gitBase, setGitBase] = useState(""),
    [gitHead, setGitHead] = useState("HEAD"),
    [gitResult, setGitResult] = useState<GitResult | null>(null);
  const gitOutput = gitResult?.output ?? "";
  const [binding, bind] = useBinding(session, object.id);
  const root = `/canvases/${session.canvasId}/runtime`;
  const admin =
    !session.viewOnly &&
    (capabilities?.deviceOwned === true
      ? capabilities.localOwner === true
      : session.snapshot().role === "admin" &&
        session.auth.user.serverAdmin === true);
  const execute = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "실행 호스트 요청 실패",
      );
    } finally {
      setBusy(false);
    }
  };
  const refresh = useCallback(async () => {
    const capability = await api<RuntimeCapabilities>(
      "/runtime",
      session.auth.token,
    );
    setCapabilities(capability);
    if (!capability.enabled) return;
    const [workspaceResult, terminalResult, databaseResult, memberResult] =
      await Promise.all([
        api<{ workspaces: { workspaceId: string }[] }>(
          `${root}/workspaces`,
          session.auth.token,
        ),
        api<{ sessions: TerminalState[] }>(
          `${root}/terminals`,
          session.auth.token,
        ),
        api<{ databases: { databaseId: string }[] }>(
          `${root}/databases`,
          session.auth.token,
        ),
        session.personal
          ? Promise.resolve({ members: [] })
          : api<{ members: Member[] }>(
              `/projects/${projectId}/members`,
              session.auth.token,
            ),
      ]);
    setWorkspaces(workspaceResult.workspaces);
    setTerminals(terminalResult.sessions);
    setDatabases(databaseResult.databases);
    setMembers(memberResult.members);
    setShell((previous) => previous || capability.shells[0] || "");
  }, [root, session, projectId]);
  useEffect(() => {
    void refresh().catch((error) => setError(error.message));
  }, [refresh]);
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          scope: string;
          canvasId: string;
          objectId: string;
          deviceId?: string;
          terminalId?: string;
          text: string;
        }>
      ).detail;
      if (
        detail.scope === authScope(session.auth) &&
        detail.canvasId === session.canvasId &&
        detail.objectId === object.id &&
        detail.deviceId === binding.deviceId &&
        detail.terminalId === binding.terminalId
      )
        setTranscript(detail.text);
    };
    window.addEventListener("workanything-terminal-transcript", listener);
    return () =>
      window.removeEventListener("workanything-terminal-transcript", listener);
  }, [object.id, session, binding.deviceId, binding.terminalId]);
  useEffect(() => setTranscript(""), [binding.deviceId, binding.terminalId]);
  useEffect(() => {
    if (!job) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await api<{
          status: string;
          result?: Rows;
          error?: { message: string };
        }>(`${root}/jobs/${job}`, session.auth.token);
        if (!active) return;
        if (value.status === "running")
          timer = setTimeout(() => void poll(), 250);
        else {
          setJob("");
          if (value.result) setResult(value.result);
          else
            setError(
              value.error?.message ??
                (value.status === "cancelled"
                  ? "질의를 취소했습니다"
                  : "질의 실패"),
            );
        }
      } catch (error) {
        if (active) {
          setJob("");
          setError(
            error instanceof Error ? error.message : "질의 상태 확인 실패",
          );
        }
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [job, root, session]);
  const saveSnapshot = (snapshot: Record<string, unknown>) => {
    session.undoManager.stopCapturing();
    session.update(object.id, {
      data: {
        workspaceRef:
          typeof snapshot.workspaceRef === "string"
            ? snapshot.workspaceRef
            : workspaceId,
        snapshot: {
          ...snapshot,
          observedAt: new Date().toISOString(),
          hostId: capabilities?.hostId,
        },
      },
    });
    session.undoManager.stopCapturing();
  };
  const selectedTerminal = terminals.find(
    (item) => item.id === binding.terminalId,
  );
  return (
    <section className="inspector-section runtime-panel">
      <h3>
        <TerminalSquare size={14} />
        실행 호스트{" "}
        <button
          aria-label="실행 호스트 새로고침"
          onClick={() => void execute(refresh)}
        >
          <RefreshCw size={12} />
        </button>
      </h3>
      {object.kind === "database" ? (
        <RemoteDatabasePanel session={session} object={object} />
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {!capabilities ? (
        <p className="fine-print">
          {error
            ? "개인 기기 실행 서비스에 연결하지 못했습니다. 데스크톱 앱의 ‘연결 설정 → 내 기기의 개인 실행’에서 실행 환경을 연결하세요. 일반 브라우저는 운영자 서버로 대신 실행하지 않습니다."
            : "개인 기기 실행 서비스 연결 상태 확인 중"}
        </p>
      ) : !capabilities.enabled ? (
        <p className="fine-print">
          이 브라우저에 개인 기기 실행 서비스가 연결되어 있지 않습니다. 데스크톱
          앱의 ‘연결 설정 → 내 기기의 개인 실행’에서 본인의 작업 폴더와 실행
          환경을 연결하세요. 협업 서버의 작업 폴더로 대신 실행하지 않으며 문서
          편집과 공유는 계속 사용할 수 있습니다.
        </p>
      ) : (
        <>
          <p className="fine-print">
            {capabilities.os} 호스트 ·{" "}
            <code>{capabilities.hostId.slice(0, 8)}</code>
            <br />
            경로와 실행 세션은 이 호스트에만 연결되며 공유 문서에 저장하지
            않습니다.
          </p>
          <label className="field-label">
            작업 공간 ID
            <select
              aria-label="실행 작업 공간"
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.target.value)}
            >
              <option value="main">main</option>
              {workspaces
                .filter((item) => item.workspaceId !== "main")
                .map((item) => (
                  <option key={item.workspaceId}>{item.workspaceId}</option>
                ))}
            </select>
          </label>
          {admin &&
          workspaces.some((item) => item.workspaceId === workspaceId) ? (
            <div className="runtime-disconnect">
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void execute(async () => {
                    await api(
                      `${root}/workspaces/${encodeURIComponent(workspaceId)}`,
                      session.auth.token,
                      "DELETE",
                    );
                    bind({});
                    await refresh();
                  })
                }
              >
                <Unplug size={13} />
                작업 공간 연결 해제
              </button>
              <p className="fine-print">
                이 작업 공간의 터미널과 DB 연결도 종료됩니다. 문서에 고정한
                결과는 남습니다.
              </p>
            </div>
          ) : null}
          {admin ? (
            <details className="runtime-connect">
              <summary>작업 디렉터리 연결</summary>
              <label className="field-label">
                논리 ID
                <input
                  aria-label="작업 공간 논리 ID"
                  value={workspaceId}
                  onChange={(event) => setWorkspaceId(event.target.value)}
                />
              </label>
              <label className="field-label">
                호스트 경로
                <input
                  aria-label="호스트 작업 디렉터리"
                  value={localPath}
                  onChange={(event) => setLocalPath(event.target.value)}
                  placeholder="허용된 루트 내부 상대 경로"
                />
              </label>
              <button
                className="secondary"
                disabled={busy || !localPath.trim()}
                onClick={() =>
                  void execute(async () => {
                    await api(
                      `${root}/workspaces`,
                      session.auth.token,
                      "POST",
                      { workspaceId, path: localPath },
                    );
                    setLocalPath("");
                    await refresh();
                  })
                }
              >
                호스트에 연결
              </button>
            </details>
          ) : null}
          {object.kind === "terminal" ? (
            <>
              <label className="field-label">
                실행 세션
                <select
                  aria-label="터미널 세션"
                  value={binding.terminalId ?? ""}
                  onChange={(event) =>
                    bind({
                      ...binding,
                      terminalId: event.target.value || undefined,
                    })
                  }
                >
                  <option value="">세션 선택</option>
                  {terminals.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.workspaceId} · {item.status} · {item.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              {admin ? (
                <>
                  <label className="field-label">
                    셸
                    <select
                      aria-label="터미널 셸"
                      value={shell}
                      onChange={(event) => setShell(event.target.value)}
                    >
                      {capabilities.shells.map((item) => (
                        <option key={item}>{item}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="secondary"
                    disabled={
                      busy ||
                      !workspaces.some(
                        (item) => item.workspaceId === workspaceId,
                      )
                    }
                    onClick={() =>
                      void execute(async () => {
                        const value = await api<{ session: TerminalState }>(
                          `${root}/terminals`,
                          session.auth.token,
                          "POST",
                          { workspaceId, shell, cols: 80, rows: 24 },
                        );
                        bind({ ...binding, terminalId: value.session.id });
                        await refresh();
                      })
                    }
                  >
                    <Play size={13} />새 터미널 실행
                  </button>
                </>
              ) : null}
              {binding.terminalId ? (
                <>
                  <p className="fine-print">
                    입력 담당:{" "}
                    {selectedTerminal?.inputOwner ===
                    terminalActor(session.auth)
                      ? "나"
                      : (members.find(
                          (member) =>
                            (member.userId ?? member.id) ===
                            selectedTerminal?.inputOwner,
                        )?.name ??
                        selectedTerminal?.inputOwner ??
                        "상태 확인 필요")}
                  </p>
                  {admin && !session.personal ? (
                    <>
                      <label className="field-label">
                        입력 제어권 전달
                        <select
                          aria-label="터미널 입력 담당자"
                          value={controlUser}
                          onChange={(event) =>
                            setControlUser(event.target.value)
                          }
                        >
                          {members
                            .filter(
                              (member) =>
                                member.role !== "viewer" ||
                                (member.userId ?? member.id) ===
                                  session.auth.user.id,
                            )
                            .map((member) => (
                              <option
                                value={member.userId ?? member.id}
                                key={member.userId ?? member.id}
                              >
                                {member.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void execute(async () => {
                            await api(
                              `${root}/terminals/${binding.terminalId}/control`,
                              session.auth.token,
                              "POST",
                              { userId: controlUser },
                            );
                            await refresh();
                          })
                        }
                      >
                        입력 담당 지정
                      </button>
                      <label className="field-label">
                        화면 관찰 권한
                        <select
                          aria-label="터미널 관찰자"
                          value={observeUser}
                          onChange={(event) =>
                            setObserveUser(event.target.value)
                          }
                        >
                          <option value="">참여자 선택</option>
                          {members
                            .filter(
                              (member) =>
                                (member.userId ?? member.id) !==
                                session.auth.user.id,
                            )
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
                      <div className="button-row">
                        {[true, false].map((allow) => (
                          <button
                            key={String(allow)}
                            className="secondary"
                            disabled={busy || !observeUser}
                            onClick={() =>
                              void execute(async () => {
                                await api(
                                  `${root}/terminals/${binding.terminalId}/access`,
                                  session.auth.token,
                                  "POST",
                                  { userId: observeUser, allow },
                                );
                                await refresh();
                              })
                            }
                          >
                            {allow ? "터미널 관찰 허용" : "터미널 관찰 회수"}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                  <div className="button-row">
                    <button
                      className="secondary"
                      disabled={!transcript}
                      onClick={() =>
                        void execute(() => copyTranscript(transcript))
                      }
                    >
                      출력 복사
                    </button>
                    <button
                      className="secondary"
                      disabled={!session.editable || !transcript}
                      onClick={() =>
                        saveSnapshot({ type: "terminal", text: transcript })
                      }
                    >
                      <Save size={13} />
                      출력 고정
                    </button>
                    <button
                      className="secondary"
                      disabled={
                        busy ||
                        session.viewOnly ||
                        (!admin &&
                          selectedTerminal?.inputOwner !==
                            terminalActor(session.auth))
                      }
                      onClick={() =>
                        void execute(async () => {
                          await api(
                            `${root}/terminals/${binding.terminalId}`,
                            session.auth.token,
                            "DELETE",
                          );
                          await refresh();
                        })
                      }
                    >
                      <Square size={12} />
                      실행 종료
                    </button>
                  </div>
                  <button
                    className="secondary"
                    onClick={() => bind({ ...binding, terminalId: undefined })}
                  >
                    <Unplug size={13} />이 화면 연결 해제
                  </button>
                </>
              ) : null}
              <p className="fine-print">
                입력은 캔버스의 터미널을 클릭하세요. 오브젝트 삭제·undo는 실행
                부작용을 취소하지 않습니다.
              </p>
            </>
          ) : null}
          {object.kind === "database" ? (
            <>
              <label className="field-label">
                DB 연결
                <select
                  aria-label="DB 연결 선택"
                  value={binding.databaseId ?? ""}
                  onChange={(event) => {
                    bind({
                      ...binding,
                      databaseId: event.target.value || undefined,
                    });
                    setResult(null);
                    setTables([]);
                  }}
                >
                  <option value="">연결 선택</option>
                  {databases.map((item) => (
                    <option key={item.databaseId}>{item.databaseId}</option>
                  ))}
                </select>
              </label>
              {admin ? (
                <details className="runtime-connect">
                  <summary>읽기 전용 SQLite 연결</summary>
                  <label className="field-label">
                    DB 논리 ID
                    <input
                      aria-label="DB 논리 ID"
                      value={databaseId}
                      onChange={(event) => setDatabaseId(event.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    작업 공간 안의 DB 상대 경로
                    <input
                      aria-label="DB 파일 상대 경로"
                      value={databasePath}
                      onChange={(event) => setDatabasePath(event.target.value)}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={busy || !databasePath.trim()}
                    onClick={() =>
                      void execute(async () => {
                        await api(
                          `${root}/databases`,
                          session.auth.token,
                          "POST",
                          { databaseId, workspaceId, path: databasePath },
                        );
                        bind({ ...binding, databaseId });
                        setDatabasePath("");
                        await refresh();
                      })
                    }
                  >
                    DB 연결
                  </button>
                </details>
              ) : null}
              {binding.databaseId ? (
                <>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void execute(async () => {
                        const value = await api<Rows>(
                          `${root}/databases/${binding.databaseId}/schema`,
                          session.auth.token,
                        );
                        setTables(value.rows.map((row) => String(row[0])));
                        setResult(value);
                        setTable(String(value.rows[0]?.[0] ?? ""));
                      })
                    }
                  >
                    테이블·스키마 탐색
                  </button>
                  <label className="field-label">
                    테이블
                    <select
                      aria-label="DB 테이블"
                      value={table}
                      onChange={(event) => {
                        setTable(event.target.value);
                        setOffset(0);
                      }}
                    >
                      {tables.map((item) => (
                        <option key={item}>{item}</option>
                      ))}
                    </select>
                  </label>
                  <div className="property-grid">
                    <label className="field-label">
                      정렬 컬럼
                      <input
                        aria-label="정렬 컬럼"
                        value={sort}
                        onChange={(event) => setSort(event.target.value)}
                      />
                    </label>
                    <label className="field-label">
                      순서
                      <select
                        value={descending ? "desc" : "asc"}
                        onChange={(event) =>
                          setDescending(event.target.value === "desc")
                        }
                      >
                        <option value="asc">오름차순</option>
                        <option value="desc">내림차순</option>
                      </select>
                    </label>
                    <label className="field-label">
                      필터 컬럼
                      <input
                        value={filterColumn}
                        onChange={(event) =>
                          setFilterColumn(event.target.value)
                        }
                      />
                    </label>
                    <label className="field-label">
                      포함할 값
                      <input
                        value={filterValue}
                        onChange={(event) => setFilterValue(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="button-row">
                    <button
                      className="secondary"
                      disabled={busy || !table}
                      onClick={() =>
                        void execute(async () =>
                          setResult(
                            await api<Rows>(
                              `${root}/databases/${binding.databaseId}/rows`,
                              session.auth.token,
                              "POST",
                              {
                                table,
                                sort: sort || undefined,
                                descending,
                                filterColumn: filterColumn || undefined,
                                filterValue: filterValue || undefined,
                                limit: 50,
                                offset,
                              },
                            ),
                          ),
                        )
                      }
                    >
                      행 조회
                    </button>
                    <button
                      className="secondary"
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - 50))}
                    >
                      이전
                    </button>
                    <button
                      className="secondary"
                      onClick={() => setOffset(offset + 50)}
                    >
                      다음
                    </button>
                  </div>
                  <p className="fine-print">
                    페이지 {offset / 50 + 1} · 페이지 선택 뒤 행 조회를
                    실행하세요.
                  </p>
                  <label className="field-label">
                    읽기 전용 SQL
                    <textarea
                      aria-label="읽기 전용 SQL"
                      value={sql}
                      onChange={(event) => setSql(event.target.value)}
                      spellCheck={false}
                    />
                  </label>
                  <div className="button-row">
                    <button
                      className="secondary"
                      disabled={busy || !!job || !sql.trim()}
                      onClick={() =>
                        void execute(async () => {
                          const value = await api<{ jobId: string }>(
                            `${root}/databases/${binding.databaseId}/query`,
                            session.auth.token,
                            "POST",
                            { sql, params: [], limit: 100, timeoutMs: 5000 },
                          );
                          setJob(value.jobId);
                        })
                      }
                    >
                      <Play size={13} />
                      질의 실행
                    </button>
                    <button
                      className="secondary"
                      disabled={!job}
                      onClick={() =>
                        void execute(async () => {
                          await api(
                            `${root}/jobs/${job}`,
                            session.auth.token,
                            "DELETE",
                          );
                        })
                      }
                    >
                      질의 취소
                    </button>
                  </div>
                  {job ? <p className="fine-print">질의 실행 중…</p> : null}
                  {result ? (
                    <>
                      <DataTable result={result} />
                      <button
                        className="secondary"
                        disabled={!session.editable}
                        onClick={() =>
                          saveSnapshot({
                            type: "database",
                            databaseRef: binding.databaseId,
                            table,
                            sort,
                            descending,
                            filterColumn,
                            filterValue,
                            ...result,
                          })
                        }
                      >
                        <Save size={13} />이 결과를 문서에 고정
                      </button>
                    </>
                  ) : null}
                  {admin && !session.personal ? (
                    <details className="runtime-connect">
                      <summary>DB 접근 권한</summary>
                      <label className="field-label">
                        참여자
                        <select
                          aria-label="DB 권한 대상"
                          value={controlUser}
                          onChange={(event) =>
                            setControlUser(event.target.value)
                          }
                        >
                          {members.map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="button-row">
                        <button
                          className="secondary"
                          onClick={() =>
                            void execute(async () => {
                              await api(
                                `${root}/databases/${binding.databaseId}/access`,
                                session.auth.token,
                                "POST",
                                { userId: controlUser, allow: true },
                              );
                            })
                          }
                        >
                          조회 허용
                        </button>
                        <button
                          className="secondary"
                          onClick={() =>
                            void execute(async () => {
                              await api(
                                `${root}/databases/${binding.databaseId}/access`,
                                session.auth.token,
                                "POST",
                                { userId: controlUser, allow: false },
                              );
                            })
                          }
                        >
                          조회 회수
                        </button>
                      </div>
                    </details>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {["git", "workspace"].includes(object.kind) ? (
            <>
              <label className="field-label">
                Git 보기
                <select
                  aria-label="Git 보기"
                  value={gitView}
                  onChange={(event) => setGitView(event.target.value)}
                >
                  <option value="log">커밋 이력</option>
                  <option value="branches">브랜치</option>
                  <option value="status">작업 상태</option>
                  <option value="diff">커밋 간 diff</option>
                </select>
              </label>
              {gitView === "diff" ? (
                <>
                  <label className="field-label">
                    기준 commit hash
                    <input
                      aria-label="diff 기준 커밋"
                      value={gitBase}
                      onChange={(event) => setGitBase(event.target.value)}
                      placeholder="전체 또는 7자 이상 hash"
                    />
                  </label>
                  <label className="field-label">
                    대상 commit hash
                    <input
                      aria-label="diff 대상 커밋"
                      value={gitHead}
                      onChange={(event) => setGitHead(event.target.value)}
                    />
                  </label>
                </>
              ) : null}
              <button
                className="secondary"
                disabled={
                  busy ||
                  !workspaces.some((item) => item.workspaceId === workspaceId)
                }
                onClick={() =>
                  void execute(async () => {
                    const query = new URLSearchParams({
                      view: gitView,
                      ...(gitView === "diff"
                        ? { base: gitBase, head: gitHead }
                        : {}),
                    });
                    const value = await api<GitResult>(
                      `${root}/git/${encodeURIComponent(workspaceId)}?${query}`,
                      session.auth.token,
                    );
                    setGitResult({ ...value, workspaceRef: workspaceId });
                  })
                }
              >
                <GitBranch size={13} />
                Git 조회
              </button>
              {gitOutput ? (
                <>
                  <p className="fine-print">
                    조회한 {gitResult!.view} ·{" "}
                    {new Date(
                      gitResult!.capturedAtUnixSeconds * 1000,
                    ).toLocaleString("ko")}
                    <br />
                    기준 {gitResult!.base ?? "해당 없음"}
                    <br />
                    대상 {gitResult!.head ?? "commit 없음"}
                    {gitResult!.truncated ? " · 결과 일부만 표시" : ""}
                  </p>
                  <pre className="runtime-output inspector-runtime-output">
                    {gitOutput}
                  </pre>
                  <button
                    className="secondary"
                    disabled={!session.editable}
                    onClick={() => {
                      const { output, ...metadata } = gitResult!;
                      saveSnapshot({
                        type: "git",
                        ...metadata,
                        text: output,
                      });
                    }}
                  >
                    <Save size={13} />이 결과를 문서에 고정
                  </button>
                </>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
