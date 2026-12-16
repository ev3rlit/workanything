import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useId,
  useLayoutEffect,
  useState,
  type RefObject,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Maximize,
  Play,
  Presentation,
  X,
  Plus,
  MoreHorizontal,
} from "lucide-react";
import EditorMenu from "./EditorMenu";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { resolveCanvasObjects } from "./design";
import {
  followCamera,
  frameLink,
  readFrameLink,
  setSlideOrder,
  slideFrames,
  selectedSlides,
  validCamera,
  type CameraPresence,
} from "./teamModel";
import { slideHtml } from "./presentation";
import "./team.css";
import "./presentation-controls.css";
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
  presentationSelection: chosen,
  setPresentationSelection: setChosen,
  settingsRequest = 0,
  onAddArea,
  enabled = true,
  controlsHost,
  headerActive = true,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  setSelected: (ids: string[]) => void;
  camera: Camera;
  setCamera: (value: Camera) => void;
  surface: RefObject<HTMLDivElement | null>;
  interactionRoot?: RefObject<HTMLDivElement | null>;
  presentationSelection: string[] | null;
  setPresentationSelection: Dispatch<SetStateAction<string[] | null>>;
  settingsRequest?: number;
  onAddArea: () => void;
  enabled?: boolean;
  controlsHost?: HTMLElement | null;
  headerActive?: boolean;
}) {
  const frames = useMemo(() => slideFrames(state.objects), [state.objects]);
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const handledSettings = useRef(0);
  const [open, setOpen] = useState(false),
    [active, setActive] = useState<string[] | null>(null),
    [position, setPosition] = useState(0),
    [follow, setFollow] = useState(""),
    [html, setHtml] = useState(""),
    [size, setSize] = useState({ width: 640, height: 360 }),
    [warnings, setWarnings] = useState<string[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [full, setFull] = useState(false);
  const stage = useRef<HTMLDivElement>(null),
    savedCamera = useRef<Camera | null>(null),
    cameraRef = useRef(camera);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (!headerActive) setOpen(false);
  }, [headerActive]);
  const positionSettings = useCallback(() => {
    const node = panel.current;
    const button = trigger.current;
    if (!node || !button || !node.matches(":popover-open")) return;
    const anchor = button.getBoundingClientRect();
    node.style.width = `${Math.min(frames.length ? 400 : 300, window.innerWidth - 24)}px`;
    node.style.maxHeight = `${Math.max(120, window.innerHeight - 84)}px`;
    const bounds = node.getBoundingClientRect();
    node.style.left = `${Math.max(12, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 12))}px`;
    node.style.top = `${Math.max(12, Math.min(anchor.bottom + 8, window.innerHeight - bounds.height - 12))}px`;
  }, [frames.length]);
  useLayoutEffect(() => {
    if (
      !settingsRequest ||
      handledSettings.current === settingsRequest ||
      !headerActive ||
      !enabled ||
      !panel.current
    )
      return;
    handledSettings.current = settingsRequest;
    if (!panel.current.matches(":popover-open")) panel.current.showPopover();
    // Native toggle is queued; place synchronously to avoid a frame at the
    // popover's static position, especially when reopening on narrow screens.
    positionSettings();
  }, [settingsRequest, headerActive, enabled, controlsHost, positionSettings]);
  useLayoutEffect(() => {
    const node = panel.current;
    const button = trigger.current;
    if (!open || !node || !button) return;
    positionSettings();
    if (!node.contains(document.activeElement))
      node
        .querySelector<HTMLButtonElement>("button")
        ?.focus({ preventScroll: true });
    const observer = new ResizeObserver(positionSettings);
    observer.observe(node);
    observer.observe(button);
    window.addEventListener("resize", positionSettings);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", positionSettings);
    };
  }, [open, controlsHost, positionSettings]);
  const savedSelection = useRef<string[] | null>(null),
    savedFocus = useRef<HTMLElement | null>(null);
  cameraRef.current = camera;
  const scopedFrames = useMemo(
    () => selectedSlides(state.objects, chosen),
    [state.objects, chosen],
  );
  const current = active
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
    requestAnimationFrame(() => {
      const target =
        focusTarget?.isConnected &&
        !focusTarget.closest("[hidden], [popover]:not(:popover-open)") &&
        focusTarget.getClientRects().length
          ? focusTarget
          : trigger.current?.isConnected && !trigger.current.disabled
            ? trigger.current
            : surface.current;
      target?.focus({ preventScroll: true });
    });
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
        setError("발표할 화면을 선택하세요.");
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
      if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
      setError("");
    },
    [selected],
  );
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!enabled || detail?.canvasId !== session.canvasId) return;
      if (Array.isArray(detail.items)) {
        const eligible = new Set(frames.map((frame) => frame.id));
        const order = [...new Set<string>(detail.items)];
        if (order.length && order.every((id) => eligible.has(id))) start(order);
      } else if (typeof detail.objectId === "string") {
        start([detail.objectId]);
      }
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
  }, [enabled, session, start, stop, frames]);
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
  const closeSettings = () => {
    if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
    (trigger.current && !trigger.current.disabled
      ? trigger.current
      : surface.current
    )?.focus({ preventScroll: true });
  };
  const controls = (
    <div
      className="team-canvas-tools"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        className="icon-button presentation-trigger"
        data-empty={!frames.length || undefined}
        ref={trigger}
        aria-label="발표 시작"
        aria-description={
          !frames.length
            ? "발표할 화면 없음"
            : !scopedFrames.length
              ? "발표할 화면을 선택하세요"
              : undefined
        }
        title={
          !frames.length
            ? "발표할 화면 없음"
            : !scopedFrames.length
              ? "발표할 화면을 선택하세요"
              : "발표 시작"
        }
        disabled={!enabled || !scopedFrames.length}
        onClick={() => start(scopedFrames.map((frame) => frame.id))}
      >
        <Presentation size={18} />
      </button>
      {follow ? (
        <button onClick={() => setFollow("")}>따라가기 종료</button>
      ) : null}
      <aside
        ref={panel}
        id={panelId}
        popover="auto"
        className="presentation-panel presentation-config"
        aria-label="발표 구성"
        onToggle={(event) =>
          setOpen(event.currentTarget.matches(":popover-open"))
        }
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            closeSettings();
          }
          event.stopPropagation();
        }}
      >
        <header>
          <h2>발표 구성</h2>
          <button
            aria-label="발표 구성 닫기"
            title="닫기"
            onClick={closeSettings}
          >
            <X size={17} />
          </button>
        </header>
        {state.peers.length > 0 || follow ? (
          <label className="presentation-follow">
            참여자 따라가기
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
              {state.peers.map((peer) => (
                <option key={peer.clientId} value={peer.clientId}>
                  {peer.name}
                  {peer.presentation?.active ? " · 발표 중" : ""} 따라가기
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {frames.length > 1 ? (
          <div className="presentation-selection-actions">
            <button onClick={() => setChosen(frames.map((f) => f.id))}>
              전체 선택
            </button>
            <button
              disabled={!frames.some((frame) => selected.includes(frame.id))}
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
        ) : null}
        {frames.length ? (
          <ol className="presentation-order-list">
            {frames.map((f, i) => (
              <li key={f.id}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={`${f.title} 발표 선택`}
                    checked={(chosen ?? frames.map((o) => o.id)).includes(f.id)}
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
                  <span className="presentation-order-number">{i + 1}</span>
                </label>
                <button
                  className="presentation-frame-name"
                  aria-label={`${f.title}로 이동`}
                  title={f.title}
                  onClick={() => focus(f.id)}
                >
                  {f.title}
                </button>
                {session.editable && frames.length > 1 ? (
                  <>
                    <button
                      aria-label={`${f.title} 위로`}
                      title="위로"
                      disabled={!session.editable || i === 0}
                      onClick={() => move(f.id, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      aria-label={`${f.title} 아래로`}
                      title="아래로"
                      disabled={!session.editable || i === frames.length - 1}
                      onClick={() => move(f.id, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                  </>
                ) : null}
                <EditorMenu
                  label={`${f.title} 작업`}
                  compact
                  icon={<MoreHorizontal size={16} />}
                >
                  {(close) => (
                    <>
                      <button
                        onClick={() => {
                          void copy(f.id, false);
                          close();
                        }}
                      >
                        <Copy size={15} />
                        링크 복사
                      </button>
                      <button
                        onClick={() => {
                          void copy(f.id, true);
                          close();
                        }}
                      >
                        <Copy size={15} />
                        보기 링크 복사
                      </button>
                    </>
                  )}
                </EditorMenu>
              </li>
            ))}
          </ol>
        ) : null}
        {!frames.length ? (
          <div className="presentation-config-empty">
            <p>발표할 화면이 없습니다.</p>
            {session.editable ? (
              <button
                onClick={() => {
                  onAddArea();
                  closeSettings();
                }}
              >
                <Plus size={16} />
                발표 영역 추가
              </button>
            ) : null}
          </div>
        ) : null}
        {frames.length ? (
          <div className="presentation-config-footer">
            <button
              className="primary"
              aria-label="선택한 화면 발표"
              title="선택한 화면 발표"
              disabled={!scopedFrames.length}
              onClick={() => start(scopedFrames.map((f) => f.id))}
            >
              <Play size={15} />
            </button>
          </div>
        ) : null}
      </aside>
    </div>
  );
  return (
    <>
      {controlsHost && headerActive
        ? createPortal(controls, controlsHost)
        : null}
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
                    {position + 1} / {active.length}
                    {testing ? " · 시안 테스트" : ""}
                  </span>
                </div>
                <button
                  aria-label="발표 전체 화면"
                  title={full ? "화면 복귀" : "전체 화면"}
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
                </button>
                <button
                  aria-label="발표 종료"
                  title="발표 종료 (Esc)"
                  onClick={stop}
                >
                  <X size={19} />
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
              {active.length > 1 ? (
                <footer>
                  <button
                    aria-label="이전 슬라이드"
                    title="이전 슬라이드 (←)"
                    disabled={position === 0}
                    onClick={() => setPosition((i) => i - 1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <button
                    aria-label="다음 슬라이드"
                    title="다음 슬라이드 (→)"
                    disabled={position === active.length - 1}
                    onClick={() => setPosition((i) => i + 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </footer>
              ) : null}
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
