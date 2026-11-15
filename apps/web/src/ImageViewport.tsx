import { useEffect, useRef, useState } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { reviewData } from "./dataObjects";
import {
  FULL_CROP,
  imageView,
  imageViewBox,
  pointInImage,
} from "./objectViews";

export default function ImageViewport({
  object,
  session,
  source,
  onError,
}: {
  object: CanvasObject;
  session: DocumentSession;
  source: string | null | undefined;
  onError: () => void;
}) {
  const [natural, setNatural] = useState({ width: 0, height: 0 }),
    [picking, setPicking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const view = imageView(object),
    crop = view?.crop ?? FULL_CROP,
    width = natural.width || view?.sourceWidth || 1,
    height = natural.height || view?.sourceHeight || 1;
  const box = imageViewBox({
    namespace: "workanything.image-view.v1",
    sourceUrl: String(object.data.url ?? ""),
    sourceWidth: width,
    sourceHeight: height,
    crop,
  });
  useEffect(() => {
    const pick = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; active: boolean }>)
        .detail;
      if (!root.current?.closest("[hidden]") && detail?.id === object.id)
        setPicking(detail.active && session.editable);
    };
    const done = (event: Event) => {
      if ((event as CustomEvent).detail?.id === object.id) setPicking(false);
    };
    window.addEventListener("workanything-image-pick", pick);
    window.addEventListener("workanything-image-picked", done);
    return () => {
      window.removeEventListener("workanything-image-pick", pick);
      window.removeEventListener("workanything-image-picked", done);
    };
  }, [object.id, session]);
  const comments = Object.values(reviewData(object).comments ?? {}).filter(
    (comment) =>
      comment?.anchor?.kind === "image-point" &&
      comment.anchor.sourceRef === object.data.url,
  );
  return (
    <div
      ref={root}
      className="image-viewport"
      data-point-mode={picking}
      onPointerDown={(event) => {
        if (picking) {
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        if (!picking || !session.editable || !natural.width) return;
        event.stopPropagation();
        const point = pointInImage(
          { x: event.clientX, y: event.clientY },
          event.currentTarget.getBoundingClientRect(),
          natural,
          crop,
        );
        if (point) {
          window.dispatchEvent(
            new CustomEvent("workanything-image-picked", {
              detail: {
                id: object.id,
                point,
                sourceRef: object.data.url,
                sourceWidth: width,
                sourceHeight: height,
              },
            }),
          );
          setPicking(false);
        }
      }}
    >
      <img
        data-image-original={object.id}
        data-image-source={String(object.data.url ?? "")}
        src={source ?? undefined}
        alt={String(object.data.alt ?? object.title)}
        draggable={false}
        onError={onError}
        style={
          view
            ? { opacity: 0, position: "absolute", pointerEvents: "none" }
            : undefined
        }
        onLoad={(event) => {
          const image = event.currentTarget;
          const dimensions = {
            width: image.naturalWidth,
            height: image.naturalHeight,
          };
          setNatural(dimensions);
          session.observeImageDimensions(
            object.id,
            String(object.data.url ?? ""),
            dimensions,
          );
          window.dispatchEvent(
            new CustomEvent("workanything-image-ready", {
              detail: {
                id: object.id,
                sourceRef: object.data.url,
                ...dimensions,
              },
            }),
          );
        }}
      />
      {view ? (
        <svg
          role="img"
          aria-label={`${object.title} · 원본 crop`}
          viewBox={box}
          preserveAspectRatio="xMidYMid meet"
        >
          <image href={source ?? undefined} width={width} height={height} />
        </svg>
      ) : null}
      {comments.length ? (
        <svg
          aria-label="원본 좌표 의견 위치"
          viewBox={box}
          preserveAspectRatio="xMidYMid meet"
        >
          {comments.map((comment, index) => (
            <g key={comment.id}>
              <circle
                className="image-point-marker"
                cx={(comment.anchor.x ?? 0) * width}
                cy={(comment.anchor.y ?? 0) * height}
                r={Math.max(width, height) * 0.018}
              />
              <text
                x={(comment.anchor.x ?? 0) * width}
                y={(comment.anchor.y ?? 0) * height}
                dominantBaseline="middle"
                textAnchor="middle"
                fontSize={Math.max(width, height) * 0.022}
              >
                {index + 1}
              </text>
            </g>
          ))}
        </svg>
      ) : null}
    </div>
  );
}
