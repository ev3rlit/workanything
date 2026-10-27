import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Maximize,
  Play,
  Presentation,
  X,
} from "lucide-react";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { resolveCanvasObjects } from "./design";
import {
  followCamera,
  frameLink,
  readFrameLink,
  setSlideOrder,
  slideFrames,
  validCamera,
  type CameraPresence,
} from "./teamModel";
import { slideHtml, slidesPdf } from "./presentation";
import "./team.css";
import StaticFrame from "./StaticFrame";
import { createPortal } from "react-dom";
import UiDesignViewer from "./UiDesignViewer";
type Camera = Pick<CameraPresence, "x" | "y" | "zoom">;
export default function TeamCanvasTools({
  session,
  state,
  selected,
  setSelected,
  camera,
  setCamera,
  surface,
  interactionRoot,
  projectId,
  title,
  enabled = true,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  setSelected: (ids: string[]) => void;
  camera: Camera;
  setCamera: (value: Camera) => void;
  surface: RefObject<HTMLDivElement | null>;
  interactionRoot?: RefObject<HTMLDivElement | null>;
  projectId: string;
  title: string;
  enabled?: boolean;
}) {
  const frames = useMemo(() => slideFrames(state.objects), [state.objects]);
  const [open, setOpen] = useState(false),
    [chosen, setChosen] = useState<string[] | null>(null),
    [active, setActive] = useState<string[] | null>(null),
    [position, setPosition] = useState(0),
    [follow, setFollow] = useState(""),
    [html, setHtml] = useState(""),
    [size, setSize] = useState({ width: 640, height: 360 }),
    [warnings, setWarnings] = useState<string[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [separate, setSeparate] = useState(false),
    [full, setFull] = useState(false);
  const stage = useRef<HTMLDivElement>(null),
    savedCamera = useRef<Camera | null>(null),
    cameraRef = useRef(camera);
  const [testing, setTesting] = useState(false);
  const savedSelection = useRef<string[] | null>(null),
    savedFocus = useRef<HTMLElement | null>(null);
  cameraRef.current = camera;
  const scopedFrames = frames.filter((f) =>
      (chosen ?? frames.map((o) => o.id)).includes(f.id),
    ),
    current = active
      ? frames.find((f) => f.id === active[position])
      : undefined;
  const focus = useCallback(
    (id: string) => {
      const object = resolveCanvasObjects(session.snapshot().objects).find(
          (o) => o.id === id,
        ),
        bounds = surface.current?.getBoundingClientRect();
      if (!object || !bounds) return false;
      const zoom = Math.max(
        0.05,
        Math.min(
          2,
          (bounds.width - 100) / object.width,
          (bounds.height - 140) / object.height,
        ),
      );
      setCamera({
        x: (bounds.width - object.width * zoom) / 2 - object.x * zoom,
        y: (bounds.height - object.height * zoom) / 2 - object.y * zoom,
        zoom,
      });
      setSelected([id]);
      return true;
    },
    [session, surface, setCamera, setSelected],
  );
  useEffect(() => {
    setTesting(false);
  }, [current?.id]);
  const stop = useCallback(() => {
    setActive(null);
    setTesting(false);
    if (savedSelection.current) {
      setSelected(savedSelection.current);
      savedSelection.current = null;
    }
    const focusTarget = savedFocus.current;
    savedFocus.current = null;
    requestAnimationFrame(() =>
      (focusTarget?.isConnected ? focusTarget : surface.current)?.focus({
        preventScroll: true,
      }),
    );
    session.presence({ presentation: { active: false } }, true);
    if (savedCamera.current) {
      setCamera(savedCamera.current);
      savedCamera.current = null;
    }
    if (document.fullscreenElement === stage.current)
      void document.exitFullscreen().catch(() => undefined);
  }, [session, setCamera, setSelected, surface]);
  const start = useCallback(
    (ids: string[]) => {
      if (!ids.length) {
        setError("발표할 최상위 프레임을 선택하세요.");
        return;
      }
      savedCamera.current ??= cameraRef.current;
      savedSelection.current ??= [...selected];
      savedFocus.current ??=
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setTesting(false);
      setFollow("");
      setActive(ids);
      setPosition(0);
      setOpen(false);
      setError("");
    },
    [selected],
  );
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (enabled && detail?.canvasId === session.canvasId)
        start([detail.objectId]);
    };
    window.addEventListener("workanything:ui-design-viewer", open);
    const exit = (event: Event) => {
      if (
        enabled &&
        (event as CustomEvent).detail?.canvasId === session.canvasId
      )
        stop();
    };
    window.addEventListener("workanything:ui-design-viewer-exit", exit);
    return () => {
      window.removeEventListener("workanything:ui-design-viewer", open);
      window.removeEventListener("workanything:ui-design-viewer-exit", exit);
    };
  }, [enabled, session, start, stop]);
  useEffect(() => {
    if (!enabled) return;
    // The shared presence transport throttles continuous motion and flushes its final value.
    const node = surface.current;
    if (!node) return;
    const publish = () => {
      const bounds = node.getBoundingClientRect();
      if (bounds.width && bounds.height)
        session.presence({
          camera: { ...camera, width: bounds.width, height: bounds.height },
        });
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    publish();
    return () => {
      observer.disconnect();
    };
  }, [enabled, camera, session, surface]);
  useEffect(() => {
    if (!enabled || !follow) return;
    const peer = state.peers.find((p) => p.clientId === follow),
      bounds = surface.current?.getBoundingClientRect();
    if (!peer || state.connection === "denied") {
      setFollow("");
      setNotice("참여자의 연결 또는 권한이 바뀌어 따라가기를 종료했습니다.");
      return;
    }
    if (bounds && validCamera(peer.camera)) {
      const next = followCamera(peer.camera, bounds.width, bounds.height),
        previous = cameraRef.current;
      if (
        Math.abs(next.x - previous.x) > 1e-6 ||
        Math.abs(next.y - previous.y) > 1e-6 ||
        Math.abs(next.zoom - previous.zoom) > 1e-6
      )
        setCamera(next);
    }
  }, [enabled, follow, state.peers, state.connection, setCamera, surface]);
  useEffect(() => {
    if (!enabled) return;
    const node = interactionRoot?.current ?? surface.current;
    if (!node) return;
    const cancel = (event: Event) => {
      if (
        (event.target as HTMLElement).closest(
          ".team-canvas-tools,.presentation-stage",
        )
      )
        return;
      setFollow("");
    };
    // Chrome portals stop React bubbling to avoid canvas gestures. Manual
    // controls must still end follow before their own pan/zoom is applied.
    node.addEventListener("pointerdown", cancel, true);
    node.addEventListener("wheel", cancel, true);
    return () => {
      node.removeEventListener("pointerdown", cancel, true);
      node.removeEventListener("wheel", cancel, true);
    };
  }, [enabled, surface, interactionRoot]);
  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      const link = readFrameLink(session.canvasId);
      if (!link?.id) return;
      if (focus(link.id) && link.present) start([link.id]);
    };
    if (state.connection === "online") update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [enabled, session.canvasId, state.connection, focus, start]);
  useEffect(() => {
    if (!enabled || !active) return;
    const ids = active.filter((id) => frames.some((f) => f.id === id));
    if (!ids.length) {
      stop();
      setNotice("발표 범위의 프레임이 삭제되어 발표를 종료했습니다.");
    } else if (ids.length !== active.length) {
      setActive(ids);
      setPosition((i) => Math.min(i, ids.length - 1));
      setNotice("삭제된 프레임을 발표 범위에서 제외했습니다.");
    }
  }, [enabled, frames, active, stop]);
  useEffect(() => {
    if (!enabled || !current) return;
    focus(current.id);
    session.presence(
      { presentation: { active: true, frameId: current.id } },
      true,
    );
    const controller = new AbortController();
    setHtml("");
    setWarnings([]);
    if (current.kind === "ui-design") return () => controller.abort();
    void slideHtml(current, session, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setHtml(result.html);
          setSize({ width: result.width, height: result.height });
          setWarnings(result.warnings);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [enabled, current, focus, session]);
  useEffect(
    () => () => session.presence({ presentation: { active: false } }, true),
    [session],
  );
  useEffect(() => {
    if (!enabled || !active) return;
    const key = (event: KeyboardEvent) => {
      if (testing && event.key !== "Escape") return;
      if (
        event.key !== "Escape" &&
        (event.target as HTMLElement).closest(".ui-design-viewer")
      )
        return;
      if (
        event.isComposing ||
        (event.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"],.browser-keyboard',
        )
      )
        return;
      if (
        [
          "Escape",
          "ArrowRight",
          "ArrowLeft",
          "PageDown",
          "PageUp",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === "Escape") stop();
        else if (event.key === "Home") setPosition(0);
        else if (event.key === "End") setPosition(active.length - 1);
        else
          setPosition((i) =>
            Math.max(
              0,
              Math.min(
                active.length - 1,
                i + (["ArrowLeft", "PageUp"].includes(event.key) ? -1 : 1),
              ),
            ),
          );
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [enabled, active, stop, testing]);
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const copy = async (id: string, view: boolean) => {
    try {
      await navigator.clipboard.writeText(
        frameLink(session.canvasId, id, view, false, session.auth.serverUrl),
      );
      setNotice(
        view
          ? "보기 모드 프레임 링크를 복사했습니다. 프로젝트 권한은 별도로 필요합니다."
          : "프레임 링크를 복사했습니다.",
      );
    } catch {
      setNotice(
        frameLink(session.canvasId, id, view, false, session.auth.serverUrl),
      );
    }
  };
  const move = (id: string, step: number) => {
    const ids = frames.map((f) => f.id),
      index = ids.indexOf(id),
      next = index + step;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    try {
      setSlideOrder(session, ids);
    } catch (err) {
      setError(err instanceof Error ? err.message : "순서 변경 실패");
    }
  };
  const pdf = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await slidesPdf(
          scopedFrames,
          session,
          projectId,
          title,
          separate,
          1,
        ),
        blob = new Blob([new Uint8Array(result.file.bytes)], {
          type: result.file.type,
        }),
        url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = result.file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setWarnings(result.warnings);
      setNotice(
        `${scopedFrames.length}개 슬라이드를 ${separate ? "개별 PDF ZIP" : "한 PDF의 페이지"}로 출력했습니다.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDF 출력 실패");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div
        className="team-canvas-tools"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          className="secondary"
          aria-label="발표·검토 순서"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Presentation size={16} />
          발표·검토
        </button>
        <label>
          <span className="sr-only">참여자 따라가기</span>
          <select
            aria-label="참여자 따라가기"
            value={follow}
            onChange={(e) => {
              setFollow(e.target.value);
              if (e.target.value)
                setNotice(
                  "내 화면만 참여자의 카메라를 따라갑니다. 캔버스를 조작하면 종료됩니다.",
                );
            }}
          >
            <option value="">내 화면</option>
            {state.peers.map((p) => (
              <option key={p.clientId} value={p.clientId}>
                {p.name}
                {p.presentation?.active ? " · 발표 중" : ""} 따라가기
              </option>
            ))}
          </select>
        </label>
        {follow ? (
          <button onClick={() => setFollow("")}>따라가기 종료</button>
        ) : null}
        {open ? (
          <aside className="presentation-panel" aria-label="발표 설정">
            <header>
              <h2>프레임 검토 순서</h2>
              <button
                aria-label="발표 설정 닫기"
                onClick={() => setOpen(false)}
              >
                <X size={17} />
              </button>
            </header>
            <p>
              문서·다이어그램·프레임·UI 시안을 함께 발표합니다. 순서는 팀 문서에
              저장되며 실행 취소할 수 있습니다.
            </p>
            <div className="team-actions">
              <button onClick={() => setChosen(frames.map((f) => f.id))}>
                전체 선택
              </button>
              <button
                onClick={() =>
                  setChosen(
                    frames
                      .filter((f) => selected.includes(f.id))
                      .map((f) => f.id),
                  )
                }
              >
                캔버스 선택만
              </button>
            </div>
            <ol>
              {frames.map((f, i) => (
                <li key={f.id}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`${f.title} 발표 선택`}
                      checked={(chosen ?? frames.map((o) => o.id)).includes(
                        f.id,
                      )}
                      onChange={(e) =>
                        setChosen((value) =>
                          e.target.checked
                            ? [...(value ?? frames.map((o) => o.id)), f.id]
                            : (value ?? frames.map((o) => o.id)).filter(
                                (id) => id !== f.id,
                              ),
                        )
                      }
                    />
                    <span>
                      {i + 1}. {f.title}
                    </span>
                  </label>
                  <button
                    aria-label={`${f.title} 위로`}
                    disabled={!session.editable || i === 0}
                    onClick={() => move(f.id, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    aria-label={`${f.title} 아래로`}
                    disabled={!session.editable || i === frames.length - 1}
                    onClick={() => move(f.id, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    aria-label={`${f.title} 프레임으로 이동`}
                    onClick={() => focus(f.id)}
                  >
                    이동
                  </button>
                  <button
                    aria-label={`${f.title} 링크 복사`}
                    onClick={() => void copy(f.id, false)}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    aria-label={`${f.title} 보기 링크 복사`}
                    onClick={() => void copy(f.id, true)}
                  >
                    보기 링크
                  </button>
                </li>
              ))}
            </ol>
            {!frames.length ? (
              <p>
                발표할 최상위 프레임이 없습니다. 캔버스에 디자인 프레임이나
                섹션을 추가하세요.
              </p>
            ) : null}
            <div className="team-actions">
              <button
                className="primary"
                disabled={!scopedFrames.length}
                onClick={() => start(scopedFrames.map((f) => f.id))}
              >
                <Play size={15} />
                {scopedFrames.length}개 선택 발표
              </button>
              <button
                className="secondary"
                disabled={busy || !scopedFrames.length}
                onClick={() => void pdf()}
              >
                <Download size={15} />
                {busy ? "출력 중…" : "선택 PDF 출력"}
              </button>
            </div>
            <label className="team-check">
              <input
                type="checkbox"
                checked={separate}
                onChange={(e) => setSeparate(e.target.checked)}
              />
              슬라이드별 PDF를 ZIP으로 저장
            </label>
          </aside>
        ) : null}
      </div>
      {notice && !active ? (
        <div className="team-toast" role="status">
          {notice}
          <button aria-label="발표 알림 닫기" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="team-toast error-banner" role="alert">
          {error}
          <button aria-label="발표 오류 닫기" onClick={() => setError("")}>
            <X size={14} />
          </button>
        </div>
      ) : null}
      {warnings.length && !active ? (
        <div className="presentation-warnings">
          출력 참고: {warnings.join(" · ")}
        </div>
      ) : null}
      {active
        ? createPortal(
            <div
              className="presentation-stage"
              ref={stage}
              role="region"
              aria-label="프레임 발표"
              onPointerDown={(e) => e.stopPropagation()}
              tabIndex={-1}
            >
              <header>
                <div>
                  <strong>{current?.title ?? "프레임 없음"}</strong>
                  <span>
                    {position + 1} / {active.length} ·{" "}
                    {testing ? "시안 테스트" : "발표"}
                  </span>
                </div>
                <button
                  aria-label="발표 전체 화면"
                  onClick={() =>
                    void (
                      full
                        ? document.exitFullscreen()
                        : stage.current?.requestFullscreen()
                    )?.catch(() =>
                      setError(
                        "전체 화면을 열 수 없습니다. 브라우저 권한을 확인하세요.",
                      ),
                    )
                  }
                >
                  <Maximize size={18} />
                  {full ? "화면 복귀" : "전체 화면"}
                </button>
                <button aria-label="발표 종료" onClick={stop}>
                  <X size={19} />
                  종료
                </button>
              </header>
              <div className="presentation-slide">
                {current?.kind === "ui-design" ? (
                  <UiDesignViewer
                    key={current.id}
                    object={current}
                    session={session}
                    onMode={setTesting}
                  />
                ) : html ? (
                  <StaticFrame
                    title={`발표 슬라이드 ${current?.title}`}
                    html={html}
                    width={size.width}
                    height={size.height}
                  />
                ) : (
                  <p role="status">슬라이드를 준비하는 중…</p>
                )}
              </div>
              <footer>
                <button
                  aria-label="이전 슬라이드"
                  disabled={position === 0}
                  onClick={() => setPosition((i) => i - 1)}
                >
                  <ChevronLeft size={18} />
                  이전
                </button>
                <span>← → 이동 · Home / End · Esc 종료</span>
                <button
                  aria-label="다음 슬라이드"
                  disabled={position === active.length - 1}
                  onClick={() => setPosition((i) => i + 1)}
                >
                  다음
                  <ChevronRight size={18} />
                </button>
              </footer>
              {warnings.length ? (
                <p className="presentation-warnings">
                  정적 보기 참고: {warnings.join(" · ")}
                </p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
