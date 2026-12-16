import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { EditorActivity } from "./EditorActivity";
import { CollaborativeText } from "./content";
import { Camera, Play, Square, Minimize2, RefreshCw } from "lucide-react";
import reactRuntime, { notices } from "virtual:wa-html-react-runtime";
import { htmlManifest, needsReactFrame } from "./ade/live/htmlManifest";
import { attachHtml, htmlClient } from "./ade/live/htmlChannels";
import { exitFocus, focused, enterFocus } from "./ade/focus";
import { IntelligenceSurface } from "./IntelligenceSurface";
import { captureScript } from "./htmlCaptureLibrary";
import { useAssetSource } from "./useAssetSource";
import {
  automaticHtmlPreview,
  subscribeAutomaticHtmlPreview,
  queueAutomaticHtmlPreview,
  cancelAutomaticHtmlPreview,
  finishAutomaticHtmlPreview,
  saveAutomaticHtmlPreview,
  type AutomaticHtmlPreview,
} from "./htmlAutoPreview";
import {
  finishHtmlPreview,
  htmlPreviewDocument,
  consumeHtmlTemplateStart,
  htmlRunSnapshot,
  htmlSourceHash,
  readHtmlPreview,
  requestHtmlPreview,
  saveHtmlPreview,
  startHtmlRun,
  stopHtmlRun,
  subscribeHtmlRun,
  updateHtmlRun,
} from "./htmlPreview";
import "./html-object.css";

const htmlSurfaces = new WeakMap<DocumentSession, Map<string, HTMLElement>>();

function libraries(source: string) {
  return needsReactFrame(source)
    ? captureScript +
        "\n;/* " +
        notices.replaceAll("*/", "* /") +
        " */\n" +
        reactRuntime
    : captureScript;
}
export function useHtmlRun(session: DocumentSession, id: string) {
  return useSyncExternalStore(
    (listener) => subscribeHtmlRun(session, id, listener),
    () => htmlRunSnapshot(session, id),
  );
}

function useAutomaticPreview(session: DocumentSession, id: string) {
  return useSyncExternalStore(
    (listener) => subscribeAutomaticHtmlPreview(session, id, listener),
    () => automaticHtmlPreview(session, id),
  );
}

/** A disposable renderer never takes input or replaces the user's live game. */
function AutomaticPreviewFrame({
  session,
  id,
  job,
}: {
  session: DocumentSession;
  id: string;
  job: AutomaticHtmlPreview;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const captureTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const source = useMemo(
    () => htmlPreviewDocument(job.source, job.nonce, libraries(job.source)),
    [job],
  );
  useEffect(() => {
    let received = false;
    const finish = (error = "") =>
      finishAutomaticHtmlPreview(session, id, job, error);
    const timer = setTimeout(
      () =>
        finish(
          "프리뷰 생성 시간이 초과되었습니다. 화면을 확인하고 다시 갱신하세요.",
        ),
      15000,
    );
    const receive = (event: MessageEvent) => {
      const value = event.data;
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        value?.channel !== "workanything.html.v1" ||
        value.nonce !== job.nonce
      )
        return;
      if (value.type === "error") {
        finish(`프리뷰 생성 실패: ${String(value.message).slice(0, 2000)}`);
        return;
      }
      if (received || value.request !== job.request) return;
      if (value.type === "preview-error") {
        received = true;
        finish(
          "프리뷰를 만들지 못했습니다. 실행 화면을 확인하고 다시 갱신하세요.",
        );
      } else if (value.type === "preview" && typeof value.png === "string") {
        received = true;
        void saveAutomaticHtmlPreview(session, id, job, value.png)
          .then(() => finish())
          .catch((error: unknown) =>
            finish(error instanceof Error ? error.message : "프리뷰 저장 실패"),
          );
      }
    };
    window.addEventListener("message", receive);
    return () => {
      clearTimeout(timer);
      clearTimeout(captureTimer.current);
      window.removeEventListener("message", receive);
    };
  }, [session, id, job]);
  return (
    <iframe
      ref={frame}
      className="html-object-auto-preview"
      title="HTML 자동 프리뷰 생성"
      aria-hidden="true"
      inert
      tabIndex={-1}
      style={{ width: job.width, height: job.height, pointerEvents: "none" }}
      srcDoc={source}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; autoplay 'none'; clipboard-read 'none'; clipboard-write 'none'"
      onLoad={() => {
        clearTimeout(captureTimer.current);
        captureTimer.current = setTimeout(
          () =>
            frame.current?.contentWindow?.postMessage(
              {
                channel: "workanything.html.v1",
                nonce: job.nonce,
                type: "preview",
                request: job.request,
              },
              "*",
            ),
          500,
        );
      }}
    />
  );
}

export function HtmlSurface({
  session,
  object,
  zoom = 1,
  visible = true,
}: {
  visible?: boolean;
  zoom?: number;
  session: DocumentSession;
  object: CanvasObject;
}) {
  if (object.data.htmlExperience === "intelligence")
    return (
      <IntelligenceSurface key={object.id + object.text} object={object} />
    );
  return (
    <ExecutableSurface
      visible={visible}
      zoom={zoom}
      session={session}
      object={object}
    />
  );
}

function ExecutableSurface({
  visible,
  zoom,
  session,
  object,
}: {
  visible: boolean;
  zoom: number;
  session: DocumentSession;
  object: CanvasObject;
}) {
  const run = useHtmlRun(session, object.id),
    active = useContext(EditorActivity);
  const automatic = useAutomaticPreview(session, object.id);
  const owner = useRef(crypto.randomUUID()).current;
  const [visibility, setVisibility] = useState(0);
  useEffect(() => {
    const changed = () => setVisibility((value) => value + 1);
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const frame = useRef<HTMLIFrameElement>(null),
    surface = useRef<HTMLDivElement>(null),
    previousInput = useRef(false),
    receivedPreview = useRef("");
  const [fullscreen, setFullscreen] = useState(false);
  const declaration = useMemo(() => {
    if (!run.source || run.previewOnly) return {};
    try {
      return { ports: htmlManifest(run.source) };
    } catch (e) {
      return { issue: (e as Error).message };
    }
  }, [run.source, run.previewOnly]);
  useLayoutEffect(() => {
    if (
      !active ||
      !frame.current ||
      !run.source ||
      run.error ||
      run.source !== object.text ||
      object.data.locked ||
      session.viewOnly ||
      !session.editable
    )
      return;
    const issue = (message: string) =>
      updateHtmlRun(session, object.id, {
        status: "채널 중지",
        error: message,
      });
    if (declaration.issue) {
      issue(declaration.issue);
      return;
    }
    if (declaration.ports)
      return attachHtml(
        session,
        object.id,
        frame.current,
        run.source,
        run.nonce,
        declaration.ports,
        issue,
      );
  }, [
    active,
    session,
    session.viewOnly,
    session.editable,
    run.source,
    run.error,
    run.nonce,
    object.id,
    object.data.locked,
    object.text,
    declaration,
  ]);
  useEffect(() => {
    if (
      !fullscreen &&
      !run.input &&
      !run.previewOnly &&
      run.source &&
      (declaration.ports || needsReactFrame(run.source)) &&
      (!visible || zoom < 0.42)
    )
      stopHtmlRun(session, object.id, "화면 밖 · 중지됨");
  }, [
    fullscreen,
    run.input,
    run.source,
    run.previewOnly,
    visible,
    zoom,
    session,
    object.id,
    declaration.ports,
  ]);
  const preview = readHtmlPreview(object);
  const { source: previewSource, error: previewLoadError } = useAssetSource(
    preview?.url ?? null,
    session.auth.token,
  );
  const [sourceHash, setSourceHash] = useState("");
  useEffect(() => {
    let current = true;
    setSourceHash("");
    if (preview)
      void htmlSourceHash(object.text)
        .then((value) => {
          if (current) setSourceHash(value);
        })
        .catch(() => {
          if (current) setSourceHash("");
        });
    return () => {
      current = false;
    };
  }, [object.text, preview?.sourceHash]);
  const previewStale =
    !!preview && !!sourceHash && preview.sourceHash !== sourceHash;
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (
      object.data.htmlExperience !== "session" &&
      active &&
      session.editable &&
      !session.viewOnly &&
      !document.hidden &&
      !run.previewRequest
    ) {
      timer = setTimeout(() => {
        void htmlSourceHash(object.text)
          .then((hash) => {
            if (cancelled || preview?.sourceHash === hash) return;
            queueAutomaticHtmlPreview(session, object, hash, owner);
          })
          .catch((error: unknown) => {
            if (!cancelled)
              updateHtmlRun(session, object.id, {
                previewError:
                  error instanceof Error ? error.message : "프리뷰 준비 실패",
              });
          });
      }, 700);
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelAutomaticHtmlPreview(session, object.id, owner);
    };
  }, [
    session,
    object.id,
    object.text,
    object.data.htmlExperience,
    preview?.sourceHash,
    active,
    session.editable,
    session.viewOnly,
    run.previewRequest,
    visibility,
    owner,
  ]);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    let surfaces = htmlSurfaces.get(session);
    if (!surfaces) {
      surfaces = new Map();
      htmlSurfaces.set(session, surfaces);
    }
    surfaces.set(object.id, element);
    const onFullscreenChange = () => {
      const isFullscreen = focused(element);
      setFullscreen(isFullscreen);
      if (!isFullscreen && previousFullscreen) {
        updateHtmlRun(session, object.id, { input: false, escapeArmed: false });
      }
      previousFullscreen = isFullscreen;
    };
    let previousFullscreen = false;
    document.addEventListener("fullscreenchange", onFullscreenChange);
    element.addEventListener("toggle", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      element.removeEventListener("toggle", onFullscreenChange);
      if (surfaces.get(object.id) === element) surfaces.delete(object.id);
      if (focused(element)) void exitFocus(element).catch(() => {});
    };
  }, [session, object.id]);
  useEffect(() => {
    const ticket = requestAnimationFrame(() => {
      if (active && session.editable && !session.viewOnly)
        consumeHtmlTemplateStart(session, object);
    });
    return () => cancelAnimationFrame(ticket);
  }, [session, object.id, active, session.editable, session.viewOnly]);
  const focusCanvas = () => {
    surface.current
      ?.closest<HTMLElement>('[data-testid="canvas-surface"]')
      ?.focus({ preventScroll: true });
  };
  const syncFrameInput = () => {
    frame.current?.contentWindow?.postMessage(
      {
        channel: "workanything.html.v1",
        nonce: run.nonce,
        type: "input",
        active: run.input,
      },
      "*",
    );
  };
  const source = useMemo(
    () =>
      run.source === null
        ? undefined
        : htmlPreviewDocument(
            run.source,
            run.nonce,
            libraries(run.source) +
              (declaration.ports ? "\n" + htmlClient(run.nonce) : ""),
          ),
    [run.source, run.nonce, declaration.ports],
  );
  useEffect(() => {
    if (!active || !session.editable || session.viewOnly)
      stopHtmlRun(session, object.id, "비활성 · 중지됨");
  }, [active, session, session.editable, session.viewOnly, object.id]);
  useEffect(() => {
    if (run.source === null && surface.current && focused(surface.current))
      void exitFocus(surface.current);
  }, [run.source]);
  useEffect(() => {
    if (!run.previewRequest) return;
    const request = run.previewRequest;
    const timeout = setTimeout(
      () =>
        finishHtmlPreview(
          session,
          object.id,
          request,
          "화면을 가져오지 못했습니다. 실행 화면을 확인하고 프리뷰를 다시 갱신하세요.",
        ),
      15000,
    );
    return () => clearTimeout(timeout);
  }, [session, object.id, run.previewRequest]);
  useEffect(() => {
    if (run.previewRequest && run.source !== object.text)
      finishHtmlPreview(
        session,
        object.id,
        run.previewRequest,
        "코드가 바뀌었습니다. 프리뷰를 다시 만드세요.",
      );
  }, [session, object.id, object.text, run.source, run.previewRequest]);
  useEffect(() => {
    if (!run.previewRequest || run.status !== "실행 중") return;
    // A short settling time is a convenience, not an app-ready guarantee.
    // Running content can be captured again at the scene the user chooses.
    const timer = setTimeout(
      () =>
        frame.current?.contentWindow?.postMessage(
          {
            channel: "workanything.html.v1",
            nonce: run.nonce,
            type: "preview",
            request: run.previewRequest,
          },
          "*",
        ),
      run.previewOnly ? 500 : 0,
    );
    return () => clearTimeout(timer);
  }, [run.previewRequest, run.status, run.nonce, run.previewOnly]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const value = event.data;
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        value?.channel !== "workanything.html.v1" ||
        value.nonce !== run.nonce
      )
        return;
      if (value.type === "preview" || value.type === "preview-error") {
        const current = htmlRunSnapshot(session, object.id);
        if (
          !current.previewRequest ||
          current.previewRequest !== value.request ||
          receivedPreview.current === value.request
        )
          return;
        receivedPreview.current = value.request;
        if (value.type === "preview-error" || typeof value.png !== "string") {
          finishHtmlPreview(
            session,
            object.id,
            current.previewRequest,
            "프리뷰를 만들지 못했습니다. 실행 화면을 확인하고 다시 갱신하세요.",
          );
        } else {
          void saveHtmlPreview(
            session,
            object.id,
            current.previewRequest,
            value.png,
          )
            .then(() =>
              finishHtmlPreview(session, object.id, current.previewRequest),
            )
            .catch((error: unknown) =>
              finishHtmlPreview(
                session,
                object.id,
                current.previewRequest,
                error instanceof Error ? error.message : "프리뷰 저장 실패",
              ),
            );
        }
        return;
      }
      if (value.type === "ready") {
        if (!htmlRunSnapshot(session, object.id).error)
          updateHtmlRun(session, object.id, { status: "실행 중" });
        frame.current?.contentWindow?.postMessage(
          {
            channel: "workanything.html.v1",
            nonce: run.nonce,
            type: "input",
            active: htmlRunSnapshot(session, object.id).input,
          },
          "*",
        );
      } else if (value.type === "error" && typeof value.message === "string") {
        const current = htmlRunSnapshot(session, object.id);
        if (current.previewOnly)
          finishHtmlPreview(
            session,
            object.id,
            current.previewRequest,
            `프리뷰 생성 실패: ${value.message.slice(0, 2000)}`,
          );
        else
          updateHtmlRun(session, object.id, {
            error: value.message.slice(0, 2000),
            status: "실행 오류",
          });
      } else if (value.type === "escape") {
        if (!htmlRunSnapshot(session, object.id).input) return;
        updateHtmlRun(session, object.id, { input: false });
        if (surface.current && focused(surface.current))
          void exitFocus(surface.current);
        focusCanvas();
      } else if (
        value.type === "escape-armed" ||
        value.type === "escape-reset"
      ) {
        if (htmlRunSnapshot(session, object.id).input)
          updateHtmlRun(session, object.id, {
            escapeArmed: value.type === "escape-armed",
          });
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [session, object.id, run.nonce]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stopHtmlRun(session, object.id, "창 숨김 · 중지됨");
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stopHtmlRun(session, object.id);
    };
  }, [session, object.id]);
  useLayoutEffect(() => {
    const bridge = (
      window as Window & {
        workanythingPersonal?: {
          setHtmlInput?: (nonce: string, active: boolean) => Promise<void>;
        };
      }
    ).workanythingPersonal;
    let cancelled = false;
    const enter = () => {
      if (cancelled) return;
      syncFrameInput();
      if (run.input) {
        frame.current?.focus({ preventScroll: true });
        frame.current?.contentWindow?.focus();
      }
    };
    if (run.input && bridge && !bridge.setHtmlInput) {
      updateHtmlRun(session, object.id, {
        input: false,
        error:
          "HTML 마우스 입력 업데이트를 적용하려면 앱을 완전히 종료한 뒤 다시 켜세요.",
      });
    } else if (bridge?.setHtmlInput && run.nonce) {
      void bridge
        .setHtmlInput(run.nonce, run.input)
        .then(enter)
        .catch((error) => {
          if (!cancelled && run.input)
            updateHtmlRun(session, object.id, {
              input: false,
              error:
                error instanceof Error
                  ? error.message
                  : "HTML 입력을 허용하지 못했습니다.",
            });
        });
    } else enter();
    if (!run.input && previousInput.current) focusCanvas();
    previousInput.current = run.input;
    return () => {
      cancelled = true;
      if (run.input && run.nonce)
        void bridge?.setHtmlInput?.(run.nonce, false).catch(() => {});
    };
  }, [run.input, run.nonce]);
  return (
    <div
      className="html-object-surface"
      data-zoom={
        fullscreen
          ? "full"
          : run.input
            ? "edit"
            : zoom < 0.42
              ? "overview"
              : "preview"
      }
      ref={surface}
      tabIndex={0}
      data-html-input={run.input ? "active" : "inactive"}
      aria-label={`${object.title} HTML 화면`}
      onPointerDown={(event) => {
        // CanvasView's drag gesture prevents the compatibility mouse events.
        // Keep HTML clicks intact; the object's capture handler still selects it.
        event.stopPropagation();
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (
          !run.input ||
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          event.repeat
        )
          return;
        if (run.escapeArmed) {
          event.preventDefault();
          updateHtmlRun(session, object.id, { input: false });
          if (surface.current && focused(surface.current))
            void exitFocus(surface.current);
          focusCanvas();
        } else updateHtmlRun(session, object.id, { escapeArmed: true });
      }}
    >
      {source && active ? (
        <iframe
          ref={frame}
          name={`workanything-html-${run.nonce}`}
          key={run.generation}
          title={`${object.title} HTML 실행`}
          srcDoc={source}
          onLoad={syncFrameInput}
          sandbox="allow-scripts allow-pointer-lock"
          referrerPolicy="no-referrer"
          tabIndex={run.input ? 0 : -1}
          allow="camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; autoplay 'none'; clipboard-read 'none'; clipboard-write 'none'"
        />
      ) : previewSource ? (
        <img
          className="html-object-preview"
          src={previewSource}
          alt={`${object.title} 저장된 프리뷰`}
          draggable={false}
        />
      ) : null}
      {automatic?.owner === owner ? (
        <AutomaticPreviewFrame
          key={automatic.nonce}
          session={session}
          id={object.id}
          job={automatic}
        />
      ) : null}
      {!source && (previewLoadError || run.previewError) ? (
        <p className="html-object-preview-error" role="alert">
          {previewLoadError || run.previewError}
        </p>
      ) : null}
      {!source &&
      session.editable &&
      !session.viewOnly &&
      active &&
      zoom >= 0.42 &&
      object.data.htmlExperience === "session" ? (
        <button
          className="html-object-preview-button html-session-start"
          aria-label={object.title + " 실행"}
          title="실행"
          disabled={!object.text.trim()}
          onClick={() => {
            try {
              startHtmlRun(session, object.id);
            } catch (error) {
              updateHtmlRun(session, object.id, {
                previewError: String(error),
              });
            }
          }}
        >
          <Play size={24} aria-hidden="true" />
        </button>
      ) : !source &&
        zoom >= 0.42 &&
        session.editable &&
        !session.viewOnly &&
        active ? (
        <button
          className={`html-object-preview-button${previewSource ? " html-object-preview-corner" : ""}`}
          aria-label={
            previewSource
              ? "프리뷰 갱신 · HTML 실행 후 저장"
              : "프리뷰 만들기 · HTML 실행 후 저장"
          }
          title={
            previewStale
              ? "코드가 바뀌었습니다. HTML을 실행해 프리뷰 갱신"
              : "HTML을 잠깐 실행해 프리뷰 저장"
          }
          disabled={!!run.previewRequest || !!automatic || !object.text.trim()}
          onClick={() => {
            try {
              requestHtmlPreview(session, object.id);
            } catch (error) {
              updateHtmlRun(session, object.id, {
                previewError:
                  error instanceof Error ? error.message : "프리뷰 생성 실패",
              });
            }
          }}
        >
          {previewSource ? (
            <RefreshCw size={18} aria-hidden="true" />
          ) : (
            <Camera size={24} aria-hidden="true" />
          )}
        </button>
      ) : null}
      {!source && previewStale ? (
        <span
          className="html-object-preview-stale"
          role="status"
          title="코드가 바뀌었습니다. 프리뷰를 갱신하세요."
          aria-label="이전 코드의 프리뷰"
        >
          <RefreshCw size={14} aria-hidden="true" />
        </span>
      ) : null}
      {source && !run.input ? (
        <div
          className="html-object-input-cover"
          title="더블클릭하여 조작 · Escape 두 번으로 캔버스로 돌아가기"
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (
              !active ||
              !session.editable ||
              session.viewOnly ||
              run.previewOnly
            )
              return;
            updateHtmlRun(session, object.id, { input: true });
          }}
        />
      ) : null}
      {source &&
        object.data.htmlExperience === "session" &&
        !run.previewOnly &&
        !fullscreen && (
          <div
            className="html-session-controls"
            role="toolbar"
            aria-label="HTML 실행 제어"
          >
            <button
              type="button"
              aria-pressed={run.input}
              title={
                run.input
                  ? "캔버스로 돌아가기 · Escape 두 번"
                  : "키보드와 마우스로 조작"
              }
              onClick={() =>
                updateHtmlRun(session, object.id, { input: !run.input })
              }
            >
              {run.input ? "조작 나가기" : "조작 시작"}
            </button>
            <button
              type="button"
              aria-label="처음부터 다시 실행"
              title="처음부터 다시 실행"
              onClick={() => {
                try {
                  startHtmlRun(session, object.id);
                } catch (error) {
                  updateHtmlRun(session, object.id, { error: String(error) });
                }
              }}
            >
              <RefreshCw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="실행 정지"
              title="실행 정지"
              onClick={() => {
                stopHtmlRun(session, object.id);
                focusCanvas();
              }}
            >
              <Square size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      {fullscreen ? (
        <button
          className="html-object-fullscreen-exit"
          aria-label="전체 화면 종료"
          title="전체 화면 종료"
          onClick={() => {
            if (surface.current) void exitFocus(surface.current);
          }}
        >
          <Minimize2 size={17} />
        </button>
      ) : null}
    </div>
  );
}

export default function HtmlInspector({
  session,
  object,
  readOnly = false,
}: {
  session: DocumentSession;
  object: CanvasObject;
  readOnly?: boolean;
}) {
  const run = useHtmlRun(session, object.id),
    [error, setError] = useState(""),
    [codeOpen, setCodeOpen] = useState(false);
  const automatic = useAutomaticPreview(session, object.id);
  const editable = session.editable && !session.viewOnly && !readOnly;
  return (
    <section className="inspector-section html-object-inspector">
      <label>
        HTML 사용 방식
        <select
          aria-label="HTML 사용 방식"
          value={String(object.data.htmlExperience ?? "legacy")}
          disabled={!editable}
          onChange={async (event) => {
            try {
              await session.update(object.id, {
                data: { htmlExperience: event.target.value },
              });
              setError("");
            } catch (failure) {
              setError(String(failure));
            }
          }}
        >
          {!object.data.htmlExperience && (
            <option value="legacy">실행형 HTML · 기존 자동 프리뷰</option>
          )}
          <option value="session">실행형 HTML</option>
          <option value="intelligence">Intelligence UI</option>
        </select>
      </label>
      {object.data.htmlExperience !== "intelligence" && (
        <>
          <div className="html-object-actions">
            <button
              className="secondary"
              disabled={
                !editable ||
                !!run.previewRequest ||
                !!automatic ||
                !object.text.trim()
              }
              title={
                run.source === null
                  ? "HTML을 잠깐 실행해 프리뷰 저장"
                  : "현재 실행 화면을 프리뷰로 저장"
              }
              onClick={() => {
                try {
                  requestHtmlPreview(session, object.id);
                  setError("");
                } catch (failure) {
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "프리뷰 생성 실패",
                  );
                }
              }}
            >
              {run.previewRequest || automatic
                ? "프리뷰 만드는 중…"
                : readHtmlPreview(object)
                  ? "프리뷰 갱신"
                  : "프리뷰 만들기"}
            </button>
            <button
              disabled={!editable || !object.text.trim() || run.previewOnly}
              onClick={() => {
                try {
                  startHtmlRun(session, object.id);
                  setError("");
                } catch (failure) {
                  setError(
                    failure instanceof Error ? failure.message : "실행 실패",
                  );
                }
              }}
            >
              {run.source === null ? "실행" : "다시 실행"}
            </button>
            <button
              className="secondary"
              disabled={run.source === null}
              onClick={() => stopHtmlRun(session, object.id)}
            >
              중지
            </button>
            <button
              className="secondary"
              aria-pressed={run.input}
              disabled={run.source === null || !editable || run.previewOnly}
              onClick={() =>
                updateHtmlRun(session, object.id, { input: !run.input })
              }
            >
              {run.input ? "입력 종료" : "입력 시작"}
            </button>
            <button
              className="secondary"
              disabled={run.source === null || !editable || run.previewOnly}
              onClick={() => {
                const element = htmlSurfaces.get(session)?.get(object.id);
                if (!element?.requestFullscreen) {
                  setError("이 환경에서는 전체 화면을 사용할 수 없습니다.");
                  return;
                }
                void enterFocus(element)
                  .then(() => {
                    setError("");
                    updateHtmlRun(session, object.id, { input: true });
                    if (run.input) {
                      const frame = element.querySelector("iframe");
                      frame?.focus({ preventScroll: true });
                      frame?.contentWindow?.postMessage(
                        {
                          channel: "workanything.html.v1",
                          nonce: run.nonce,
                          type: "input",
                          active: true,
                        },
                        "*",
                      );
                    }
                  })
                  .catch(() => setError("전체 화면을 열지 못했습니다."));
              }}
            >
              전체 화면으로 플레이
            </button>
          </div>
          <p role="status">
            {run.status}
            {run.input
              ? run.escapeArmed
                ? " · Escape를 한 번 더 누르면 캔버스로 돌아갑니다"
                : " · 내부 입력 중 · Escape 두 번으로 종료"
              : ""}
            {run.source !== null && run.source !== object.text
              ? " · 코드를 수정했습니다. 다시 실행하면 반영됩니다."
              : ""}
          </p>
        </>
      )}
      {error || run.error || run.previewError ? (
        <p role="alert" className="field-error">
          {error || run.error || run.previewError}
        </p>
      ) : null}
      <details onToggle={(event) => setCodeOpen(event.currentTarget.open)}>
        <summary>HTML 코드 · 공동 편집</summary>
        {codeOpen ? (
          <div className="html-object-source">
            <CollaborativeText
              key={object.id}
              session={session}
              objectId={object.id}
              code
              language="plain"
              readOnly={!editable}
              label="HTML 코드"
            />
          </div>
        ) : null}
      </details>
      {object.data.htmlExperience !== "intelligence" && (
        <p className="fine-print">
          HTML·CSS·JavaScript를 이 오브젝트 안에서 실행합니다. 호스트 연결은
          필요 없습니다. 화면을 더블클릭하면 조작하고 Escape를 두 번 누르면
          캔버스로 돌아옵니다. 첫 Escape는 내부 콘텐츠에 전달합니다. 외부
          파일·CDN 대신 코드와 자산을 HTML 안에 포함하세요.
        </p>
      )}
    </section>
  );
}
