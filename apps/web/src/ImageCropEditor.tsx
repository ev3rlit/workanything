import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import SelectionToolbar from "./SelectionToolbar";
import { safeUrl } from "./content";
import type { CanvasObject, DocumentSession } from "./document";
import {
  CROP_HANDLES,
  cropFrame,
  cropPoint,
  croppedGeometry,
  dragImageCrop,
  type CropGesture,
  type CropPoint,
} from "./imageCrop";
import {
  FULL_CROP,
  IMAGE_VIEW,
  imageView,
  validCrop,
  type Crop,
} from "./objectViews";
import { useAssetSource } from "./useAssetSource";

type Drag = {
  pointer: number;
  mode: CropGesture;
  start: CropPoint;
  crop: Crop;
};
export default function ImageCropEditor({
  object,
  session,
  onClose,
  zoom,
  toolBounds,
  viewportSize,
  toolbarHost,
}: {
  object: CanvasObject;
  session: DocumentSession;
  onClose: () => void;
  zoom: number;
  toolBounds: { left: number; top: number; right: number; bottom: number };
  viewportSize: { width: number; height: number };
  toolbarHost: HTMLElement | null;
}) {
  const [original] = useState(() => ({
    object,
    crop: imageView(object)?.crop ?? FULL_CROP,
    geometry: JSON.stringify([
      object.x,
      object.y,
      object.width,
      object.height,
      object.data.rotation ?? 0,
    ]),
    url: String(object.data.url ?? ""),
    view: JSON.stringify(object.data.imageView ?? null),
  }));
  const [draft, setDraft] = useState<Crop>(
    () => imageView(object)?.crop ?? FULL_CROP,
  );
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null),
    stage = useRef<HTMLDivElement>(null),
    drag = useRef<Drag | null>(null);
  const asset = useAssetSource(safeUrl(original.url), session.auth.token);
  const stale =
    original.url !== object.data.url ||
    original.view !== JSON.stringify(object.data.imageView ?? null) ||
    original.geometry !==
      JSON.stringify([
        object.x,
        object.y,
        object.width,
        object.height,
        object.data.rotation ?? 0,
      ]);
  const foreign =
    object.data.imageView !== undefined &&
    (object.data.imageView as { namespace?: string })?.namespace !== IMAGE_VIEW;
  const editable =
    session.editable &&
    !session.viewOnly &&
    !object.data.locked &&
    !stale &&
    !foreign;
  const frame = cropFrame(original.object, original.crop, natural);
  const { width, height } = frame;
  const minimum = {
    width: Math.min(1, Math.max(0.001, 16 / (width * zoom))),
    height: Math.min(1, Math.max(0.001, 16 / (height * zoom))),
  };
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  const point = (event: PointerEvent): CropPoint =>
    cropPoint(
      { x: event.clientX, y: event.clientY },
      stage.current!.getBoundingClientRect(),
      frame,
      zoom,
      Number(original.object.data.rotation ?? 0),
    );
  const cancelDrag = () => {
    if (drag.current) setDraft(drag.current.crop);
    drag.current = null;
  };
  const keyboard = (event: KeyboardEvent, mode: CropGesture) => {
    if (
      !editable ||
      !natural.width ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 10 : 1;
    const end = {
      x:
        (event.key === "ArrowLeft"
          ? -step
          : event.key === "ArrowRight"
            ? step
            : 0) / natural.width,
      y:
        (event.key === "ArrowUp"
          ? -step
          : event.key === "ArrowDown"
            ? step
            : 0) / natural.height,
    };
    setDraft((value) => dragImageCrop(value, mode, { x: 0, y: 0 }, end));
  };
  const apply = () => {
    const latest = session
      .snapshot()
      .objects.find((item) => item.id === object.id);
    if (
      !editable ||
      !latest ||
      latest.data.locked ||
      latest.data.url !== original.url ||
      JSON.stringify([
        latest.x,
        latest.y,
        latest.width,
        latest.height,
        latest.data.rotation ?? 0,
      ]) !== original.geometry ||
      JSON.stringify(latest.data.imageView ?? null) !== original.view
    ) {
      setError("이미지가 다른 곳에서 변경되었습니다. 닫고 다시 열어 주세요.");
      return;
    }
    if (!natural.width || !validCrop(draft)) return;
    if (
      JSON.stringify(draft) ===
      JSON.stringify(imageView(latest)?.crop ?? FULL_CROP)
    ) {
      onClose();
      return;
    }
    session.undoManager.stopCapturing();
    session.update(object.id, {
      ...croppedGeometry(original.object, original.crop, draft, natural),
      data: {
        imageView: {
          namespace: IMAGE_VIEW,
          sourceUrl: original.url,
          sourceWidth: natural.width,
          sourceHeight: natural.height,
          crop: draft,
        },
      },
    });
    session.undoManager.stopCapturing();
    onClose();
  };
  return (
    <>
      <div
        ref={root}
        className="image-crop-editor"
        role="region"
        aria-label="이미지 자르기"
        tabIndex={-1}
        style={
          {
            left: frame.left,
            top: frame.top,
            width,
            height,
            "--crop-zoom": zoom,
          } as CSSProperties
        }
        onPointerDown={(event) => {
          if (event.button === 0) event.stopPropagation();
        }}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (
            event.key === "Enter" &&
            !(event.target as Element).closest("button")
          ) {
            event.preventDefault();
            apply();
          }
        }}
      >
        <div className="image-crop-workspace">
          {asset.loading ? <p role="status">이미지를 불러오는 중…</p> : null}
          {asset.error || failed ? (
            <div className="object-error" role="alert">
              <p>{asset.error || "원본 이미지를 불러올 수 없습니다."}</p>
              <button
                onClick={() => {
                  setFailed(false);
                  setNatural({ width: 0, height: 0 });
                  asset.retry();
                }}
              >
                다시 불러오기
              </button>
            </div>
          ) : asset.source ? (
            <div
              ref={stage}
              className="image-crop-stage"
              aria-label="자르기 원본 이미지"
              onPointerDown={(event) => {
                if (
                  !editable ||
                  !natural.width ||
                  event.button !== 0 ||
                  drag.current
                )
                  return;
                event.preventDefault();
                const target = event.target as HTMLElement;
                const handle =
                  target.closest<HTMLElement>("[data-crop-handle]");
                if (handle) handle.focus({ preventScroll: true });
                const selection = target.closest<HTMLElement>(
                  ".image-crop-selection",
                );
                if (!handle && selection)
                  selection.focus({ preventScroll: true });
                const full =
                  draft.x === 0 &&
                  draft.y === 0 &&
                  draft.width === 1 &&
                  draft.height === 1;
                drag.current = {
                  pointer: event.pointerId,
                  mode:
                    (handle?.dataset.cropHandle as CropGesture | undefined) ??
                    (selection && !full ? "move" : "new"),
                  start: point(event),
                  crop: draft,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const value = drag.current;
                if (!value || value.pointer !== event.pointerId || !editable)
                  return;
                const end = point(event);
                if (
                  value.mode === "new" &&
                  Math.hypot(
                    (end.x - value.start.x) * width * zoom,
                    (end.y - value.start.y) * height * zoom,
                  ) < 3
                )
                  return;
                setDraft(
                  dragImageCrop(
                    value.crop,
                    value.mode,
                    value.start,
                    end,
                    minimum,
                  ),
                );
              }}
              onPointerUp={(event) => {
                if (drag.current?.pointer !== event.pointerId) return;
                drag.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={cancelDrag}
              onLostPointerCapture={cancelDrag}
            >
              <img
                key={asset.attempt}
                src={asset.source}
                alt={object.title}
                draggable={false}
                onError={() => setFailed(true)}
                onLoad={(event) =>
                  setNatural({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                }
              />
              {natural.width ? (
                <>
                  <svg
                    className="image-crop-mask"
                    viewBox="0 0 1 1"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d={`M0 0H1V1H0Z M${draft.x} ${draft.y}h${draft.width}v${draft.height}h${-draft.width}Z`}
                    />
                  </svg>
                  <div
                    className="image-crop-selection"
                    role="group"
                    aria-label="자르기 영역"
                    aria-description="드래그하거나 방향키로 이동"
                    tabIndex={editable ? 0 : -1}
                    style={{
                      left: `${draft.x * 100}%`,
                      top: `${draft.y * 100}%`,
                      width: `${draft.width * 100}%`,
                      height: `${draft.height * 100}%`,
                    }}
                    onKeyDown={(event) => keyboard(event, "move")}
                  >
                    <svg
                      className="image-crop-grid"
                      viewBox="0 0 3 3"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <path d="M1 0V3M2 0V3M0 1H3M0 2H3" />
                    </svg>
                    {CROP_HANDLES.map((handle) => (
                      <button
                        key={handle.mode}
                        type="button"
                        className={`image-crop-handle crop-${handle.mode}`}
                        data-crop-handle={handle.mode}
                        aria-label={`자르기 ${handle.label} 조절`}
                        title={handle.label}
                        disabled={!editable}
                        style={{
                          left: `${handle.x * 100}%`,
                          top: `${handle.y * 100}%`,
                        }}
                        onKeyDown={(event) => keyboard(event, handle.mode)}
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {toolbarHost
        ? createPortal(
            <SelectionToolbar
              label="이미지 자르기 도구"
              bounds={toolBounds}
              width={viewportSize.width}
              height={viewportSize.height}
            >
              <div className="image-crop-controls">
                {stale ? (
                  <p role="alert">
                    이미지가 다른 곳에서 변경되었습니다. 닫고 다시 열어 주세요.
                  </p>
                ) : foreign ? (
                  <p role="status">
                    기존 확장 보기 데이터는 원형을 보존합니다.
                  </p>
                ) : !session.editable || object.data.locked ? (
                  <p role="status">현재 이미지는 읽기 전용입니다.</p>
                ) : null}
                {error ? <p role="alert">{error}</p> : null}
                <div className="image-crop-actions">
                  <button
                    type="button"
                    onClick={() => setDraft(FULL_CROP)}
                    disabled={!editable}
                  >
                    전체 선택
                  </button>
                  <span />
                  <button type="button" onClick={onClose}>
                    취소
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={apply}
                    disabled={
                      !editable || !natural.width || failed || !!asset.error
                    }
                  >
                    적용
                  </button>
                </div>
              </div>
            </SelectionToolbar>,
            toolbarHost,
          )
        : null}
    </>
  );
}
