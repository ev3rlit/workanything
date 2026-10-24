import { useEffect, useRef, useState } from "react";
import { Dialog } from "./App";
import { Media, safeUrl } from "./content";
import { isStoredAsset } from "./assetSource";
import { addComment, type Anchor } from "./dataObjects";
import type { CanvasObject, DocumentSession } from "./document";
import {
  FULL_CROP,
  IMAGE_VIEW,
  imageView,
  validCrop,
  type Crop,
} from "./objectViews";

type Point = {
  x: number;
  y: number;
  sourceRef: string;
  sourceWidth: number;
  sourceHeight: number;
};
export default function ImageReviewPanel({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  const current = imageView(object),
    [draft, setDraft] = useState<Crop>(current?.crop ?? FULL_CROP),
    [baseline, setBaseline] = useState(JSON.stringify(current)),
    [dimensions, setDimensions] = useState({ width: 0, height: 0 }),
    [error, setError] = useState(""),
    [picking, setPicking] = useState(false),
    [coordinateX, setCoordinateX] = useState("50"),
    [coordinateY, setCoordinateY] = useState("50"),
    [point, setPoint] = useState<Point>(),
    [comment, setComment] = useState(""),
    [large, setLarge] = useState(false),
    [zoom, setZoom] = useState(1),
    [focused, setFocused] = useState<Anchor>();
  const root = useRef<HTMLElement>(null);
  const editable = session.editable && !readOnly,
    foreign =
      object.data.imageView !== undefined &&
      (object.data.imageView as { namespace?: string })?.namespace !==
        IMAGE_VIEW;
  useEffect(() => {
    setDimensions({ width: 0, height: 0 });
    const loaded = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        !root.current?.closest("[hidden]") &&
        detail?.id === object.id &&
        detail.sourceRef === object.data.url
      )
        setDimensions({ width: detail.width, height: detail.height });
    };
    const picked = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!root.current?.closest("[hidden]") && detail?.id === object.id) {
        setPicking(false);
        setPoint({
          ...detail.point,
          sourceRef: detail.sourceRef,
          sourceWidth: detail.sourceWidth,
          sourceHeight: detail.sourceHeight,
        });
      }
    };
    const focus = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!root.current?.closest("[hidden]") && detail?.id === object.id) {
        setFocused(detail.anchor);
        setLarge(true);
        setZoom(1);
      }
    };
    window.addEventListener("workanything-image-ready", loaded);
    window.addEventListener("workanything-image-picked", picked);
    window.addEventListener("workanything-image-focus", focus);
    const image = document.querySelector<HTMLImageElement>(
      `img[data-image-original="${CSS.escape(object.id)}"]`,
    );
    if (image?.naturalWidth && image.dataset.imageSource === object.data.url)
      setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
    return () => {
      window.removeEventListener("workanything-image-ready", loaded);
      window.removeEventListener("workanything-image-picked", picked);
      window.removeEventListener("workanything-image-focus", focus);
      window.dispatchEvent(
        new CustomEvent("workanything-image-pick", {
          detail: { id: object.id, active: false },
        }),
      );
    };
  }, [object.id, object.data.url]);
  const stale = baseline !== JSON.stringify(current),
    sourceChanged = point && point.sourceRef !== object.data.url;
  const currentKey = JSON.stringify(current);
  useEffect(() => {
    const previous = JSON.parse(baseline) as { crop?: Crop } | null;
    if (JSON.stringify(draft) === JSON.stringify(previous?.crop ?? FULL_CROP)) {
      setDraft(current?.crop ?? FULL_CROP);
      setBaseline(currentKey);
    }
    // Do not overwrite a locally edited crop when a peer changes its current value.
  }, [currentKey]);
  const enlargeObject: CanvasObject = {
    ...object,
    data: {
      ...object.data,
      url: focused?.sourceRef ?? object.data.url,
      imageView: undefined,
    },
  };
  return (
    <section
      ref={root}
      className="inspector-section image-review-panel"
      aria-label="이미지 crop와 좌표 의견"
    >
      <h3>이미지 보기·원본 좌표</h3>
      {safeUrl(object.data.url) && isStoredAsset(String(object.data.url)) ? (
        <button
          type="button"
          className="text-button"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setLarge(true);
            setFocused(undefined);
            setZoom(1);
          }}
        >
          원본 이미지 열기
        </button>
      ) : safeUrl(object.data.url) ? (
        <a href={safeUrl(object.data.url)!} target="_blank" rel="noreferrer">
          원본 링크 열기
        </a>
      ) : null}
      <button
        type="button"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setLarge(true);
          setFocused(undefined);
          setZoom(1);
        }}
      >
        이미지 크게 보기
      </button>
      {foreign ? (
        <p>기존 확장 보기 데이터는 원형을 보존합니다.</p>
      ) : (
        <>
          <p>
            원본 첨부를 유지하고 보이는 범위만 자릅니다. 값은 원본 전체의
            백분율입니다.
          </p>
          <div className="crop-grid">
            {(
              [
                ["x", "Crop 왼쪽"],
                ["y", "Crop 위쪽"],
                ["width", "Crop 너비"],
                ["height", "Crop 높이"],
              ] as const
            ).map(([key, label]) => (
              <label className="field-label" key={key}>
                {label}
                <input
                  aria-label={label}
                  type="number"
                  min={key === "width" || key === "height" ? 0.1 : 0}
                  max={100}
                  step={0.1}
                  disabled={!editable}
                  value={Math.round(draft[key] * 1000) / 10}
                  onChange={(event) =>
                    setDraft((previous) => ({
                      ...previous,
                      [key]: Number(event.target.value) / 100,
                    }))
                  }
                />
              </label>
            ))}
          </div>
          {stale ? (
            <p role="status">
              다른 참여자가 crop을 바꿨습니다. 현재 값을 다시 읽어 주세요.
            </p>
          ) : null}
          <div className="button-row">
            <button
              type="button"
              disabled={!editable || stale || !dimensions.width}
              onClick={() => {
                if (!validCrop(draft)) {
                  setError(
                    "Crop의 위치와 크기를 원본 0–100% 범위 안으로 설정하세요.",
                  );
                  return;
                }
                session.undoManager.stopCapturing();
                const value = {
                  namespace: IMAGE_VIEW,
                  sourceUrl: String(object.data.url ?? ""),
                  sourceWidth: dimensions.width,
                  sourceHeight: dimensions.height,
                  crop: draft,
                };
                session.update(object.id, { data: { imageView: value } });
                session.undoManager.stopCapturing();
                setBaseline(JSON.stringify(value));
                setError("");
              }}
            >
              검토한 crop 적용
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(current?.crop ?? FULL_CROP);
                setBaseline(JSON.stringify(current));
                setError("");
              }}
            >
              현재 crop 다시 읽기
            </button>
          </div>
          <button
            type="button"
            disabled={!editable}
            onClick={() => {
              session.undoManager.stopCapturing();
              session.update(object.id, { data: { imageView: undefined } });
              session.undoManager.stopCapturing();
              setDraft(FULL_CROP);
              setBaseline("null");
            }}
          >
            원본 전체 보기로 복원
          </button>
        </>
      )}
      <button
        type="button"
        disabled={!editable || !dimensions.width}
        aria-pressed={picking}
        onClick={() => {
          const active = !picking;
          setPicking(active);
          setError("");
          window.dispatchEvent(
            new CustomEvent("workanything-image-pick", {
              detail: { id: object.id, active },
            }),
          );
        }}
      >
        이미지에서 의견 위치 선택
      </button>
      {picking ? (
        <div className="image-coordinate-input">
          <p role="status">
            캔버스 이미지를 클릭하거나 원본 기준 좌표를 입력하세요. 여백은
            선택하지 않습니다.
          </p>
          <div className="crop-grid">
            <label>
              원본 X (%)
              <input
                aria-label="원본 좌표 X (%)"
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={coordinateX}
                onChange={(event) => setCoordinateX(event.target.value)}
              />
            </label>
            <label>
              원본 Y (%)
              <input
                aria-label="원본 좌표 Y (%)"
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={coordinateY}
                onChange={(event) => setCoordinateY(event.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            onClick={() => {
              const x = Number(coordinateX),
                y = Number(coordinateY);
              if (
                !coordinateX.trim() ||
                !coordinateY.trim() ||
                !Number.isFinite(x) ||
                !Number.isFinite(y) ||
                x < 0 ||
                x > 100 ||
                y < 0 ||
                y > 100
              ) {
                setError("원본 좌표는 0~100%로 입력하세요.");
                return;
              }
              setPoint({
                x: x / 100,
                y: y / 100,
                sourceRef: String(object.data.url),
                sourceWidth: dimensions.width,
                sourceHeight: dimensions.height,
              });
              setPicking(false);
              setError("");
              window.dispatchEvent(
                new CustomEvent("workanything-image-pick", {
                  detail: { id: object.id, active: false },
                }),
              );
            }}
          >
            입력한 원본 좌표 선택
          </button>
        </div>
      ) : null}
      {point ? (
        <>
          <p>
            원본 좌표 {Math.round(point.x * 1000) / 10}% ·{" "}
            {Math.round(point.y * 1000) / 10}% (
            {Math.round(point.x * point.sourceWidth)},{" "}
            {Math.round(point.y * point.sourceHeight)}px)
          </p>
          <label className="field-label">
            좌표 의견
            <textarea
              aria-label="좌표 의견 내용"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              disabled={!editable}
            />
          </label>
          {sourceChanged ? (
            <p role="alert">
              위치 선택 후 원본이 바뀌었습니다. 새 원본에서 다시 선택하세요.
            </p>
          ) : null}
          <button
            type="button"
            disabled={!editable || !comment.trim() || !!sourceChanged}
            onClick={() => {
              addComment(session, object, comment.trim(), {
                kind: "image-point",
                ...point,
              });
              setComment("");
              setPoint(undefined);
            }}
          >
            선택한 원본 좌표에 의견 남기기
          </button>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {large ? (
        <Dialog
          title="이미지 원본 확대"
          onClose={() => {
            setLarge(false);
            setFocused(undefined);
          }}
        >
          <div className="image-zoom-dialog">
            <label>
              확대
              <select
                aria-label="이미지 확대 배율"
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
              >
                {[0.5, 1, 2, 4].map((value) => (
                  <option key={value} value={value}>
                    {value * 100}%
                  </option>
                ))}
              </select>
            </label>
            <p>
              원본 전체 보기 ·{" "}
              {focused?.sourceRef !== undefined &&
              focused.sourceRef !== object.data.url
                ? "의견 작성 당시 원본"
                : "현재 원본"}
            </p>
            <div className="image-zoom-scroll">
              <div
                className="image-zoom-stage"
                style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
              >
                <Media object={enlargeObject} session={session} />
                {focused?.kind === "image-point" ? (
                  <svg
                    viewBox={`0 0 ${focused.sourceWidth ?? 1} ${focused.sourceHeight ?? 1}`}
                    preserveAspectRatio="xMidYMid meet"
                    aria-label="선택한 원본 의견 좌표"
                  >
                    <circle
                      className="image-point-marker"
                      cx={(focused.x ?? 0) * (focused.sourceWidth ?? 1)}
                      cy={(focused.y ?? 0) * (focused.sourceHeight ?? 1)}
                      r={
                        Math.max(
                          focused.sourceWidth ?? 1,
                          focused.sourceHeight ?? 1,
                        ) * 0.025
                      }
                    />
                  </svg>
                ) : null}
              </div>
            </div>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
