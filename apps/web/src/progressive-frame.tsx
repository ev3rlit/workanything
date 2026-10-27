import {
  Component,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  createStateStore,
  type Spec,
  type StateStore,
} from "@json-render/core";
import {
  JSONUIProvider,
  Renderer,
  type ComponentRegistry,
  type ComponentRenderProps,
  type BaseComponentProps,
} from "@json-render/react";
import { shadcnComponents } from "@json-render/shadcn";
import { updateMockInputs } from "./progressiveMockInputs";
import { presentationCss } from "./progressivePresentation";
import {
  createPlayer,
  stepPlayer,
  validateScreen,
  UI_COMPONENTS,
  type UiScreen,
  type UiPlayer,
  type UiAction,
  type UiElement,
} from "./progressiveUi";

declare global {
  interface Window {
    __WA_FRAME_NONCE__?: string;
    __WA_REPLAY__?: { screens: UiScreen[]; startId?: string };
  }
}
type Mode = "canvas" | "edit" | "connect" | "play";
type State = {
  screen: UiScreen;
  mode: Mode;
  runId: string;
  selectedElement?: string;
  values: Record<string, unknown>;
};
type FrameEvent = {
  method: string;
  elementId?: string;
  value?: unknown;
  displayedAt?: number;
  elementIds?: string[];
};
const nonce = window.__WA_FRAME_NONCE__;
let active: State | undefined;
let replayDispatch: ((action: UiAction) => void) | undefined;
let replayInput:
  ((screenId: string, id: string, value: unknown) => void) | undefined;
const send = (event: FrameEvent) => {
  if (!nonce || window.parent === window) return;
  window.parent.postMessage(
    {
      waProgressive: 1,
      nonce,
      runId: active?.runId,
      screenId: active?.screen.screenId,
      ...event,
    },
    "*",
  );
};
const FrameContext = createContext<State | undefined>(undefined);
const native = shadcnComponents as unknown as Record<
  string,
  (props: BaseComponentProps<Record<string, unknown>>) => ReactNode
>;
const fieldTypes = new Set(["Input", "Textarea", "Select", "Checkbox"]);
const required: Record<string, string[]> = {
  Heading: ["text"],
  Text: ["text"],
  Button: ["label"],
  Input: ["name"],
  Textarea: ["name"],
  Select: ["name", "options"],
  Checkbox: ["name", "label"],
  Badge: ["text"],
  Table: ["columns", "rows"],
  Tabs: ["tabs"],
  Dialog: ["title"],
  Grid: ["columns"],
};
const present = (element: UiElement) =>
  (required[element.type] ?? []).every((key) =>
    Object.hasOwn(element.props ?? {}, key),
  );

function elementPress(id: string) {
  if (active?.mode !== "play") return;
  if (window.__WA_REPLAY__) {
    for (const interaction of Object.values(active.screen.interactions))
      if (interaction.elementId === id && interaction.event === "press")
        replayDispatch?.(interaction.action);
  } else send({ method: "press", elementId: id });
}

function UiRaster({
  src,
  alt,
  fit,
}: {
  src?: string;
  alt: string;
  fit: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <figure className="wa-raster">
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          style={{ objectFit: fit as "cover" | "contain" }}
          onError={() => setFailed(true)}
        />
      ) : (
        <div role="img" aria-label={alt}>
          이미지를 표시할 수 없습니다
        </div>
      )}
    </figure>
  );
}

function Node({ element, children }: ComponentRenderProps) {
  const state = useContext(FrameContext)!;
  const type = element.type;
  const raw = element.props;
  const id = String(raw.__waElementId);
  const nodeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (type === "Select" && typeof raw.label === "string")
      nodeRef.current
        ?.querySelector('[role="combobox"]')
        ?.setAttribute("aria-label", raw.label);
  }, [type, raw.label]);
  const props: Record<string, unknown> = { ...raw };
  delete props.__waElementId;
  delete props.style;
  delete props.responsive;
  const bindings: Record<string, string> = {};
  if (fieldTypes.has(type)) {
    bindings[type === "Checkbox" ? "checked" : "value"] = `/fields/${id}`;
    props.name = `pui-${id}`;
  }
  if (type === "Heading") props.level = `h${raw.level ?? 2}`;
  if (type === "Text") props.variant = raw.muted ? "muted" : "body";
  if (type === "Button")
    props.variant =
      raw.variant === "destructive"
        ? "danger"
        : raw.variant === "default" || raw.variant === undefined
          ? "primary"
          : "secondary";
  if (type === "Skeleton") props.height = `${Number(raw.height ?? 28)}px`;
  if (type === "Tabs") {
    props.tabs = ((raw.tabs ?? []) as string[]).map((label) => ({
      label,
      value: label,
    }));
    props.defaultValue =
      raw.value ?? (raw.tabs as string[] | undefined)?.[0] ?? "";
  }
  if (type === "Dialog") props.openPath = `/dialogs/${id}`;
  if (type === "Stack" || type === "Grid") {
    props.gap = "md";
    props.className = "wa-layout";
  }
  const Native =
    native[type === "Dialog" && state.mode !== "play" ? "Card" : type] ??
    native.Skeleton;
  const selected =
    state.selectedElement === id &&
    (state.mode === "edit" || state.mode === "connect");
  const style =
    type === "Stack" || type === "Grid"
      ? ({
          "--wa-gap": `${Number(raw.gap ?? 16)}px`,
          "--wa-padding": `${Number(raw.padding ?? 0)}px`,
          "--wa-columns": Number(raw.columns ?? 1),
        } as React.CSSProperties)
      : undefined;
  return (
    <div
      ref={nodeRef}
      data-pui-element={id}
      data-pui-type={type}
      data-pui-selected={selected || undefined}
      data-pui-variant={raw.variant}
      style={style}
    >
      <fieldset
        disabled={raw.disabled === true}
        className="wa-control-boundary"
      >
        {type === "Image" ? (
          <UiRaster
            src={state.screen.images?.[String(raw.assetId)]?.src}
            alt={String(
              raw.alt ?? state.screen.images?.[String(raw.assetId)]?.alt ?? "",
            )}
            fit={String(raw.fit ?? "cover")}
          />
        ) : (
          <Native
            props={props}
            children={children}
            bindings={bindings}
            emit={(event) => {
              if (event === "press" || event === "submit") elementPress(id);
            }}
            on={() => ({
              bound: false,
              shouldPreventDefault: true,
              emit: () => elementPress(id),
            })}
          />
        )}
      </fieldset>
    </div>
  );
}

const registry: ComponentRegistry = Object.fromEntries(
  UI_COMPONENTS.map((type) => [type, Node]),
);

function renderSpec(screen: UiScreen): Spec {
  const elements: Spec["elements"] = {};
  const missing = (id: string) => {
    elements[id] = {
      type: "Skeleton",
      props: { height: 30, __waElementId: id },
      children: [],
    };
  };
  for (const [id, value] of Object.entries(screen.ui.elements)) {
    if (!present(value)) {
      missing(id);
      continue;
    }
    const props: Record<string, unknown> = {
      ...value.props,
      __waElementId: id,
    };
    if (fieldTypes.has(value.type))
      props[value.type === "Checkbox" ? "checked" : "value"] = {
        $bindState: `/fields/${id}`,
      };
    elements[id] = { type: value.type, props, children: value.children ?? [] };
  }
  for (const value of Object.values(elements))
    for (const child of value.children ?? [])
      if (!elements[child]) missing(child);
  if (!elements[screen.ui.root]) missing(screen.ui.root || "preparing");
  return { root: screen.ui.root || "preparing", elements };
}

function fieldsFor(state: State) {
  return Object.fromEntries(
    Object.entries(state.screen.ui.elements)
      .filter(([, el]) => fieldTypes.has(el.type))
      .map(([id, el]) => {
        const props = el.props ?? {};
        return [
          id,
          state.values[id] ??
            state.values[String(props.name)] ??
            (el.type === "Checkbox"
              ? (props.checked ?? false)
              : (props.value ?? "")),
        ];
      }),
  );
}

function Screen({ state }: { state: State }) {
  active = state;
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [state.screen.screenId]);
  const store = useMemo(
    () =>
      createStateStore({
        fields: fieldsFor(state),
        dialogs: Object.fromEntries(
          Object.entries(state.screen.ui.elements)
            .filter(([, el]) => el.type === "Dialog")
            .map(([id]) => [id, true]),
        ),
      }),
    [state.runId, state.screen.screenId],
  );
  const previous = useRef<Record<string, unknown>>({});
  const suppliedPreviously = useRef(state.values);
  const tabIndexes = useRef(new WeakMap<HTMLElement, string | null>());
  const errors = useMemo(
    () => validateScreen(state.screen, { partial: true }),
    [state.screen],
  );
  const spec = useMemo(
    () => (errors.length ? null : renderSpec(state.screen)),
    [state.screen, errors],
  );
  useEffect(() => {
    const reset =
      Object.keys(suppliedPreviously.current).length > 0 &&
      Object.keys(state.values).length === 0;
    suppliedPreviously.current = state.values;
    const supplied = Object.entries(fieldsFor(state)).filter(([id]) => {
      const name = String(state.screen.ui.elements[id]?.props?.name);
      return (
        Object.hasOwn(state.values, id) ||
        Object.hasOwn(state.values, name) ||
        reset ||
        state.mode !== "play" ||
        store.get(`/fields/${id}`) === undefined
      );
    });
    store.update(
      Object.fromEntries(
        supplied.map(([id, value]) => [`/fields/${id}`, value]),
      ),
    );
  }, [state.values, state.screen, store]);
  useLayoutEffect(() => {
    previous.current = {
      ...(store.getSnapshot().fields as Record<string, unknown>),
    };
    return store.subscribe(() => {
      const fields = store.getSnapshot().fields as Record<string, unknown>;
      for (const [id, value] of Object.entries(fields))
        if (previous.current[id] !== value) {
          previous.current[id] = value;
          if (active?.mode === "play") {
            if (window.__WA_REPLAY__)
              replayInput?.(state.screen.screenId, id, value);
            else send({ method: "input", elementId: id, value });
          }
        }
      const dialogs = store.getSnapshot().dialogs as Record<string, unknown>;
      if (
        active?.mode === "play" &&
        Object.values(dialogs).some((open) => open === false)
      ) {
        if (window.__WA_REPLAY__) replayDispatch?.({ type: "closeOverlay" });
        else send({ method: "escape" });
      }
    });
  }, [store]);
  useLayoutEffect(() => {
    for (const element of document.querySelectorAll<HTMLElement>(
      "button,input,textarea,select,[tabindex]",
    )) {
      if (state.mode !== "play") {
        if (!tabIndexes.current.has(element))
          tabIndexes.current.set(element, element.getAttribute("tabindex"));
        element.tabIndex = -1;
      } else if (tabIndexes.current.has(element)) {
        const value = tabIndexes.current.get(element);
        if (value === null) element.removeAttribute("tabindex");
        else if (value !== undefined) element.setAttribute("tabindex", value);
        tabIndexes.current.delete(element);
      }
    }
  }, [state.mode, state.screen]);
  useEffect(() => {
    document.documentElement.classList.toggle(
      "dark",
      state.screen.theme === "dark",
    );
    const frame = requestAnimationFrame(() => {
      const ids = [
        ...document.querySelectorAll<HTMLElement>("[data-pui-element]"),
      ]
        .filter((el) => el.dataset.puiType !== "Skeleton")
        .map((el) => el.dataset.puiElement!);
      send({ method: "rendered", displayedAt: Date.now(), elementIds: ids });
    });
    return () => cancelAnimationFrame(frame);
  }, [state.screen]);
  return (
    <FrameContext.Provider value={state}>
      {!errors.length ? <style>{presentationCss(state.screen)}</style> : null}
      <main className={`wa-screen wa-mode-${state.mode}`}>
        {errors.length ? (
          <div className="wa-render-error" role="alert">
            <strong>화면을 표시할 수 없습니다</strong>
            <p>{errors.slice(0, 5).join(" · ")}</p>
          </div>
        ) : (
          <JSONUIProvider registry={registry} store={store}>
            <Renderer spec={spec} registry={registry} loading={false} />
          </JSONUIProvider>
        )}
      </main>
    </FrameContext.Provider>
  );
}

class FrameError extends Component<
  { children: ReactNode },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <p className="wa-render-error" role="alert">
        렌더링 오류입니다. 마지막 정상 초안을 다시 열어 주세요.
      </p>
    ) : (
      this.props.children
    );
  }
}

function Replay({
  screens,
  startId,
}: {
  screens: UiScreen[];
  startId?: string;
}) {
  const [player, setPlayer] = useState<UiPlayer>(() =>
    createPlayer(screens, startId),
  );
  const [values, setValues] = useState<Record<string, Record<string, unknown>>>(
    {},
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const screenId = player.overlays.at(-1) ?? player.current;
  const screen = player.screens.find((item) => item.screenId === screenId)!;
  const ownsDialog = screen.ui.elements[screen.ui.root]?.type === "Dialog";
  replayDispatch = (action) => {
    setPlayer((old) => stepPlayer(old, action));
    setValues((old) => updateMockInputs(old, player.screens, action));
  };
  replayInput = (screenId, id, value) =>
    setValues((old) =>
      old[screenId]?.[id] === value
        ? old
        : { ...old, [screenId]: { ...old[screenId], [id]: value } },
    );
  useEffect(() => {
    const overlay = dialog.current;
    if (player.overlays.length && overlay && !overlay.open) overlay.showModal();
    else if (!player.overlays.length && overlay?.open) overlay.close();
  }, [player.overlays.length]);
  const state: State = {
    screen,
    mode: "play",
    runId: "portable",
    values: { ...player.mockState, ...values[screenId] },
  };
  const view = <Screen state={state} />;
  return (
    <div className="wa-replay">
      <nav className="wa-replay-controls" aria-label="시연 제어">
        <button onClick={() => replayDispatch?.({ type: "back" })}>
          뒤로 가기
        </button>
        <span>저장된 UI 시연</span>
        <button onClick={() => replayDispatch?.({ type: "resetFlow" })}>
          처음으로
        </button>
      </nav>
      {player.overlays.length ? (
        <>
          <Screen
            state={{
              ...state,
              screen: player.screens.find(
                (s) => s.screenId === player.current,
              )!,
              values: { ...player.mockState, ...values[player.current] },
            }}
          />
          {ownsDialog ? (
            view
          ) : (
            <dialog
              ref={dialog}
              className="wa-replay-dialog"
              onCancel={(event) => {
                event.preventDefault();
                replayDispatch?.({ type: "closeOverlay" });
              }}
            >
              <button
                className="wa-replay-close"
                onClick={() => replayDispatch?.({ type: "closeOverlay" })}
                aria-label="모달 닫기"
              >
                닫기
              </button>
              {view}
            </dialog>
          )}
        </>
      ) : (
        view
      )}
      {player.error && <p role="alert">{player.error}</p>}
    </div>
  );
}

const root = createRoot(document.getElementById("pui-root")!);
if (window.__WA_REPLAY__) {
  root.render(
    <FrameError>
      <Replay {...window.__WA_REPLAY__} />
    </FrameError>,
  );
} else {
  let lastRunId: string | undefined;
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const value = event.data;
    if (
      !value ||
      value.waProgressive !== 1 ||
      value.nonce !== nonce ||
      value.method !== "state" ||
      typeof value.runId !== "string" ||
      !["canvas", "edit", "connect", "play"].includes(value.mode)
    )
      return;
    if (validateScreen(value.screen, { partial: true }).length) {
      root.render(
        <p className="wa-render-error" role="alert">
          지원하지 않는 화면입니다. 원본 JSON과 카탈로그 버전을 확인하세요.
        </p>,
      );
      return;
    }
    const state = value as State;
    active = state;
    root.render(
      <FrameError key={value.runId !== lastRunId ? value.runId : lastRunId}>
        <Screen state={state} />
      </FrameError>,
    );
    lastRunId = value.runId;
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!active || active.mode === "play") return;
      const target = event.target as HTMLElement;
      const id =
        target.closest<HTMLElement>("[data-pui-element]")?.dataset.puiElement ??
        active.screen.ui.root;
      send({ method: "select", elementId: id });
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      if (active?.mode === "play") return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        active?.mode === "play" &&
        event.key === "Escape" &&
        !event.isComposing
      )
        send({ method: "escape" });
      if (active?.mode !== "play" && !["Tab", "Escape"].includes(event.key))
        event.preventDefault();
    },
    true,
  );
  send({ method: "ready" });
}
