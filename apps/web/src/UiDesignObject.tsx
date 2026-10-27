import { useEffect, useMemo, useState, useRef } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { readUiDesign, resolveUiDesign, UI_DESIGN_LIMITS } from "./uiDesign";
import {
  designView,
  publishDesignSelection,
  updateDesignView,
  useDesignViews,
} from "./uiDesignSession";
import UiDesignFrame, { type DesignFrameMessage } from "./UiDesignFrame";
import "./ui-design.css";
import UiDesignSourceEditor from "./UiDesignSourceEditor";
import { createPortal } from "react-dom";
import { remapObjects } from "./importExport";

export default function UiDesignObject({
  object,
  session,
  selected,
  onSelectObject,
}: {
  object: CanvasObject;
  session: DocumentSession;
  selected: boolean;
  onSelectObject: () => void;
}) {
  useDesignViews();
  const root = useRef<HTMLDivElement>(null);
  const [toolHost, setToolHost] = useState<Element | null>(null);
  useEffect(() => {
    setToolHost(
      root.current
        ?.closest(".canvas-workspace")
        ?.querySelector(".canvas-chrome-bottom") ?? null,
    );
  }, []);
  const view = designView(session, object);
  const [widthDraft, setWidthDraft] = useState(String(view.width));
  useEffect(() => setWidthDraft(String(view.width)), [view.width]);
  const objects = session.snapshot().objects;
  const [notice, setNotice] = useState(""),
    [bridge, setBridge] = useState(""),
    [hover, setHover] = useState(""),
    [failedImages, setFailedImages] = useState(0);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [failedFonts, setFailedFonts] = useState(0);
  const [hiddenReason, setHiddenReason] = useState("");
  const resolved = useMemo(() => {
    try {
      return { design: resolveUiDesign(object, objects), error: "" };
    } catch (error) {
      return {
        design: null,
        error: String(error instanceof Error ? error.message : error),
      };
    }
    // The view signature includes the common-source chain; geometry/peer presence do not revalidate the tree.
  }, [view.source, object.id]);
  useEffect(() => {
    if (resolved.error) updateDesignView(session, object, { measured: true });
  }, [resolved.error, session, object]);
  useEffect(() => {
    if (!selected || !view.selecting || !view.selected) return;
    let active = true;
    const publish = () =>
      void publishDesignSelection(session, {
        objectId: object.id,
        elementId: view.selected,
        width: view.width,
      })
        .then(() => {
          if (active) setBridge("CLI에서 선택 요소를 읽을 수 있습니다.");
        })
        .catch((error) => {
          if (active) setBridge(error.message);
        });
    publish();
    const timer = setInterval(publish, 20000);
    return () => {
      active = false;
      clearInterval(timer);
      void publishDesignSelection(session, { objectId: null }).catch(() => {});
    };
  }, [session, object.id, selected, view.selecting, view.selected, view.width]);
  const receive = (message: DesignFrameMessage) => {
    if (message.type === "measure" && typeof message.height === "number") {
      const height = Math.max(80, message.height);
      if (height > UI_DESIGN_LIMITS.height) {
        updateDesignView(session, object, { measured: true });
        setNotice(
          "시안이 100000px 표시 한도를 넘었습니다. 화면을 나누거나 내용을 줄여 주세요. 원문은 보존됩니다.",
        );
      } else {
        setNotice(
          message.width && message.width > view.width + 2
            ? `가로 콘텐츠가 ${message.width}px입니다. 원문의 넘침을 확인하세요.`
            : "",
        );
        updateDesignView(session, object, {
          height,
          hidden: Boolean(message.hidden),
          measured: message.settled !== false,
        });
      }
      setFailedImages(message.failedImages ?? 0);
      setFailedFonts(message.failedFonts ?? 0);
      setHiddenReason(message.hiddenReason ?? "");
    } else if (message.type === "renderError")
      updateDesignView(session, object, { measured: true });
    else if (message.type === "renderStart")
      updateDesignView(session, object, { measured: false });
    else if (message.type === "select")
      updateDesignView(session, object, { selected: message.id ?? "" });
    else if (message.type === "hover") setHover(message.name ?? "");
    else if (message.type === "object") onSelectObject();
    else if (message.type === "exitSelection") {
      updateDesignView(session, object, { selecting: false });
      (root.current?.closest(".canvas-surface") as HTMLElement | null)?.focus({
        preventScroll: true,
      });
    }
  };
  const elements = resolved.design?.elements ?? {};
  return (
    <div className="ui-design-object" data-ui-design={object.id} ref={root}>
      {selected && toolHost
        ? createPortal(
            <div
              className="ui-design-tools"
              role="toolbar"
              aria-label="UI 시안 도구"
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <strong>{object.title}</strong>
              <label>
                보기
                <select
                  aria-label="시안 기기 보기"
                  value={
                    [390, 768, 1440].includes(view.width)
                      ? view.width
                      : "custom"
                  }
                  onChange={(event) =>
                    updateDesignView(session, object, {
                      width: Number(event.target.value) || view.width,
                    })
                  }
                >
                  <option value={390}>모바일 · 390</option>
                  <option value={768}>태블릿 · 768</option>
                  <option value={1440}>데스크톱 · 1440</option>
                  {![390, 768, 1440].includes(view.width) ? (
                    <option value="custom">직접 설정</option>
                  ) : null}
                </select>
              </label>
              <label>
                폭
                <input
                  aria-label="시안 폭"
                  type="number"
                  min={240}
                  max={2560}
                  value={widthDraft}
                  onChange={(event) => setWidthDraft(event.target.value)}
                  onBlur={() => {
                    const width = Number(widthDraft);
                    if (Number.isFinite(width) && width >= 240 && width <= 2560)
                      updateDesignView(session, object, { width });
                    else {
                      setWidthDraft(String(view.width));
                      setNotice("보기 폭은 240~2560 CSS px로 입력하세요.");
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
              </label>
              <button
                aria-pressed={view.selecting}
                onClick={() =>
                  updateDesignView(session, object, {
                    selecting: !view.selecting,
                  })
                }
              >
                {view.selecting ? "요소 선택 중" : "요소 선택"}
              </button>
              {view.selecting ? (
                <label>
                  요소
                  <select
                    aria-label="시안 요소"
                    value={view.selected}
                    onChange={(event) =>
                      updateDesignView(session, object, {
                        selected: event.target.value,
                      })
                    }
                  >
                    <option value="">요소 선택…</option>
                    {Object.entries(elements).map(([id, element]) => (
                      <option key={id} value={id}>
                        {element.name ||
                          element.text?.slice(0, 45) ||
                          element.tag}{" "}
                        · {id}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {view.selected && view.selecting ? (
                <button
                  onClick={() => {
                    const parent = Object.entries(elements).find(
                      ([, element]) =>
                        element.children?.includes(view.selected),
                    );
                    updateDesignView(session, object, {
                      selected: parent?.[0] ?? "",
                    });
                  }}
                >
                  상위 요소
                </button>
              ) : null}
              <button
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("workanything:ui-design-viewer", {
                      detail: {
                        canvasId: session.canvasId,
                        objectId: object.id,
                      },
                    }),
                  )
                }
              >
                발표 / 테스트
              </button>
              <button onClick={() => setSourceOpen(true)}>원문 / 연결</button>
              <button
                disabled={!session.editable}
                onClick={() => {
                  if (!resolved.design || !session.editable) return;
                  const [copy] = remapObjects(
                    [
                      {
                        ...object,
                        data: {
                          ...object.data,
                          uiDesign: structuredClone(resolved.design),
                        },
                      },
                    ],
                    0,
                  );
                  session.add({
                    ...copy,
                    title: `${object.title} 사본`,
                    x: object.x + view.width + 100,
                  });
                }}
              >
                독립 복제
              </button>
              <button
                disabled={!session.editable}
                onClick={() => {
                  if (!session.editable) return;
                  const pages = session
                    .snapshot()
                    .objects.filter(
                      (item) =>
                        item.kind === "ui-design" &&
                        !item.parentId &&
                        !item.data.locked,
                    )
                    .sort((a, b) => a.z - b.z);
                  if (!pages.length) return;
                  const left = Math.min(...pages.map((item) => item.x));
                  let x = left,
                    y = Math.min(...pages.map((item) => item.y)),
                    row = 0;
                  session.undoManager.stopCapturing();
                  session.transact(() =>
                    pages.forEach((item, index) => {
                      if (index && index % 3 === 0) {
                        x = left;
                        y += row + 140;
                        row = 0;
                      }
                      const size = designView(session, item);
                      session.update(item.id, { x, y });
                      x += size.width + 100;
                      row = Math.max(row, size.height);
                    }),
                  );
                  session.undoManager.stopCapturing();
                }}
                title="현재 보기의 전체 길이로 최상위 시안을 다시 배치합니다. 실행 취소할 수 있습니다."
              >
                시안 정렬
              </button>
              <span>
                {view.selecting
                  ? hover ||
                    elements[view.selected]?.name ||
                    view.selected ||
                    "Tab으로 요소 탐색 · ↑ 부모 · Esc 복귀"
                  : "같은 반응형 원문"}
              </span>
              {view.hidden && view.selected ? (
                <span role="status">
                  {hiddenReason || "현재 폭/상태에서 숨겨진 요소"} · 상위 요소로
                  이동할 수 있습니다.
                </span>
              ) : null}
              {bridge && view.selecting && view.selected ? (
                <span role="status">{bridge}</span>
              ) : null}
              {readUiDesign(object)?.baseId ? (
                <span>공통 화면의 상태 변형</span>
              ) : null}
            </div>,
            toolHost,
          )
        : null}
      {resolved.design ? (
        <UiDesignFrame
          title={`UI 시안 ${object.title}`}
          design={resolved.design}
          session={session}
          width={view.width}
          height={view.height}
          selecting={selected && view.selecting}
          selected={view.selected}
          onMessage={receive}
        />
      ) : (
        <div className="ui-design-error" role="alert">
          {resolved.error}
        </div>
      )}
      {!view.measured ? (
        <div className="ui-design-measuring" role="status">
          전체 페이지 측정 중…
        </div>
      ) : null}
      {notice || failedImages || failedFonts ? (
        <div className="ui-design-notice" role="status">
          {notice}
          {failedImages
            ? ` 이미지 ${failedImages}개를 불러오지 못했습니다. 자산 주소를 수정하세요.`
            : ""}
          {failedFonts
            ? ` 글꼴 ${failedFonts}개를 불러오지 못했습니다. 첨부 원문을 확인하세요.`
            : ""}
        </div>
      ) : null}
      {sourceOpen ? (
        <UiDesignSourceEditor
          object={object}
          session={session}
          onClose={() => setSourceOpen(false)}
        />
      ) : null}
    </div>
  );
}
