import { useEffect, useRef, useState } from "react";
import { isStoredAsset } from "./assetSource";
import { useAssetSource } from "./useAssetSource";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { safeUrl } from "./content";
import { formatTime, parseTime, type Anchor } from "./dataObjects";
import { ReviewComments, type DataProps } from "./ReviewObjects";

function useSource({ object, session }: DataProps) {
  const url = safeUrl(object.data.url);
  return { ...useAssetSource(url, session.auth.token), url };
}
export function PdfObject(props: DataProps) {
  const { object, session } = props,
    {
      source,
      error: sourceError,
      loading: sourceLoading,
      retry,
      attempt,
      url,
    } = useSource(props),
    [document, setDocument] = useState<PDFDocumentProxy | null>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [rendered, setRendered] = useState(false),
    [renderedPage, setRenderedPage] = useState(0),
    canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    setDocument(null);
    setError("");
    setRendered(false);
    setPage(1);
    setLoading(false);
    if (!source) return;
    let active = true,
      task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
    setLoading(true);
    void import("pdfjs-dist")
      .then((pdf) => {
        if (!active) return;
        pdf.GlobalWorkerOptions.workerSrc = workerUrl;
        const base = `/pdfjs/${pdf.version}/`;
        task = pdf.getDocument({
          url: source,
          cMapUrl: `${base}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}standard_fonts/`,
          wasmUrl: `${base}wasm/`,
          iccUrl: `${base}iccs/`,
          enableXfa: false,
          maxImageSize: 32 * 1024 * 1024,
          stopAtErrors: true,
        });
        return task.promise;
      })
      .then((value) => {
        if (value && active) setDocument(value);
      })
      .catch((error) => {
        if (active) setError(`PDF를 열 수 없습니다: ${String(error)}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [source, attempt]);
  useEffect(() => {
    if (!document || !canvas.current) return;
    let active = true,
      render: import("pdfjs-dist").RenderTask | undefined;
    setRendered(false);
    void document
      .getPage(page)
      .then((value) => {
        if (!active || !canvas.current) return;
        const viewport = value.getViewport({
          scale: Math.min(
            2,
            Math.max(
              0.3,
              (object.width - 32) / value.getViewport({ scale: 1 }).width,
            ),
          ),
        });
        canvas.current.width = Math.ceil(viewport.width);
        canvas.current.height = Math.ceil(viewport.height);
        render = value.render({ canvas: canvas.current, viewport });
        return render.promise;
      })
      .then(() => {
        if (active) {
          setRenderedPage(page);
          setRendered(true);
        }
      })
      .catch((error) => {
        if (active && error.name !== "RenderingCancelledException")
          setError(String(error));
      });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [document, page, object.width]);
  const anchor: Anchor = { kind: "pdf", page, sourceRef: url ?? undefined };
  return (
    <div className="pdf-object">
      <div className="data-actions">
        <button
          disabled={!document || page <= 1}
          onClick={() => setPage((value) => value - 1)}
        >
          이전 페이지
        </button>
        <label>
          페이지{" "}
          <input
            aria-label="PDF 페이지"
            type="number"
            min={1}
            max={document?.numPages ?? 1}
            value={page}
            disabled={!document}
            onChange={(e) =>
              setPage(
                Math.min(
                  document?.numPages ?? 1,
                  Math.max(1, Number(e.target.value) || 1),
                ),
              )
            }
          />
        </label>
        <span>/ {document?.numPages ?? "–"}</span>
        <button
          disabled={!document || page >= (document?.numPages ?? 1)}
          onClick={() => setPage((value) => value + 1)}
        >
          다음 페이지
        </button>
      </div>
      {!url ? (
        <p>속성에서 PDF URL을 입력하거나 파일을 첨부하세요.</p>
      ) : loading || sourceLoading ? (
        <p role="status">PDF를 불러오는 중…</p>
      ) : sourceError || error ? (
        <div className="media-recovery">
          <p role="alert">
            {sourceError || error} · 원본을 확인하거나 다른 PDF로 바꿔 보세요.
            외부 URL은 CORS 허용이 필요합니다.
          </p>
          <button type="button" onClick={retry}>
            PDF 다시 불러오기
          </button>
        </div>
      ) : (
        <div
          className="pdf-page"
          aria-busy={!rendered || renderedPage !== page}
        >
          <canvas
            ref={canvas}
            aria-label={`PDF ${page}페이지`}
            data-rendered={rendered && renderedPage === page}
            style={{
              visibility:
                rendered && renderedPage === page ? "visible" : "hidden",
            }}
          />
        </div>
      )}
      <ReviewComments
        object={object}
        session={session}
        anchor={anchor}
        composeDisabled={
          !document ||
          !rendered ||
          renderedPage !== page ||
          !!error ||
          !!sourceError
        }
        onAnchor={(value) => {
          if (value.kind === "pdf" && value.sourceRef === url && document)
            setPage(Math.min(document.numPages, Math.max(1, value.page ?? 1)));
        }}
      />
      <p className="fine-print">
        페이지 렌더링만 지원합니다. PDF 스크립트·XFA·첨부 실행은 제공하지
        않습니다.
      </p>
    </div>
  );
}
export function TimedMediaObject(props: DataProps) {
  const { object, session } = props,
    { source, error, loading, retry, attempt, url } = useSource(props),
    media = useRef<HTMLMediaElement | null>(null),
    [failed, setFailed] = useState(false),
    [playing, setPlaying] = useState(false),
    [time, setTime] = useState(0),
    [duration, setDuration] = useState(0),
    [start, setStart] = useState("0"),
    [end, setEnd] = useState(""),
    [anchorError, setAnchorError] = useState("");
  useEffect(() => {
    setFailed(false);
    setPlaying(false);
    setTime(0);
    setDuration(0);
    setStart("0");
    setEnd("");
    setAnchorError("");
  }, [source, attempt]);
  let anchor: Anchor = { kind: "time", start: 0, sourceRef: url ?? undefined };
  let invalidAnchor = "";
  try {
    const a = parseTime(start),
      b = end ? parseTime(end) : undefined;
    if (b !== undefined && b < a)
      throw new Error("끝 시간이 시작보다 빠릅니다");
    if (
      duration > 0 &&
      Number.isFinite(duration) &&
      (a > duration || (b !== undefined && b > duration))
    )
      throw new Error("의견 시간이 원본 재생 길이를 벗어납니다");
    anchor = { ...anchor, start: a, ...(b !== undefined ? { end: b } : {}) };
  } catch (error) {
    invalidAnchor = String(error);
  }
  const common = {
    src: source || undefined,
    controls: true,
    preload: "metadata",
    onError: () => setFailed(true),
    onTimeUpdate: () => setTime(media.current?.currentTime ?? 0),
    onLoadedMetadata: () => setDuration(media.current?.duration ?? 0),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
  };
  return (
    <div className="timed-media-object">
      {source ? (
        <a
          href={source}
          target={url && !isStoredAsset(url) ? "_blank" : undefined}
          rel="noreferrer"
          download={url && isStoredAsset(url) ? object.title : undefined}
        >
          {url && isStoredAsset(url) ? "원본 파일 저장" : "원본 링크 열기"}
        </a>
      ) : null}
      {!url ? (
        <p>속성에서 미디어 URL을 입력하거나 파일을 첨부하세요.</p>
      ) : error || failed ? (
        <div className="media-recovery">
          <p role="alert">
            {error ||
              "미디어를 재생할 수 없습니다. 원본 파일·접근 권한·CORS·브라우저 코덱을 확인하세요."}
          </p>
          <button type="button" onClick={retry}>
            미디어 다시 불러오기
          </button>
        </div>
      ) : loading || !source ? (
        <p role="status">미디어를 불러오는 중…</p>
      ) : object.kind === "audio" ? (
        <audio
          key={attempt}
          ref={(element) => {
            media.current = element;
          }}
          {...common}
        />
      ) : (
        <video
          key={attempt}
          ref={(element) => {
            media.current = element;
          }}
          {...common}
        />
      )}
      <p aria-label="미디어 재생 시간">
        {formatTime(time)} /{" "}
        {Number.isFinite(duration) ? formatTime(duration) : "실시간"}
      </p>
      <p aria-live="polite" aria-label="이 기기 미디어 상태">
        {failed || error
          ? "이 기기에서 재생 오류"
          : playing
            ? "이 기기에서 재생 중"
            : "이 기기에서 일시 정지"}
      </p>
      <div className="data-actions">
        <label>
          시작
          <input
            aria-label="의견 시작 시간"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setAnchorError("");
            }}
            onBlur={() => {
              try {
                parseTime(start);
                setAnchorError("");
              } catch (error) {
                setAnchorError(String(error));
              }
            }}
          />
        </label>
        <label>
          끝 · 선택
          <input
            aria-label="의견 끝 시간"
            value={end}
            onChange={(e) => {
              setEnd(e.target.value);
              setAnchorError("");
            }}
          />
        </label>
        <button
          onClick={() => {
            setStart(formatTime(time));
            setEnd("");
            setAnchorError("");
          }}
        >
          현재 재생 위치 사용
        </button>
        <button
          onClick={() => {
            try {
              if (invalidAnchor) throw new Error(invalidAnchor);
              if (!media.current || failed || error)
                throw new Error("미디어를 먼저 불러오세요.");
              media.current.currentTime = anchor.start ?? 0;
              setAnchorError("");
            } catch (error) {
              setAnchorError(String(error));
            }
          }}
        >
          시간으로 이동
        </button>
      </div>
      {anchorError || invalidAnchor ? (
        <p role="alert">{anchorError || invalidAnchor}</p>
      ) : null}
      <ReviewComments
        object={object}
        session={session}
        anchor={anchor}
        composeDisabled={
          !!invalidAnchor ||
          !!anchorError ||
          failed ||
          !!error ||
          loading ||
          !source ||
          duration === 0
        }
        onAnchor={(value) => {
          if (
            value.kind === "time" &&
            value.sourceRef === url &&
            media.current
          ) {
            const target = value.start ?? 0;
            if (Number.isFinite(duration) && target > duration) {
              setAnchorError("의견 시간이 원본 재생 길이를 벗어납니다");
              return;
            }
            media.current.currentTime = target;
            setAnchorError("");
          }
        }}
      />
    </div>
  );
}
