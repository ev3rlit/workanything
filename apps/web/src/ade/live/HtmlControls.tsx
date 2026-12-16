import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Code2, Maximize2, Play, RotateCw, Square, X } from "lucide-react";
import { useHtmlRun } from "../../HtmlObject";
import { CollaborativeText } from "../../CollaborativeText";
import { startHtmlRun, stopHtmlRun, updateHtmlRun } from "../../htmlPreview";
import type { DocumentSession, CanvasObject } from "../../document";
import { enterFocus } from "../focus";
import { errorText } from "../model";

export default function HtmlControls({
  session,
  item,
  surface,
  report,
}: {
  session: DocumentSession;
  item: CanvasObject;
  surface: HTMLElement;
  report: (message: string) => void;
}) {
  const run = useHtmlRun(session, item.id);
  const [show, setShow] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stale = run.source !== null && run.source !== item.text;
  const locked = !!item.data.locked || session.viewOnly || !session.editable;
  const disabled = locked || run.previewOnly;
  const label =
    run.source === null
      ? "HTML 실행"
      : stale || run.error
        ? "다시 실행"
        : "HTML 정지";
  const start = () => {
    try {
      startHtmlRun(session, item.id);
      setShow(false);
      report("");
    } catch (error) {
      report(errorText(error));
    }
  };
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!show || !node) return;
    node.showModal();
    node
      .querySelector<HTMLElement>(".cm-content")
      ?.focus({ preventScroll: true });
    return () => node.close();
  }, [show]);
  useLayoutEffect(() => {
    if (run.error) report(run.error);
  }, [run.error, report]);
  return (
    <>
      <button
        title={label}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          if (run.source && !stale && !run.error) {
            stopHtmlRun(session, item.id);
            report("");
          } else start();
        }}
      >
        {run.source === null ? (
          <Play size={17} />
        ) : stale || run.error ? (
          <RotateCw size={16} />
        ) : (
          <Square size={15} />
        )}
      </button>
      <button
        title="HTML 코드"
        aria-label="HTML 코드"
        onClick={() => setShow(true)}
      >
        <Code2 size={17} />
      </button>
      {run.source && !stale && !disabled ? (
        <button
          title="전체 화면"
          aria-label="전체 화면"
          onClick={() => {
            const node = surface.querySelector<HTMLElement>(
              '[data-object-id="' +
                CSS.escape(item.id) +
                '"] .html-object-surface',
            );
            if (node)
              void enterFocus(node)
                .then(() => {
                  updateHtmlRun(session, item.id, { input: true });
                  requestAnimationFrame(() =>
                    node
                      .querySelector("iframe")
                      ?.focus({ preventScroll: true }),
                  );
                })
                .catch((e) => report(errorText(e)));
          }}
        >
          <Maximize2 size={16} />
        </button>
      ) : null}
      {show
        ? createPortal(
            <dialog
              className="wa-live-html"
              ref={dialog}
              aria-label="HTML 편집기"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              onCancel={() => setShow(false)}
            >
              <header>
                <strong>{item.title}</strong>
                <button
                  aria-label="실행하고 닫기"
                  title="실행하고 닫기"
                  disabled={disabled || !item.text.trim()}
                  onClick={start}
                >
                  <Play size={16} />
                </button>
                <button
                  aria-label="편집기 닫기"
                  title="편집기 닫기"
                  onClick={() => setShow(false)}
                >
                  <X size={16} />
                </button>
              </header>
              <CollaborativeText
                session={session}
                objectId={item.id}
                code
                language="plain"
                readOnly={locked}
                label="HTML 코드"
                autoFocus
              />
            </dialog>,
            document.body,
          )
        : null}
    </>
  );
}
