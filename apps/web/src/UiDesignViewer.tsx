import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { readUiDesign, resolveUiDesign, type MockValue } from "./uiDesign";
import UiDesignFrame, { type DesignFrameMessage } from "./UiDesignFrame";
import { designView } from "./uiDesignSession";
import "./ui-design.css";

const deviceHeight = 800;

/** One content engine inside the existing presentation frame; state never enters the document. */
export default function UiDesignViewer({
  object,
  session,
  onMode,
  study,
}: {
  object: CanvasObject;
  session: DocumentSession;
  onMode: (test: boolean) => void;
  study?: {
    screens: readonly CanvasObject[];
    observe: (
      screen: string,
      action: "click" | "change" | "submit" | "navigate" | "back" | "reset",
      target?: string,
    ) => void;
    close: () => void;
  };
}) {
  const [snapshot, setSnapshot] = useState(() =>
    structuredClone(study ? [...study.screens] : session.snapshot().objects),
  );
  const [mode, setMode] = useState<"present" | "test">(
      study ? "test" : "present",
    ),
    [current, setCurrent] = useState(object.id),
    [width, setWidth] = useState(() =>
      study ? 390 : designView(session, object).width,
    );
  const [history, setHistory] = useState<
      { id: string; restore: [string, MockValue | undefined][] }[]
    >([]),
    [mock, setMock] = useState<Record<string, MockValue>>({}),
    [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    // The toolbar can wrap and the presentation may occupy a split pane.
    // Use the content box so the frame also clears the viewer's padding.
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const { width, height } = contentRect;
      if (width > 0 && height > 0) setAvailable({ width, height });
    });
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  const [full, setFull] = useState(false),
    [height, setHeight] = useState(900);
  const target = snapshot.find(
    (value) => value.id === (mode === "present" ? object.id : current),
  );
  const resolved = useMemo(() => {
    try {
      return {
        design: target ? resolveUiDesign(target, snapshot) : null,
        error: "",
      };
    } catch (failure) {
      return { design: null, error: String(failure) };
    }
  }, [snapshot, target]);
  const liveObjects = session.snapshot().objects;
  const changed = useMemo(
    () =>
      JSON.stringify(
        liveObjects.filter((value) => value.kind === "ui-design"),
      ) !==
      JSON.stringify(snapshot.filter((value) => value.kind === "ui-design")),
    [liveObjects, snapshot],
  );
  const reset = () => {
    study?.observe(current, "reset");
    setCurrent(object.id);
    setHistory([]);
    setMock({});
    setError("");
  };
  const receive = (message: DesignFrameMessage) => {
    if (message.type === "viewerEscape") {
      if (study) {
        study.close();
        return;
      }
      if (mode === "test") {
        setMode("present");
        onMode(false);
      } else
        window.dispatchEvent(
          new CustomEvent("workanything:ui-design-viewer-exit", {
            detail: { canvasId: session.canvasId },
          }),
        );
      return;
    }
    if (
      mode === "present" &&
      message.type === "pageScroll" &&
      container.current
    ) {
      const page = container.current,
        key = message.key;
      if (key === "Home" || key === "End")
        page.scrollTo(0, key === "Home" ? 0 : page.scrollHeight);
      else
        page.scrollBy(
          0,
          (key === "ArrowUp" || key === "PageUp" ? -1 : 1) *
            (key?.startsWith("Arrow") ? 40 : page.clientHeight * 0.9),
        );
      return;
    }
    if (message.type === "measure" && message.height) setHeight(message.height);
    if (mode !== "test") return;
    if (
      message.type === "interaction" &&
      message.id &&
      (message.key === "click" ||
        message.key === "change" ||
        message.key === "submit")
    )
      study?.observe(current, message.key, message.id);
    if (message.state) setMock(message.state);
    if (message.type === "navigate") {
      if (
        !snapshot.some(
          (value) => value.id === message.target && value.kind === "ui-design",
        )
      ) {
        setError(
          "연결된 화면이 없습니다. 편집 화면에서 전환 대상을 복구하세요.",
        );
        return;
      }
      let destination = snapshot.find((value) => value.id === message.target),
        overrides: Record<string, MockValue> = {};
      const visited = new Set<string>();
      while (
        destination &&
        readUiDesign(destination)?.baseId &&
        !visited.has(destination.id) &&
        visited.size < 16
      ) {
        visited.add(destination.id);
        const design = readUiDesign(destination)!;
        overrides = { ...design.initialState, ...overrides };
        destination = snapshot.find((value) => value.id === design.baseId);
      }
      const before = message.state ?? mock;
      const restore: [string, MockValue | undefined][] = Object.keys(
        overrides,
      ).map((key) => [
        key,
        Object.hasOwn(before, key) ? before[key] : undefined,
      ]);
      setMock({ ...before, ...overrides });
      setHistory((previous) => [...previous, { id: current, restore }]);
      study?.observe(current, "navigate", message.target);
      setCurrent(message.target!);
      setError("");
      container.current?.scrollTo(0, 0);
    } else if (message.type === "back") back();
    else if (message.type === "reset") reset();
  };
  const back = () => {
    if (history.length) {
      const previous = history[history.length - 1];
      study?.observe(current, "back", previous.id);
      setCurrent(previous.id);
      setMock((current) => {
        const next = { ...current };
        for (const [key, value] of previous.restore) {
          if (value === undefined) delete next[key];
          else next[key] = value;
        }
        return next;
      });
      setHistory(history.slice(0, -1));
    }
  };
  const frameHeight = mode === "test" ? deviceHeight : height;
  // Keep the device's CSS viewport fixed while resizing its outside frame.
  // On very short screens allow scrolling before controls get too small.
  const fitHeight = available.height / frameHeight;
  const scale = available.width
    ? Math.min(
        1,
        available.width / width,
        mode === "test" ? Math.max(0.75, fitHeight) : full ? fitHeight : 1,
      )
    : 1;
  return (
    <div
      className="ui-design-viewer"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div
        className="ui-design-viewer-tools"
        role="toolbar"
        aria-label="시안 발표와 테스트"
      >
        {!study ? (
          <>
            <button
              aria-pressed={mode === "present"}
              onClick={() => {
                setMode("present");
                onMode(false);
              }}
            >
              발표
            </button>
            <button
              aria-pressed={mode === "test"}
              onClick={() => {
                setMode("test");
                setFull(false);
                onMode(true);
              }}
            >
              시안 테스트
            </button>
          </>
        ) : null}
        <label>
          기기
          <select
            aria-label="뷰어 기기 보기"
            value={width}
            onChange={(event) => setWidth(Number(event.target.value))}
          >
            <option value={390}>모바일</option>
            <option value={768}>태블릿</option>
            <option value={1440}>데스크톱</option>
            {![390, 768, 1440].includes(width) ? (
              <option value={width}>{width}px</option>
            ) : null}
          </select>
        </label>
        {mode === "test" ? (
          <>
            <button onClick={back} disabled={!history.length}>
              뒤로
            </button>
            <button onClick={reset}>테스트 초기화</button>
            {!study ? (
              <span>개인 모의 상태 · 실제 서비스 호출 없음</span>
            ) : null}
          </>
        ) : (
          <button
            aria-pressed={full}
            onClick={() => setFull((value) => !value)}
          >
            {full ? "폭 맞춤" : "전체 페이지"}
          </button>
        )}
        <span>{target?.title}</span>
        {changed && !study ? (
          <button
            onClick={() => {
              setSnapshot(structuredClone(session.snapshot().objects));
              reset();
            }}
          >
            원본이 변경됨 · 최신 시안으로 다시 시작
          </button>
        ) : null}
      </div>
      {error || resolved.error ? (
        <p role="alert">{error || resolved.error}</p>
      ) : null}
      <div
        className="ui-design-viewer-page"
        ref={container}
        tabIndex={0}
        aria-label={
          mode === "test" ? "시안 테스트 기기" : "시안 전체 페이지 발표"
        }
      >
        {resolved.design ? (
          <div
            style={{
              width: width * scale,
              height: frameHeight * scale,
              overflow: "clip",
              margin: "0 auto",
            }}
          >
            <div
              style={{
                width,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              <UiDesignFrame
                title={`시안 ${mode === "test" ? "테스트" : "발표"} ${target?.title}`}
                design={resolved.design}
                session={session}
                mode={mode}
                width={width}
                height={frameHeight}
                viewportHeight={deviceHeight}
                state={mode === "test" ? mock : undefined}
                onMessage={receive}
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
