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
import {
  consumeHtmlTemplateStart,
  htmlPreviewDocument,
  htmlRunSnapshot,
  startHtmlRun,
  stopHtmlRun,
  subscribeHtmlRun,
  updateHtmlRun,
} from "./htmlPreview";
import "./html-object.css";

function useHtmlRun(session: DocumentSession, id: string) {
  return useSyncExternalStore(
    (listener) => subscribeHtmlRun(session, id, listener),
    () => htmlRunSnapshot(session, id),
  );
}

export function HtmlSurface({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const run = useHtmlRun(session, object.id),
    active = useContext(EditorActivity);
  const frame = useRef<HTMLIFrameElement>(null),
    surface = useRef<HTMLDivElement>(null),
    previousInput = useRef(false);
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
        : htmlPreviewDocument(run.source, run.nonce),
    [run.source, run.nonce],
  );
  useEffect(() => {
    const ticket = requestAnimationFrame(() => {
      if (active && session.editable && !session.viewOnly)
        consumeHtmlTemplateStart(session, object);
    });
    return () => cancelAnimationFrame(ticket);
  }, [session, object.id, active, session.editable, session.viewOnly]);
  useEffect(() => {
    if (!active || !session.editable || session.viewOnly)
      stopHtmlRun(session, object.id, "비활성 · 중지됨");
  }, [active, session, session.editable, session.viewOnly, object.id]);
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
      } else if (value.type === "error" && typeof value.message === "string")
        updateHtmlRun(session, object.id, {
          error: value.message.slice(0, 2000),
          status: "실행 오류",
        });
      else if (value.type === "escape") {
        if (!htmlRunSnapshot(session, object.id).input) return;
        updateHtmlRun(session, object.id, { input: false });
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
      ) : (
        <div className="html-object-empty">인스펙터에서 HTML을 실행하세요</div>
      )}
      {source && !run.input ? (
        <div
          className="html-object-input-cover"
          title="더블클릭하여 조작 · Escape 두 번으로 캔버스로 돌아가기"
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!active || !session.editable || session.viewOnly) return;
            updateHtmlRun(session, object.id, { input: true });
          }}
        />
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
  const editable = session.editable && !session.viewOnly && !readOnly;
  return (
    <section className="inspector-section html-object-inspector">
      <h3>HTML 실행</h3>
      <div className="html-object-actions">
        <button
          disabled={!editable || !object.text.trim()}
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
          disabled={run.source === null || !editable}
          onClick={() =>
            updateHtmlRun(session, object.id, { input: !run.input })
          }
        >
          {run.input ? "입력 종료" : "입력 시작"}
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
      {error || run.error ? (
        <p role="alert" className="field-error">
          {error || run.error}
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
      <p className="fine-print">
        HTML·CSS·JavaScript를 이 오브젝트 안에서 실행합니다. 호스트 연결은 필요
        없습니다. 화면을 더블클릭하면 조작하고 Escape를 두 번 누르면 캔버스로
        돌아옵니다. 첫 Escape는 내부 콘텐츠에 전달합니다. 외부 파일·CDN 대신
        코드와 자산을 HTML 안에 포함하세요.
      </p>
    </section>
  );
}
