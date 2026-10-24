import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  lazy,
  Suspense,
} from "react";
import { EditorActivity } from "./EditorActivity";
import type { CanvasObject, DocumentSession } from "./document";
import {
  createIdeSnapshot,
  createIdeView,
  ideDigest,
  readIdeProject,
  readIdeView,
  type IdeSnapshot,
} from "./canvasIde";
import { readAsset } from "./assetSource";
import { api, authScope } from "./api";
import { downloadFile, uploadAsset } from "./importExport";
import { archiveIdeSnapshot } from "./canvasIdeRunArchive";
import {
  ideDiagnosticLocation,
  type IdeDiagnostic,
} from "./canvasIdeDiagnostics";
import "./canvas-ide.css";
import type { IdeStylePick } from "./CanvasIdeCssInspector";
import type { ideCssPickRules } from "./canvasIdeCssSource";

type Run = {
  id: string;
  snapshotId: string;
  url: string;
  expiresAt: number;
  nonce: string;
  snapshot: IdeSnapshot;
  binaries: Map<string, Uint8Array>;
  execution: "browser" | "device";
  host: { origin: string; token: string };
  nativeId?: string;
};
const DeviceBrowserSurface = lazy(() =>
  import("./BrowserPanel").then((module) => ({
    default: module.BrowserContent,
  })),
);
const CssInspector = lazy(() => import("./CanvasIdeCssInspector"));
const Debugger = lazy(() => import("./CanvasIdeDebugger"));
async function disposeRun(
  session: DocumentSession,
  objectId: string,
  run: Run,
) {
  await Promise.allSettled([
    hostCall(run.host.origin, run.host.token, `/runs/${run.id}`, "DELETE"),
    ...(run.nativeId
      ? [
          import("./BrowserPanel").then((module) =>
            module.stopIdeSnapshotBrowser(session, objectId, run.nativeId!),
          ),
        ]
      : []),
  ]);
}
type Diagnostic = IdeDiagnostic & {
  sourceSnapshot?: IdeSnapshot;
  sourceSnapshotId?: string;
};
const runningViews = new Set<string>();
const configKey = "workanything.ide-host.v1";
const readConfig = (scope: string) => {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(`${configKey}.${scope}`) ?? "{}",
    );
    return {
      origin:
        typeof value.origin === "string"
          ? value.origin
          : "http://localhost:4792",
      token: typeof value.token === "string" ? value.token : "",
    };
  } catch {
    return { origin: "http://localhost:4792", token: "" };
  }
};
function validateOrigin(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "localhost" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    location.hostname !== "127.0.0.1"
  )
    throw Error(
      "정적 실행은 앱 127.0.0.1과 실행 localhost의 분리된 호스트를 사용합니다.",
    );
  return url.origin;
}
async function hostCall(
  origin: string,
  token: string,
  path: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch(validateOrigin(origin) + path, {
    method,
    signal,
    credentials: "omit",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(
      Error(value.error ?? `실행 호스트 오류 ${response.status}`),
      { diagnostics: value.diagnostics },
    );
  return value;
}
async function runtimeSnapshot(
  snapshot: IdeSnapshot,
  session: DocumentSession,
  signal: AbortSignal,
) {
  const files = await Promise.all(
    snapshot.files.map(async (file) => {
      if (file.encoding !== "binary") return file;
      if (!file.assetRef) throw Error(`자산 참조가 없습니다: ${file.path}`);
      const blob = await readAsset(file.assetRef, session.auth.token, signal);
      if (blob.size > 1_000_000)
        throw Error(`자산은 최대 1,000,000바이트입니다: ${file.path}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return {
        ...file,
        base64: btoa(binary),
        bytesDigest: await ideDigest(bytes),
      };
    }),
  );
  return { ...snapshot, files };
}

export default function CanvasIdeRuntime({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const active = useContext(EditorActivity);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const view = readIdeView(object);
  const projectObject = state.objects.find(
    (item) => item.id === view?.projectId,
  );
  const project = readIdeProject(projectObject);
  const entry = project?.entries[view?.targetId ?? ""];
  const [config, setConfig] = useState(() =>
    readConfig(authScope(session.auth)),
  );
  const [phase, setPhase] = useState("중지됨");
  const [execution, setExecution] = useState<"browser" | "device">("browser");
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [watch, setWatch] = useState(false);
  const [networkAllowed, setNetworkAllowed] = useState(false);
  const [input, setInput] = useState(false);
  const [error, setError] = useState("");
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [capture, setCapture] = useState<{
    dataUrl: string;
    snapshotId: string;
    snapshot: IdeSnapshot;
    binaries: Map<string, Uint8Array>;
    kind: "canvas" | "viewport";
  } | null>(null);
  const [stale, setStale] = useState(false);
  const [stylePick, setStylePick] = useState<IdeStylePick | null>(null);
  const [cssPicking, setCssPicking] = useState(false);
  const [cssOpen, setCssOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const cssRequest = useRef<{ id: string; runId: string } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const inputButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const identity = useRef(crypto.randomUUID());
  const generation = useRef(0);
  const runHasError = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const current = useRef(run);
  current.current = run;
  const starting = useRef(false);
  const provisional = useRef<Run | null>(null);
  const desktopHidden = useRef(false);
  const cancelCssPick = () => {
    if (cssRequest.current) setInput(false);
    cssRequest.current = null;
    setCssPicking(false);
    const source = current.current;
    if (source?.execution === "browser")
      frame.current?.contentWindow?.postMessage(
        {
          channel: "workanything.ide.v1",
          nonce: source.nonce,
          type: "cancel-css-pick",
        },
        "*",
      );
  };
  const stop = (reason = "중지됨") => {
    cancelCssPick();
    setStylePick(null);
    generation.current++;
    pending.current?.abort();
    pending.current = null;
    const previous = current.current;
    current.current = null;
    runningViews.delete(identity.current);
    setRun(null);
    setWatch(false);
    setInput(false);
    const tasks: Promise<unknown>[] = [];
    if (previous) tasks.push(disposeRun(session, object.id, previous));
    if (provisional.current)
      tasks.push(disposeRun(session, object.id, provisional.current));
    const stoppedGeneration = generation.current;
    setPhase(
      tasks.length || starting.current ? `${reason} · 실행 정리 중` : reason,
    );
    void Promise.allSettled(tasks).then(() => {
      if (generation.current === stoppedGeneration && !starting.current)
        setPhase(reason);
    });
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    const bridge = (
      globalThis as unknown as {
        workanythingPersonal?: {
          onWindowVisibility?: (
            listener: (hidden: boolean) => void,
          ) => () => void;
        };
      }
    ).workanythingPersonal;
    return bridge?.onWindowVisibility?.((hidden) => {
      desktopHidden.current = hidden;
      if (hidden) stopRef.current("앱 숨김 · 중지됨");
    });
  }, []);
  const launch = async (automatic = false) => {
    if (starting.current) return;
    if (
      !active ||
      !session.editable ||
      !view ||
      !entry ||
      !networkAllowed ||
      desktopHidden.current
    )
      return;
    const nextGeneration = ++generation.current;
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    starting.current = true;
    setBusy(true);
    let preparedRun: Run | null = null;
    let candidate: IdeSnapshot | undefined;
    let committed = false;
    try {
      if (!runningViews.has(identity.current) && runningViews.size >= 2)
        throw Error(
          "한 창에서는 최대 두 실행을 사용할 수 있습니다. 다른 실행을 먼저 중지하세요.",
        );
      if (config.token.length < 32)
        throw Error(
          "운영자가 설정한 32자 이상의 실행 호스트 연결 키를 입력하세요.",
        );
      validateOrigin(config.origin);
      runningViews.add(identity.current);
      sessionStorage.setItem(
        `${configKey}.${authScope(session.auth)}`,
        JSON.stringify(config),
      );
      setPhase("snapshot 준비 중");
      setError("");
      setDiagnostics([]);
      await session.flushLocal();
      if (session.snapshot().pending > 0)
        throw Error("팀 서버가 변경을 저장한 뒤 다시 실행하세요.");
      const snapshot = await createIdeSnapshot(
        session,
        view.projectId,
        entry.id,
      );
      candidate = snapshot;
      if (automatic && current.current?.snapshotId === snapshot.id) {
        setPhase("실행 중");
        return;
      }
      const payload = await runtimeSnapshot(
        snapshot,
        session,
        controller.signal,
      );
      if (nextGeneration !== generation.current) return;
      setPhase("소스 검사 중");
      const nonce = crypto.randomUUID();
      const prepared = await hostCall(
        config.origin,
        config.token,
        "/runs",
        "POST",
        { snapshot: payload, nonce },
        controller.signal,
      );
      if (nextGeneration !== generation.current || !session.editable) {
        void hostCall(
          config.origin,
          config.token,
          `/runs/${prepared.id}`,
          "DELETE",
        ).catch(() => {});
        return;
      }
      const previous = current.current;
      cancelCssPick();
      setStylePick(null);
      const binaries = new Map<string, Uint8Array>();
      for (const file of payload.files) {
        if (
          file.encoding === "binary" &&
          file.assetRef &&
          "base64" in file &&
          typeof file.base64 === "string"
        )
          binaries.set(
            file.assetRef,
            Uint8Array.from(atob(file.base64), (value) => value.charCodeAt(0)),
          );
      }
      const next = {
        ...prepared,
        nonce,
        snapshot,
        binaries,
        execution,
        host: { ...config },
      } as Run;
      preparedRun = next;
      provisional.current = next;
      if (execution === "device") {
        setPhase("기기 화면 연결 중");
        const bounds = root.current
          ?.querySelector(".ide-runtime-frame")
          ?.getBoundingClientRect();
        const module = await import("./BrowserPanel");
        next.nativeId = await module.startIdeSnapshotBrowser(
          session,
          object.id,
          next.url,
          snapshot,
          {
            signal: controller.signal,
            width: Math.min(
              1920,
              Math.max(240, Math.round(bounds?.width ?? 720)),
            ),
            height: Math.min(
              1440,
              Math.max(200, Math.round(bounds?.height ?? 460)),
            ),
          },
        );
      }
      if (
        nextGeneration !== generation.current ||
        controller.signal.aborted ||
        !session.editable
      )
        return;
      runHasError.current = false;
      current.current = next;
      setRun(next);
      committed = true;
      provisional.current = null;
      setInput(false);
      setStale(false);
      setLogs([]);
      setPhase("화면 로딩 중");
      if (previous) void disposeRun(session, object.id, previous);
    } catch (failure) {
      if (nextGeneration !== generation.current || controller.signal.aborted)
        return;
      const detail = failure as Error & { diagnostics?: Diagnostic[] };
      setError(detail.message);
      setDiagnostics(
        (Array.isArray(detail.diagnostics) ? detail.diagnostics : [])
          .slice(-50)
          .filter((diagnostic) => typeof diagnostic?.message === "string")
          .map((diagnostic) => ({
            ...(candidate
              ? ideDiagnosticLocation(diagnostic, candidate)
              : diagnostic),
            sourceSnapshot: candidate,
            sourceSnapshotId: candidate?.id,
          })),
      );
      setPhase(current.current ? "이전 snapshot 실행 중" : "실패");
      if (!current.current) runningViews.delete(identity.current);
      setStale(Boolean(current.current));
    } finally {
      if (preparedRun && !committed)
        await disposeRun(session, object.id, preparedRun);
      if (provisional.current === preparedRun) provisional.current = null;
      starting.current = false;
      setBusy(false);
      if (nextGeneration !== generation.current)
        setPhase((value) => value.replace(" · 실행 정리 중", ""));
      if (pending.current === controller) pending.current = null;
    }
  };
  const launchRef = useRef(launch);
  launchRef.current = launch;
  const targetBinding = JSON.stringify([
    view?.projectId,
    view?.targetId,
    entry?.fileId,
    entry?.profileId,
  ]);
  const previousBinding = useRef(targetBinding);
  useEffect(() => {
    if (previousBinding.current === targetBinding) return;
    previousBinding.current = targetBinding;
    setNetworkAllowed(false);
    stopRef.current("실행 대상 변경 · 중지됨");
  }, [targetBinding]);
  useEffect(
    () => () => {
      stopRef.current();
    },
    [],
  );
  useEffect(() => {
    if (!active || !session.editable || !entry || document.hidden)
      stopRef.current(
        !session.editable ? "권한 변경으로 중지됨" : "비활성 보기 · 중지됨",
      );
  }, [
    active,
    session.editable,
    state.role,
    state.connection,
    entry?.fileId,
    view?.targetId,
  ]);
  useEffect(() => {
    const listener = () => {
      if (document.hidden) stopRef.current("앱 숨김 · 중지됨");
    };
    document.addEventListener("visibilitychange", listener);
    const observer = new IntersectionObserver(([observation]) => {
      if (!observation.isIntersecting && current.current)
        stopRef.current("화면 밖 보기 · 중지됨");
    });
    if (root.current) observer.observe(root.current);
    return () => {
      document.removeEventListener("visibilitychange", listener);
      observer.disconnect();
    };
  }, []);
  useEffect(() => {
    const source = current.current;
    if (!source || !view) return;
    let valid = true;
    void createIdeSnapshot(session, view.projectId, view.targetId)
      .then((value) => {
        if (valid && current.current === source)
          setStale(source.snapshotId !== value.id);
      })
      .catch(() => {
        if (valid) setStale(true);
      });
    return () => {
      valid = false;
    };
  }, [state.objects, run?.id, view?.projectId, view?.targetId]);
  useEffect(() => {
    if (!watch || !run || !active || !state.localStored || state.pending > 0)
      return;
    const timer = setTimeout(() => {
      void launchRef.current(true);
    }, 400);
    return () => clearTimeout(timer);
  }, [watch, state.objects, state.localStored, state.pending, active]);
  useEffect(() => {
    if (!run) return;
    const timer = setInterval(() => {
      void hostCall(
        run.host.origin,
        run.host.token,
        `/runs/${run.id}`,
        "PATCH",
      ).catch(() => stopRef.current("호스트 연결 해제 · 중지됨"));
    }, 30_000);
    return () => clearInterval(timer);
  }, [run?.id]);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      const source = current.current,
        message = event.data;
      if (
        !source ||
        source.execution !== "browser" ||
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        message?.channel !== "workanything.ide.v1" ||
        message.nonce !== source.nonce ||
        message.runId !== source.id ||
        message.snapshotId !== source.snapshotId
      )
        return;
      if (message.type === "ready" && !runHasError.current) setPhase("실행 중");
      if (message.type === "escape") {
        cancelCssPick();
        setInput(false);
        inputButton.current?.focus();
      }
      if (
        message.type === "style-pick" &&
        cssRequest.current?.id === message.requestId &&
        cssRequest.current?.runId === source.id
      ) {
        const computed = message.computed,
          element = message.element;
        const valid =
          Array.isArray(message.matched) &&
          message.matched.length <= 500 &&
          message.matched.every(
            (id: unknown) => typeof id === "string" && id.length <= 256,
          ) &&
          computed &&
          typeof computed === "object" &&
          !Array.isArray(computed) &&
          Object.keys(computed).length <= 200 &&
          Object.entries(computed).every(
            ([key, value]) =>
              key.length <= 128 &&
              typeof value === "string" &&
              value.length <= 2000,
          ) &&
          element &&
          typeof element === "object" &&
          typeof element.tag === "string" &&
          /^[a-z][a-z0-9:-]{0,63}$/.test(element.tag) &&
          typeof element.id === "string" &&
          element.id.length <= 256 &&
          typeof element.classes === "string" &&
          element.classes.length <= 256;
        cssRequest.current = null;
        setCssPicking(false);
        setInput(false);
        if (valid)
          setStylePick({
            requestId: message.requestId,
            matched: [...message.matched],
            computed: Object.fromEntries(Object.entries(computed)) as Record<
              string,
              string
            >,
            element: {
              tag: element.tag,
              id: element.id,
              classes: element.classes,
            },
          });
        else
          setError(
            "CSS 선택 결과의 형식·크기 제한을 확인하세요. 원문은 변경하지 않았습니다.",
          );
      }
      if (
        message.type === "diagnostic" &&
        typeof message.message === "string"
      ) {
        runHasError.current = true;
        setDiagnostics((values) => [
          ...values.slice(-49),
          {
            ...ideDiagnosticLocation(
              {
                message: message.message.slice(0, 2000),
                path:
                  typeof message.path === "string" ? message.path : undefined,
                line: Number(message.line) || 0,
                column: Number(message.column) || 0,
              },
              source.snapshot,
            ),
            sourceSnapshot: source.snapshot,
            sourceSnapshotId: source.snapshotId,
          },
        ]);
        setPhase("실행 오류");
      }
      if (message.type === "log" && typeof message.message === "string")
        setLogs((values) => [
          ...values.slice(-99),
          `${message.level}: ${message.message.slice(0, 2000)}`,
        ]);
      if (
        message.type === "capture" &&
        typeof message.dataUrl === "string" &&
        message.dataUrl.startsWith("data:image/png;base64,") &&
        message.dataUrl.length <= 2_800_000
      )
        setCapture({
          dataUrl: message.dataUrl,
          snapshotId: source.snapshotId,
          snapshot: source.snapshot,
          binaries: source.binaries,
          kind: "canvas",
        });
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);
  const reveal = (diagnostic: Diagnostic) => {
    const snapshot = diagnostic.sourceSnapshot;
    const file = snapshot?.files.find(
      (value) =>
        value.path === diagnostic.path &&
        value.encoding === "utf-8" &&
        typeof value.text === "string",
    );
    if (!file || !snapshot || diagnostic.sourceSnapshotId !== snapshot.id)
      return;
    const target = createIdeView(
      snapshot.projectId,
      file.id,
      "code",
      `${file.path}:${diagnostic.line ?? 1}`,
    );
    target.x = object.x + object.width + 32;
    target.y = object.y;
    session.add(target);
    setTimeout(
      () =>
        window.dispatchEvent(
          new CustomEvent("workanything:ide-location", {
            detail: {
              fileId: file.id,
              viewId: target.id,
              sourceText: file.text,
              sourceSnapshotId: snapshot.id,
              line: diagnostic.line ?? 1,
              column: diagnostic.column ?? 1,
            },
          }),
        ),
      100,
    );
  };
  const captureArchive = async () => {
    if (!capture) throw Error("보존할 캡처가 없습니다.");
    return archiveIdeSnapshot(capture.snapshot, async (ref) => {
      const bytes = capture.binaries.get(ref);
      if (!bytes)
        throw Error(
          "당시 실행의 자산 바이트가 없습니다. 원본을 다시 실행한 뒤 캡처하세요.",
        );
      return bytes;
    });
  };
  return (
    <div
      className="ide-runtime"
      ref={root}
      onPointerDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-ide-canvas-drag="true"]')
        )
          return;
        event.stopPropagation();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="ide-runtime-controls">
        <strong>{entry?.id ?? "entry를 찾을 수 없습니다"}</strong>
        <button
          disabled={
            !session.editable || !active || !entry || !networkAllowed || busy
          }
          onClick={() => void launch()}
        >
          실행
        </button>
        <button disabled={!run && !pending.current} onClick={() => stop()}>
          중지
        </button>
        <button
          ref={inputButton}
          disabled={!run}
          aria-pressed={input}
          onClick={() => {
            setInput(!input);
            if (!input && run?.execution === "browser") frame.current?.focus();
          }}
        >
          입력 {input ? "사용 중 · Esc로 돌아가기" : "시작"}
        </button>
        <button
          disabled={!run}
          onClick={async () => {
            const source = current.current;
            if (!source) return;
            if (source.nativeId) {
              try {
                const module = await import("./BrowserPanel");
                const dataUrl = await module.captureIdeSnapshotBrowser(
                  session,
                  object.id,
                  source.nativeId,
                  source.snapshotId,
                );
                setCapture({
                  dataUrl,
                  snapshotId: source.snapshotId,
                  snapshot: source.snapshot,
                  binaries: source.binaries,
                  kind: "viewport",
                });
              } catch (failure) {
                setError(
                  failure instanceof Error
                    ? failure.message
                    : "기기 화면 캡처 실패",
                );
              }
              return;
            }
            frame.current?.contentWindow?.postMessage(
              {
                channel: "workanything.ide.v1",
                nonce: run?.nonce,
                type: "capture",
              },
              "*",
            );
          }}
        >
          {run?.execution === "device" ? "화면 캡처" : "canvas 캡처"}
        </button>
        <label>
          <input
            type="checkbox"
            checked={watch}
            disabled={!run}
            onChange={(event) => setWatch(event.target.checked)}
          />
          저장 후 다시 실행
        </label>
      </div>
      <p role="status">
        {phase}
        {stale ? " · 소스가 바뀐 이전 화면" : ""}
        {run
          ? ` · ${run.snapshotId.slice(0, 16)} · web-static v1`
          : " · 실행은 사용자가 시작합니다"}
      </p>
      {!run ? (
        <details open className="ide-host-settings">
          <summary>실행 호스트 연결</summary>
          <p>
            정적 HTML/CSS/JS · 상대 파일·자산. 운영자가{" "}
            <code>task ide:host</code>로 실행한 호스트를 연결하세요. 연결 키는
            이 창의 세션에만 보관합니다.
          </p>
          <label>
            실행 위치
            <select
              aria-label="IDE 실행 위치"
              value={execution}
              disabled={busy}
              onChange={(event) =>
                setExecution(event.target.value as "browser" | "device")
              }
            >
              <option value="browser">브라우저</option>
              <option value="device">내 기기 · HTTP 자원 필터</option>
            </select>
          </label>
          <label>
            호스트 주소
            <input
              value={config.origin}
              disabled={busy}
              onChange={(event) =>
                setConfig({ ...config, origin: event.target.value })
              }
            />
          </label>
          <label>
            연결 키
            <input
              type="password"
              autoComplete="off"
              value={config.token}
              disabled={busy}
              onChange={(event) =>
                setConfig({ ...config, token: event.target.value })
              }
            />
          </label>
          <p>
            중지·비활성·화면 밖 이동은 실행 상태를 초기화합니다. 파일과 저장은
            유지됩니다. worker·기기 파일·패키지 설치는 이 프로필에서 지원하지
            않습니다.
          </p>
          <label>
            <input
              type="checkbox"
              checked={networkAllowed}
              onChange={(event) => setNetworkAllowed(event.target.checked)}
            />
            프로젝트 코드의 외부 이동·네트워크 요청 허용
          </label>
          <p>
            {execution === "browser"
              ? "브라우저 실행은 iframe 자체의 외부 주소 이동을 차단하지 못합니다. 신뢰하는 소스에만 실행을 허용하세요."
              : "내 기기는 같은 snapshot의 HTTP 자원만 허용합니다. WebRTC 등 다른 네트워크는 필터 범위 밖입니다. 내 기기 실행 승인과 운영자 origin 설정이 필요합니다. 화면은 최대 2fps이며 키 누르기 유지와 JS 진단 전송은 지원하지 않습니다."}
          </p>
        </details>
      ) : null}
      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : null}
      <div className={`ide-runtime-frame${input ? " input-active" : ""}`}>
        {run?.nativeId ? (
          <Suspense
            fallback={
              <div className="ide-runtime-empty">기기 화면 연결 중…</div>
            }
          >
            <DeviceBrowserSurface
              key={run.nativeId}
              object={object}
              session={session}
              snapshotSurface
              expectedSessionId={run.nativeId}
              expectedSnapshotId={run.snapshotId}
              inputActive={input}
              readOnly={!session.editable}
              onFrame={(source) => {
                if (
                  current.current?.nativeId === source.sessionId &&
                  current.current.snapshotId === source.snapshotId &&
                  !starting.current &&
                  !runHasError.current
                )
                  setPhase("기기 화면 표시 중");
              }}
              onEscape={() => {
                setInput(false);
                inputButton.current?.focus();
              }}
              onFailure={(message) => {
                if (
                  starting.current ||
                  current.current?.nativeId !== run.nativeId
                )
                  return;
                setError(message);
                stopRef.current("기기 연결 해제 · 중지됨");
              }}
            />
          </Suspense>
        ) : run ? (
          <iframe
            key={run.id}
            ref={frame}
            title={`${entry?.id ?? "프로젝트"} 실행 화면`}
            src={run.url}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            tabIndex={input ? 0 : -1}
            allow="camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; autoplay 'none'; clipboard-read 'none'; clipboard-write 'none'"
          />
        ) : (
          <div className="ide-runtime-empty">
            실행을 시작하면 이 snapshot의 화면이 열립니다.
          </div>
        )}
        {run && !run.nativeId && !input ? (
          <div
            className="ide-input-cover"
            aria-hidden="true"
            data-ide-canvas-drag="true"
          />
        ) : null}
      </div>
      {diagnostics.length ? (
        <ul className="ide-diagnostics" style={{ flexShrink: 0 }}>
          {diagnostics.map((diagnostic, index) => (
            <li key={index}>
              <button
                disabled={
                  !session.editable ||
                  !diagnostic.sourceSnapshot ||
                  !diagnostic.sourceSnapshot.files.some(
                    (file) =>
                      file.path === diagnostic.path &&
                      file.encoding === "utf-8" &&
                      typeof file.text === "string",
                  )
                }
                onClick={() => reveal(diagnostic)}
              >
                {diagnostic.path
                  ? `${diagnostic.path}:${diagnostic.line ?? 0}:${diagnostic.column ?? 0} · `
                  : ""}
                {diagnostic.message}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {logs.length ? (
        <details>
          <summary>실행 로그 · {logs.length}</summary>
          <pre>{logs.join("\n")}</pre>
        </details>
      ) : null}
      {run?.nativeId ? (
        <section>
          <button
            aria-expanded={debugOpen}
            onClick={() => setDebugOpen(!debugOpen)}
          >
            JavaScript 디버거
          </button>
          {debugOpen ? (
            <Suspense fallback={<p>디버거 준비 중…</p>}>
              <Debugger
                key={run.id}
                session={session}
                viewId={object.id}
                nativeId={run.nativeId}
                snapshot={run.snapshot}
                onPaused={(paused) => {
                  if (paused) setInput(false);
                }}
                onSource={(fileId, line, column, source) => {
                  const file = current.current?.snapshot.files.find(
                    (file) => file.id === fileId,
                  );
                  if (file?.text === source)
                    reveal({
                      message: "디버거 소스",
                      path: file.path,
                      line,
                      column,
                      sourceSnapshot: current.current?.snapshot,
                      sourceSnapshotId: current.current?.snapshotId,
                    });
                }}
              />
            </Suspense>
          ) : null}
        </section>
      ) : null}
      {run?.execution === "browser" ? (
        <section>
          <button
            aria-expanded={cssOpen}
            onClick={() => {
              if (cssOpen) cancelCssPick();
              setCssOpen(!cssOpen);
            }}
          >
            CSS 소스 속성
          </button>
          {cssOpen ? (
            <Suspense fallback={<p>CSS 원문 준비 중…</p>}>
              <CssInspector
                key={run.id}
                session={session}
                viewId={object.id}
                snapshot={run.snapshot}
                pick={stylePick}
                picking={cssPicking}
                onPick={(rules: ReturnType<typeof ideCssPickRules>) => {
                  const source = current.current;
                  if (!source || source.execution !== "browser") return;
                  const id = crypto.randomUUID();
                  cssRequest.current = { id, runId: source.id };
                  setStylePick(null);
                  setCssPicking(true);
                  setInput(true);
                  frame.current?.focus();
                  frame.current?.contentWindow?.postMessage(
                    {
                      channel: "workanything.ide.v1",
                      nonce: source.nonce,
                      type: "pick-css",
                      rules,
                      requestId: id,
                    },
                    "*",
                  );
                }}
                onCancel={() => {
                  cancelCssPick();
                  setInput(false);
                  inputButton.current?.focus();
                }}
                onSource={(fileId, line, source) => {
                  const file = current.current?.snapshot.files.find(
                    (file) => file.id === fileId,
                  );
                  if (!file || file.text !== source) {
                    setError(
                      "이전 CSS 위치입니다. 현재 실행의 원문을 확인하세요.",
                    );
                    return;
                  }
                  reveal({
                    message: "CSS 소스",
                    path: file.path,
                    line,
                    column: 1,
                    sourceSnapshot: current.current?.snapshot,
                    sourceSnapshotId: current.current?.snapshotId,
                  });
                }}
              />
            </Suspense>
          ) : null}
        </section>
      ) : run?.execution === "device" ? (
        <p>CSS 요소 선택은 브라우저 실행에서 사용하세요.</p>
      ) : null}
      {capture ? (
        <figure>
          <figcaption>
            고정 결과 · {capture.snapshotId.slice(0, 16)}{" "}
            <button
              onClick={async () => {
                try {
                  const bytes = await captureArchive();
                  downloadFile(
                    new Uint8Array(bytes).buffer,
                    `ide-source-${capture.snapshotId.slice(0, 12)}.zip`,
                    "application/zip",
                  );
                } catch (failure) {
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "실행 원본 내보내기 실패",
                  );
                }
              }}
            >
              당시 소스 ZIP 저장
            </button>
            <button
              disabled={!session.editable}
              onClick={async () => {
                try {
                  const blob = await (await fetch(capture.dataUrl)).blob();
                  const archive = await captureArchive();
                  const owner = session.personal
                    ? ""
                    : (
                        await api<{ projectId: string }>(
                          `/canvases/${session.canvasId}`,
                          session.auth.token,
                        )
                      ).projectId;
                  const ref = await uploadAsset(blob, "ide-result.png", {
                    session,
                    projectId: owner,
                    title: "IDE 실행 고정 결과",
                  });
                  const archiveRef = await uploadAsset(
                    new Blob([new Uint8Array(archive)], {
                      type: "application/zip",
                    }),
                    "ide-source.zip",
                    { session, projectId: owner, title: "IDE 당시 실행 원본" },
                  );
                  session.add({
                    ...object,
                    id: crypto.randomUUID(),
                    kind: "image",
                    title: "IDE 실행 고정 결과",
                    text: "",
                    x: object.x + 30,
                    y: object.y + object.height + 30,
                    data: {
                      url: ref,
                      ideResult: {
                        namespace: "workanything.ide-result.v1",
                        archiveVersion: 1,
                        archiveRef,
                        snapshotId: capture.snapshotId,
                        projectId: capture.snapshot.projectId,
                        entryId: capture.snapshot.entryId,
                        profileId: capture.snapshot.profileId,
                      },
                    },
                  });
                } catch (failure) {
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "결과 보존 실패",
                  );
                }
              }}
            >
              캔버스에 결과 남기기
            </button>
          </figcaption>
          <img
            alt={`고정 ${capture.kind === "viewport" ? "기기 화면" : "canvas"} 캡처 · snapshot ${capture.snapshotId}`}
            src={capture.dataUrl}
          />
        </figure>
      ) : null}
    </div>
  );
}
