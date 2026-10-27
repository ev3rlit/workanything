import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Play, RotateCcw, X } from "lucide-react";
import { ProgressiveFrame } from "./progressiveRenderer";
import {
  createPlayer,
  prototypeFlowScreens,
  stepPlayer,
  validateScreen,
  type UiAction,
  type UiPlayer,
  type UiScreen,
} from "./progressiveUi";
import { updateMockInputs, type MockInputs } from "./progressiveMockInputs";
import { sameUiContext } from "./uiDraftApplication";
import "./ui-prototype-player.css";

export type UiPrototypePlayerProps = {
  initial: UiPlayer;
  currentScreens: readonly UiScreen[];
  viewports: Readonly<Record<string, { width: number; height: number }>>;
  onClose: () => void;
  /** Return a freshly captured player when the parent reads a newer authoritative snapshot. */
  onRestart: (startId: string) => void | UiPlayer | Promise<void | UiPlayer>;
  privatePreview?: boolean;
  fallbackFocus?: HTMLElement | null;
};
function screenName(screen?: UiScreen) {
  const heading =
    screen &&
    Object.values(screen.ui?.elements ?? {}).find(
      (element) => element?.type === "Heading",
    );
  const text = heading?.props?.text;
  return typeof text === "string" && text.trim()
    ? text
    : (screen?.screenId ?? "없는 화면");
}
function sortedScreens(screens: readonly UiScreen[]) {
  return [...screens].sort((a, b) =>
    a.screenId < b.screenId ? -1 : a.screenId > b.screenId ? 1 : 0,
  );
}
function fallbackViewports(
  screens: readonly UiScreen[],
  viewports: UiPrototypePlayerProps["viewports"],
) {
  return Object.fromEntries(
    screens
      .filter((screen) => !screen.viewport)
      .map((screen) => [
        screen.screenId,
        viewports[screen.screenId] ?? { width: 420, height: 560 },
      ]),
  );
}
function restoreFocus(previous: Element | null, fallback?: HTMLElement | null) {
  const dialogs = [
    ...document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
  ];
  const top = dialogs.at(-1);
  for (const target of [previous, fallback]) {
    if (
      !(target instanceof HTMLElement) ||
      target === document.body ||
      !target.isConnected ||
      target.closest("[hidden],[inert]") ||
      !target.getClientRects().length ||
      getComputedStyle(target).visibility === "hidden" ||
      (top && !top.contains(target))
    )
      continue;
    target.focus({ preventScroll: true });
    return;
  }
}
export default function UiPrototypePlayer({
  initial,
  currentScreens,
  viewports,
  onClose,
  onRestart,
  privatePreview = false,
  fallbackFocus,
}: UiPrototypePlayerProps) {
  const [player, setPlayer] = useState(() => structuredClone(initial));
  const [inputs, setInputs] = useState<MockInputs>({});
  const [frozenViewports, setFrozenViewports] = useState(() =>
    structuredClone(viewports),
  );
  const [startId, setStartId] = useState(initial.start);
  const [previewWidth, setPreviewWidth] = useState<number | "fluid" | null>(
    null,
  );
  const [restartError, setRestartError] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [modalReady, setModalReady] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const fallback = useRef(fallbackFocus);
  const composing = useRef(false),
    live = useRef(true),
    restartEpoch = useRef(0);
  const current = player.screens.find(
    (screen) => screen.screenId === player.current,
  );
  const viewport = current?.viewport ??
    frozenViewports[player.current] ?? { width: 420, height: 560 };
  const currentFlow = useMemo(
    () => prototypeFlowScreens(currentScreens, player.start),
    [currentScreens, player.start],
  );
  const startScreens = useMemo(() => {
    const valid = new Set(
      currentScreens.filter((screen) => !validateScreen(screen).length),
    );
    return currentScreens.filter((screen) => {
      if (!valid.has(screen)) return false;
      const flow = prototypeFlowScreens(currentScreens, screen.screenId);
      return (
        flow.every((item) => valid.has(item)) &&
        new Set(flow.map((item) => item.screenId)).size === flow.length
      );
    });
  }, [currentScreens]);
  const stale =
    !sameUiContext(sortedScreens(player.screens), sortedScreens(currentFlow)) ||
    !sameUiContext(
      fallbackViewports(player.screens, frozenViewports),
      fallbackViewports(currentFlow, viewports),
    );
  const send = (action: UiAction) => {
    setInputs((previous) => updateMockInputs(previous, player.screens, action));
    setPlayer((previous) => stepPlayer(previous, action));
  };
  const input = (screenId: string, elementId: string, value: unknown) => {
    if (
      value === null ||
      ["string", "number", "boolean"].includes(typeof value)
    )
      setInputs((previous) => ({
        ...previous,
        [screenId]: { ...previous[screenId], [elementId]: value },
      }));
  };
  const press = (screen: UiScreen, elementId: string) => {
    for (const interaction of Object.values(screen.interactions))
      if (interaction.elementId === elementId) send(interaction.action);
  };
  const escape = () => {
    if (composing.current) return;
    if (player.overlays.length) send({ type: "closeOverlay" });
    else onClose();
  };
  const restart = async () => {
    if (restarting) return;
    const epoch = ++restartEpoch.current;
    setRestartError("");
    setRestarting(true);
    try {
      const captured = createPlayer(
        prototypeFlowScreens(currentScreens, startId),
        startId,
      );
      const supplied = await onRestart(startId);
      if (!live.current || epoch !== restartEpoch.current) return;
      setPlayer(structuredClone(supplied ?? captured));
      setInputs({});
      setFrozenViewports(structuredClone(viewports));
    } catch (failure) {
      if (live.current && epoch === restartEpoch.current)
        setRestartError(
          `새 기준으로 시작하지 못했습니다. 기존 시연과 입력은 유지했습니다. ${failure instanceof Error ? failure.message : String(failure)}`,
        );
    } finally {
      if (live.current && epoch === restartEpoch.current) setRestarting(false);
    }
  };
  useEffect(() => {
    const node = dialog.current;
    live.current = true;
    node?.showModal();
    setModalReady(true);
    return () => {
      live.current = false;
      restartEpoch.current++;
      node?.close();
      queueMicrotask(() => restoreFocus(opener.current, fallback.current));
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="pui-player ui-prototype-player"
      aria-label="UI 프로토타입 Play"
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        escape();
      }}
    >
      <header className="pui-player-toolbar">
        <strong>프로토타입</strong>
        <label className="ui-prototype-start">
          다시 시작할 화면
          <select
            aria-label="시연 시작 화면"
            value={startId}
            disabled={restarting}
            onChange={(event) => setStartId(event.target.value)}
          >
            {!startScreens.some((screen) => screen.screenId === startId) ? (
              <option value={startId} disabled>
                {currentScreens.some((screen) => screen?.screenId === startId)
                  ? "시작할 수 없는 화면"
                  : "없어진 시작 화면"}{" "}
                · {startId}
              </option>
            ) : null}
            {startScreens.map((screen) => (
              <option key={screen.screenId} value={screen.screenId}>
                {screenName(screen)} · {screen.screenId.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <label className="pui-preview-width">
          시안 너비
          <select
            aria-label="시안 너비"
            value={previewWidth ?? "original"}
            onChange={(event) =>
              setPreviewWidth(
                event.target.value === "original"
                  ? null
                  : event.target.value === "fluid"
                    ? "fluid"
                    : Number(event.target.value),
              )
            }
          >
            <option value="original">원본 · {viewport.width}px</option>
            <option value="fluid">창 너비에 맞춤</option>
            {[320, 390, 768, 1200].map((width) => (
              <option key={width} value={width}>
                {width}px
              </option>
            ))}
          </select>
        </label>
        <div className="ui-prototype-toolbar-actions">
          <button
            type="button"
            className="secondary"
            disabled={restarting}
            onClick={() => void restart()}
          >
            <Play size={14} />
            선택한 화면에서 다시 시작
          </button>
          <button
            type="button"
            aria-label="시연 뒤로 가기"
            title="시연 뒤로 가기"
            disabled={!player.history.length && !player.overlays.length}
            onClick={() => send({ type: "back" })}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="시연 초기화"
            title="현재 고정 시연의 입력·방문·모달 초기화"
            onClick={() => send({ type: "resetFlow" })}
          >
            <RotateCcw size={16} />
          </button>
          <button
            type="button"
            aria-label="Play 종료"
            title="편집으로 돌아가기"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
      </header>
      <p className="ui-prototype-status">
        {privatePreview ? "개인 초안 시연 · 정식 적용 전" : "UI 모의 시연"} ·
        실제 서버·DB·기기 실행이나 HTML·IDE 실행이 아닙니다. 입력·방문
        기록·모달은 나에게만 보입니다.
      </p>
      {stale ? (
        <div className="ui-prototype-stale" role="status">
          <p>
            원본 화면 집합이나 기준 크기가 바뀌었습니다. 현재는 시작할 때 고정한
            시연입니다.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={restarting}
            onClick={() => void restart()}
          >
            최신 화면으로 다시 시작
          </button>
        </div>
      ) : null}
      {restartError || player.error ? (
        <p className="ui-prototype-error" role="alert">
          {restartError || player.error}
        </p>
      ) : null}
      <div className="pui-player-scroll">
        {current ? (
          <div
            className="pui-player-stage"
            style={{
              width:
                previewWidth === "fluid"
                  ? "100%"
                  : (previewWidth ?? viewport.width),
              height: viewport.height,
            }}
            inert={player.overlays.length ? true : undefined}
          >
            <ProgressiveFrame
              screen={current}
              mode="play"
              values={{ ...player.mockState, ...inputs[current.screenId] }}
              onEscape={escape}
              onPress={(id) => press(current, id)}
              onInput={(id, value) => input(current.screenId, id, value)}
            />
          </div>
        ) : (
          <p role="alert">
            고정한 시연에서 현재 화면을 찾지 못했습니다. 시작 화면을 선택해 다시
            시작하거나 편집으로 돌아가세요.
          </p>
        )}
      </div>
      <p className="ui-prototype-footnote">
        현재 시작:{" "}
        {screenName(
          player.screens.find((screen) => screen.screenId === player.start),
        )}
        . 다시 시작하면 개인 입력·방문 기록·모달을 초기화하며 너비 선택은
        유지합니다.
      </p>
      {modalReady
        ? player.overlays.map((screenId, index) => {
            const overlay = player.screens.find(
              (screen) => screen.screenId === screenId,
            );
            return overlay ? (
              <Overlay
                key={`${index}:${screenId}`}
                screen={overlay}
                viewport={
                  overlay.viewport ??
                  frozenViewports[screenId] ?? { width: 480, height: 430 }
                }
                values={{ ...player.mockState, ...inputs[screenId] }}
                fallbackFocus={dialog.current}
                onClose={() => send({ type: "closeOverlay" })}
                onPress={(id) => press(overlay, id)}
                onInput={(id, value) => input(screenId, id, value)}
              />
            ) : null;
          })
        : null}
    </dialog>,
    document.body,
  );
}

function Overlay({
  screen,
  viewport,
  values,
  onClose,
  onPress,
  onInput,
  fallbackFocus,
}: {
  screen: UiScreen;
  viewport: { width: number; height: number };
  values: Record<string, unknown>;
  onClose: () => void;
  onPress: (id: string) => void;
  onInput: (id: string, value: unknown) => void;
  fallbackFocus: HTMLElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    composing = useRef(false);
  useEffect(() => {
    const previous = document.activeElement,
      node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      queueMicrotask(() => restoreFocus(previous, fallbackFocus));
    };
  }, []);
  const close = () => {
    if (!composing.current) onClose();
  };
  return createPortal(
    <dialog
      ref={dialog}
      className="pui-overlay ui-prototype-overlay"
      aria-label="확인 모달"
      style={
        {
          "--ui-overlay-width": `${viewport.width}px`,
          "--ui-overlay-height": `${viewport.height}px`,
        } as CSSProperties
      }
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <strong>{screenName(screen)}</strong>
        <button
          type="button"
          aria-label="모달 닫기"
          title="이전 시연으로 돌아가기"
          autoFocus
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="ui-prototype-overlay-frame">
        <ProgressiveFrame
          screen={screen}
          mode="play"
          values={values}
          onEscape={close}
          onPress={onPress}
          onInput={onInput}
        />
      </div>
    </dialog>,
    document.body,
  );
}
