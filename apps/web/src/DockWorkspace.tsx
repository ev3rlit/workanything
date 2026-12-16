import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import {
  Actions,
  DockLocation,
  Layout,
  Model,
  I18nLabelDefaults,
  TabNode,
  TabSetNode,
  type Action,
} from "flexlayout-react";
import {
  Cable,
  Columns2,
  Grid2X2,
  Maximize2,
  RotateCcw,
  Square,
  ArrowLeft,
  ArrowDown,
  ArrowRight,
  X,
  PanelsTopLeft,
  PanelTopClose,
  PanelTopOpen,
  Check,
  Focus,
  Presentation,
} from "lucide-react";
import { useRelatedWires } from "./ade/channels/wireView";
import { Editor } from "./App";
import EditorMenu from "./EditorMenu";
import { ViewPreferences } from "./DeviceSettings";
import { api, authScope, type Canvas, type Project } from "./api";
import { DocumentSession } from "./document";
import { type CanvasVisit } from "./objectSearch";
import { referenceIndex } from "./ade/access";
import { readFrameLink } from "./teamModel";
import {
  canvasTab,
  defaultDock,
  dockCanvasId,
  dockCanvases,
  dockTabVisible,
  dockStorageKey,
  DOCK_LABELS,
  DOCK_TOOLS,
  readDock,
  serializeDock,
  syncDockTabBars,
  sizeNewDockTool,
  type DockTool,
} from "./docking";
import "flexlayout-react/style/light.css";
import "./docking.css";

type Props = Omit<ComponentProps<typeof Editor>, "dock" | "managedSession"> & {
  canvases: Canvas[];
  projects: Project[];
  onSessions?: (sessions: DocumentSession[]) => void;
};
function element(className: string) {
  const node = document.createElement("div");
  node.className = className;
  return node;
}
function Slot({
  node,
  onActivate,
}: {
  node: HTMLElement;
  onActivate?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    host?.appendChild(node);
    return () => {
      if (node.parentNode === host) node.remove();
    };
  }, [node]);
  useLayoutEffect(() => {
    if (!onActivate) return;
    // Portal children have a different React ancestry; native capture follows the moved DOM.
    node.addEventListener("pointerdown", onActivate, true);
    node.addEventListener("focusin", onActivate, true);
    return () => {
      node.removeEventListener("pointerdown", onActivate, true);
      node.removeEventListener("focusin", onActivate, true);
    };
  }, [node, onActivate]);
  return <div className="dock-slot" ref={ref} />;
}

function SessionEditor({
  projectAvailable,
  ...props
}: ComponentProps<typeof Editor> & { projectAvailable: boolean }) {
  const session = props.managedSession!;
  const status = useSyncExternalStore(session.subscribe, session.snapshot);
  const authorized = useRef(session.personal);
  if (status.connection === "online") authorized.current = true;
  if (status.connection === "denied") authorized.current = false;
  return (
    <Editor
      {...props}
      accessAvailable={projectAvailable && authorized.current}
    />
  );
}

/** Sessions and their pending writes outlive tab visibility and layout changes. */
export default function DockWorkspace(props: Props) {
  const { canvas, canvases, projects, auth, active = true } = props;
  const scope = authScope(auth);
  const [catalog] = useState(
    () => new Map([...canvases, canvas].map((item) => [item.id, item])),
  );
  const [projectCatalog] = useState(
    () => new Map([...projects, props.project].map((item) => [item.id, item])),
  );
  for (const item of [...canvases, canvas]) catalog.set(item.id, item);
  for (const item of projects) projectCatalog.set(item.id, item);
  const availableCanvases = [...catalog.values()].filter((item) =>
    projects.some((project) => project.id === item.projectId),
  );
  const [lookupVersion, setLookupVersion] = useState(0);
  const [lookupErrors, setLookupErrors] = useState<Record<string, string>>({});
  const resolving = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [compact, setCompact] = useState(() => window.innerWidth < 960);
  const [notice, setNotice] = useState("");
  const [composing, setComposing] = useState(false);
  const [loaded] = useState(() => {
    let raw: string | null = null;
    const key = dockStorageKey(scope, window.innerWidth < 960);
    try {
      raw = localStorage.getItem(key);
    } catch {
      /* Canvas persistence reports independently. */
    }
    const value = readDock(
      raw,
      [canvas, ...canvases.filter((item) => item.id !== canvas.id)],
      window.innerWidth < 960,
    );
    if (value.recovered && raw) {
      try {
        localStorage.setItem(`${key}.recovery`, raw);
      } catch {
        /* Keep recovery notice even when storage is unavailable. */
      }
    }
    return value;
  });
  const [model, setModel] = useState(loaded.model);
  const [revision, setRevision] = useState(0);
  const [visited, setVisited] = useState(
    () => new Set([...dockCanvases(loaded.model), canvas.id]),
  );
  const [activeCanvas, setActiveCanvas] = useState(canvas.id);
  const [relatedWires, toggleWires] = useRelatedWires(auth, activeCanvas);
  const [moveTarget, setMoveTarget] = useState("");
  const [presentationRequest, setPresentationRequest] = useState({
    canvasId: "",
    version: 0,
  });
  const [sessions] = useState(() => new Map<string, DocumentSession>());
  const [slots] = useState(() => ({
    header: element("dock-header-slot"),
    navigator: element("dock-navigator-slot"),
    explorer: element("dock-tool-root"),
    layers: element("dock-tool-root"),
    inspector: element("dock-tool-root"),
    canvases: new Map<string, HTMLElement>(),
  }));
  const propsRef = useRef(props);
  propsRef.current = props;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const modelRef = useRef(model);
  modelRef.current = model;
  const activeCanvasRef = useRef(activeCanvas);
  activeCanvasRef.current = activeCanvas;
  // A temporary view, independent of the serialized split, tabs and open panels.
  const [isolated, isolate] = useState<string>();
  const canIsolate =
    active && dockTabVisible(model, dockCanvasId(activeCanvas));
  const canvasOnly = canIsolate && isolated === activeCanvas;
  // Activating a pane on pointerdown must not move its controls before pointerup.
  // Keep one rail outside the split, bound to the active canvas.
  const shareNavigator =
    dockCanvases(model).filter((id) => dockTabVisible(model, dockCanvasId(id)))
      .length > 1;
  const restoreTools = useCallback(() => isolate(undefined), []);
  const wasIsolated = useRef(false);
  useLayoutEffect(() => {
    if (isolated && !canvasOnly) restoreTools();
    if (wasIsolated.current === canvasOnly) return;
    wasIsolated.current = canvasOnly;
    if (!canIsolate) return;
    slots.canvases
      .get(activeCanvas)
      ?.querySelector<HTMLElement>(".canvas-surface")
      ?.focus({ preventScroll: true });
  }, [activeCanvas, canIsolate, canvasOnly, isolated, restoreTools, slots]);
  useEffect(() => {
    if (!canIsolate) return;
    const toggle = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        composing ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        !(
          event.code === "Backslash" ||
          event.key === "\\" ||
          event.key === "₩"
        ) ||
        !(event.target instanceof Element) ||
        event.target.closest(
          "input,textarea,select,[contenteditable=true],dialog,[role=textbox],:popover-open",
        ) ||
        document.fullscreenElement ||
        document.querySelector("dialog[open], [popover]:popover-open")
      )
        return;
      event.preventDefault();
      isolate(canvasOnly ? undefined : activeCanvas);
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [canIsolate, composing, canvasOnly, activeCanvas]);

  useEffect(() => {
    if (auth.scope === "personal") return;
    for (const id of visited) {
      if (catalog.has(id) || resolving.current.has(id) || lookupErrors[id])
        continue;
      resolving.current.add(id);
      void api<Canvas>(
        `/canvases/${encodeURIComponent(id)}`,
        auth.token,
        "GET",
        undefined,
        auth.serverUrl,
      )
        .then((item) => {
          if (!mounted.current || item.id !== id) return;
          catalog.set(id, item);
          setLookupVersion((value) => value + 1);
        })
        .catch(() => {
          if (mounted.current)
            setLookupErrors((value) => ({
              ...value,
              [id]: "이 캔버스의 접근 권한을 확인하지 못했습니다. 원래 작업 공간과 계정을 확인한 뒤 다시 시도하세요.",
            }));
        })
        .finally(() => resolving.current.delete(id));
    }
  }, [auth.scope, auth.token, auth.serverUrl, visited, catalog, lookupVersion]);

  useEffect(() => {
    if (loaded.recovered)
      setNotice(
        "개인 배치가 손상되어 기본 배치로 열었습니다. 문서와 이전 배치 복구본은 보존했습니다.",
      );
  }, [loaded.recovered]);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 959px)");
    const resize = () => {
      const next = media.matches;
      if (next === compactRef.current) return;
      const current = modelRef.current;
      const opened = dockCanvases(current)
        .map((id) => catalog.get(id))
        .filter((item): item is Canvas => !!item);
      let saved: string | null = null;
      try {
        saved = localStorage.getItem(dockStorageKey(scope, next));
      } catch {
        /* Show the usable layout. */
      }
      const restored = saved
        ? readDock(saved, propsRef.current.canvases, next).model
        : Model.fromJson(defaultDock(opened, next));
      setCompact(next);
      compactRef.current = next;
      setModel(restored);
    };
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, [scope, catalog]);
  useEffect(
    () => () => {
      for (const session of sessions.values()) session.destroy();
      sessions.clear();
      propsRef.current.onSessions?.([]);
    },
    [sessions],
  );
  useEffect(() => {
    props.onSessions?.([...sessions.values()]);
  }, [visited, sessions, props.onSessions]);

  const activate = useCallback(
    (id: string) => {
      const item = catalog.get(id);
      if (!item) return;
      const changed = activeCanvasRef.current !== id;
      activeCanvasRef.current = id;
      const current = modelRef.current;
      const group = current.getNodeById(dockCanvasId(id))?.getParent();
      if (group instanceof TabSetNode && current.getActiveTabset() !== group)
        current.doAction(Actions.setActiveTabset(group.getId()));
      setActiveCanvas(id);
      if (
        (changed || propsRef.current.project.id !== item.projectId) &&
        (propsRef.current.canvas.id !== id ||
          propsRef.current.project.id !== item.projectId)
      )
        propsRef.current.setSelectedCanvas(item);
    },
    [catalog],
  );
  const openCanvas = useCallback(
    (item: Canvas) => {
      const current = modelRef.current;
      const id = dockCanvasId(item.id);
      if (!current.getNodeById(id)) {
        const firstCanvas = dockCanvases(current)[0];
        const target =
          current
            .getNodeById(dockCanvasId(activeCanvasRef.current))
            ?.getParent() ??
          current.getNodeById("canvases") ??
          (firstCanvas
            ? current.getNodeById(dockCanvasId(firstCanvas))?.getParent()
            : undefined) ??
          current.getFirstTabSet();
        if (target)
          current.doAction(
            Actions.addTab(
              canvasTab(item),
              target.getId(),
              DockLocation.CENTER,
              -1,
              true,
            ),
          );
      } else current.doAction(Actions.selectTab(id));
      setVisited((value) => new Set(value).add(item.id));
      activate(item.id);
    },
    [activate],
  );
  const [visit, setVisit] = useState<CanvasVisit>();
  useEffect(() => {
    if (!active) return;
    const jump = (e: Event) => {
      const link = (e as CustomEvent<CanvasVisit>).detail;
      if (!link || activeCanvasRef.current !== link.from) return;
      const here = catalog.get(link.from);
      const item = catalog.get(link.canvas);
      if (
        !here ||
        !item ||
        here.projectId !== link.projectId ||
        item.projectId !== link.projectId ||
        !propsRef.current.projects.some(
          (project) => project.id === link.projectId,
        )
      ) {
        setNotice("같은 프로젝트의 캔버스 목록을 다시 확인하세요.");
        return;
      }
      setVisit(link);
      openCanvas(item);
    };
    window.addEventListener("workanything:visit-object", jump);
    return () => window.removeEventListener("workanything:visit-object", jump);
  }, [active, openCanvas, catalog]);
  useEffect(() => {
    if (!visit) return;
    if (!active || activeCanvas !== visit.canvas) {
      setVisit(undefined);
      return;
    }
    const session = sessions.get(activeCanvas);
    if (!session) return;
    let frame = 0;
    const finish = () => {
      const snapshot = session.snapshot();
      if (
        snapshot.connection === "denied" ||
        (snapshot.connection === "offline" && !session.personal)
      ) {
        setVisit(undefined);
        setNotice("원본 캔버스의 접근 권한과 연결을 확인하세요.");
        return;
      }
      if (
        snapshot.connection !== "online" &&
        !(session.personal && snapshot.localStored)
      )
        return;
      const found = referenceIndex(snapshot.objects).get(visit.id);
      if (!found) return;
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", {
          detail: {
            canvas: activeCanvas,
            id: visit.id,
            open: visit.open,
            history: true,
          },
        }),
      );
      setVisit(undefined);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(finish);
    };
    const unsubscribe = session.subscribe(schedule);
    schedule();
    const timeout = window.setTimeout(() => {
      setVisit(undefined);
      setNotice(
        "저장한 원본을 찾을 수 없습니다. 탐색에서 저장본을 다시 읽으세요.",
      );
    }, 12000);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
    };
  }, [active, activeCanvas, visit, visited, sessions]);
  useEffect(() => {
    openCanvas(canvas);
  }, [canvas.id, openCanvas]);
  useEffect(() => {
    const changed = (action: Action) => {
      syncDockTabBars(model);
      setVisited((value) => new Set([...value, ...dockCanvases(model)]));
      setRevision((value) => value + 1);
      try {
        localStorage.setItem(
          dockStorageKey(scope, compact),
          serializeDock(model),
        );
      } catch {
        setNotice(
          "개인 배치를 저장하지 못했습니다. 문서 저장 상태는 각 캔버스에서 확인하세요.",
        );
      }
      const selected = model.getActiveTabset()?.getSelectedNode();
      if (selected instanceof TabNode && selected.getComponent() === "canvas")
        activate(String(selected.getConfig()?.canvasId));
      else if (!model.getNodeById(dockCanvasId(activeCanvasRef.current))) {
        const remaining = dockCanvases(model)[0];
        if (remaining) activate(remaining);
      }
    };
    model.addChangeListener(changed);
    return () => model.removeChangeListener(changed);
  }, [model, scope, compact, activate]);
  useEffect(() => {
    for (const item of canvases) {
      const node = model.getNodeById(dockCanvasId(item.id));
      if (node instanceof TabNode && node.getName() !== item.title)
        model.doAction(Actions.renameTab(node.getId(), item.title));
    }
  }, [canvases, model]);

  const openTool = useCallback((tool: DockTool) => {
    isolate(undefined);
    const current = modelRef.current;
    const existing = current.getNodeById(tool);
    if (existing) {
      // Reveal the tool even when another tabset was maximized.
      const maximized = current.getMaximizedTabset();
      if (maximized && existing.getParent()?.getId() !== maximized.getId())
        current.doAction(Actions.maximizeToggle(maximized.getId()));
      current.doAction(Actions.selectTab(tool));
    } else {
      const remembered =
        current.getNodeById(
          tool === "explorer" ? "navigation" : "properties",
        ) ??
        (tool !== "explorer"
          ? current
              .getNodeById(tool === "layers" ? "inspector" : "layers")
              ?.getParent()
          : undefined);
      const target =
        remembered instanceof TabSetNode
          ? remembered
          : (current
              .getNodeById(dockCanvasId(activeCanvasRef.current))
              ?.getParent() ??
            current.getActiveTabset() ??
            current.getFirstTabSet());
      if (target) {
        const availableWidth =
          target.getParent()?.getRect().width ||
          target.getRect().width ||
          window.innerWidth;
        current.doAction(
          Actions.addTab(
            {
              type: "tab",
              id: tool,
              name: DOCK_LABELS[tool],
              component: tool,
            },
            target.getId(),
            remembered || compactRef.current
              ? DockLocation.CENTER
              : tool === "explorer"
                ? DockLocation.LEFT
                : DockLocation.RIGHT,
            -1,
            true,
          ),
        );
        if (!remembered && !compactRef.current)
          sizeNewDockTool(current, tool, availableWidth);
      }
    }
  }, []);
  const toggleTool = useCallback(
    (tool: DockTool) => {
      const current = modelRef.current;
      if (dockTabVisible(current, tool))
        current.doAction(Actions.deleteTab(tool));
      else openTool(tool);
    },
    [openTool],
  );
  const split = (count: 1 | 2 | 4) => {
    if (composing) {
      setNotice("한글 입력을 마친 뒤 탭을 이동하세요.");
      return;
    }
    if (compact && count !== 1) {
      setNotice(
        "창 너비 960px 이상에서 분할할 수 있습니다. 좁은 창에서는 탭으로 전환하세요.",
      );
      return;
    }
    const ids = dockCanvases(model);
    const items = ids
      .map((id) => catalog.get(id))
      .filter((item): item is Canvas => !!item);
    const others = availableCanvases.filter((item) => !ids.includes(item.id));
    const chosen = [
      ...items,
      ...others.slice(0, Math.max(0, count - items.length)),
    ];
    if (chosen.length < count) {
      setNotice(
        `${count}개 캔버스를 열려면 개인 작업에서 캔버스를 먼저 만드세요.`,
      );
      return;
    }
    for (const item of chosen)
      if (!model.getNodeById(dockCanvasId(item.id))) openCanvas(item);
    const base = model.getNodeById(dockCanvasId(chosen[0].id));
    const baseGroup = base?.getParent();
    if (!baseGroup) return;
    for (const item of chosen.slice(1))
      model.doAction(
        Actions.moveNode(
          dockCanvasId(item.id),
          baseGroup.getId(),
          DockLocation.CENTER,
          -1,
        ),
      );
    if (count >= 2)
      model.doAction(
        Actions.moveNode(
          dockCanvasId(chosen[1].id),
          baseGroup.getId(),
          DockLocation.RIGHT,
          -1,
        ),
      );
    if (count === 4) {
      const right = model.getNodeById(dockCanvasId(chosen[1].id))?.getParent();
      model.doAction(
        Actions.moveNode(
          dockCanvasId(chosen[2].id),
          baseGroup.getId(),
          DockLocation.BOTTOM,
          -1,
        ),
      );
      if (right)
        model.doAction(
          Actions.moveNode(
            dockCanvasId(chosen[3].id),
            right.getId(),
            DockLocation.BOTTOM,
            -1,
          ),
        );
    }
    activate(chosen[0].id);
    setNotice("");
  };
  const tabs: TabNode[] = [];
  const groups: TabSetNode[] = [];
  model.visitNodes((node) => {
    if (node instanceof TabNode) tabs.push(node);
    if (node instanceof TabSetNode) groups.push(node);
  });
  const selectedTab = model.getActiveTabset()?.getSelectedNode();
  const move = (location: DockLocation) => {
    if (composing) {
      setNotice("한글 입력을 마친 뒤 탭을 이동하세요.");
      return;
    }
    if (!(selectedTab instanceof TabNode)) return;
    const target =
      moveTarget ||
      groups.find((group) => group !== selectedTab.getParent())?.getId();
    if (target && target !== selectedTab.getParent()?.getId())
      model.doAction(
        Actions.moveNode(selectedTab.getId(), target, location, -1, true),
      );
    else if (
      location !== DockLocation.CENTER &&
      selectedTab.getParent()?.getChildren().length! > 1
    )
      model.doAction(
        Actions.moveNode(
          selectedTab.getId(),
          selectedTab.getParent()!.getId(),
          location,
          -1,
          true,
        ),
      );
    else
      setNotice("같은 그룹에 탭을 하나 더 열거나 다른 대상 그룹을 선택하세요.");
  };
  const factory = (node: TabNode) => {
    const kind = node.getComponent();
    if (kind === "canvas") {
      const id = String(node.getConfig()?.canvasId);
      if (!catalog.has(id) || !projectCatalog.has(catalog.get(id)!.projectId))
        return (
          <div className="dock-unavailable" role="note">
            {lookupErrors[id] ??
              (auth.scope === "personal"
                ? "이 캔버스에 접근할 수 없습니다. 문서함에서 원래 작업 공간을 확인하거나 이 탭을 닫으세요."
                : "캔버스의 목록과 접근 권한을 확인하는 중입니다. 문서 내용은 확인 후 표시합니다.")}
            {auth.scope !== "personal" ? (
              <button
                onClick={() => {
                  setLookupErrors((value) => {
                    const next = { ...value };
                    delete next[id];
                    return next;
                  });
                  setLookupVersion((value) => value + 1);
                }}
              >
                권한 다시 확인
              </button>
            ) : null}
          </div>
        );
      let target = slots.canvases.get(id);
      if (!target) {
        target = element("dock-canvas-root");
        slots.canvases.set(id, target);
      }
      return (
        <div
          className="dock-canvas-slot"
          data-canvas-id={id}
          data-active={activeCanvas === id}
          onPointerDownCapture={() => activate(id)}
          onFocusCapture={() => activate(id)}
        >
          <Slot node={target} onActivate={() => activate(id)} />
        </div>
      );
    }
    return <Slot node={slots[kind as DockTool]} />;
  };
  const home = async () => {
    try {
      await Promise.all(
        [...sessions.values()].map((session) => session.flushLocal()),
      );
      props.onDashboard();
    } catch {
      setNotice(
        "아직 저장하지 못한 캔버스가 있습니다. 해당 캔버스의 저장 오류를 해결한 뒤 문서함으로 돌아가세요.",
      );
    }
  };
  const viewMenu = (
    <EditorMenu label="보기" compact icon={<PanelsTopLeft size={17} />}>
      {(close) => (
        <>
          <button
            onClick={() => {
              split(1);
              close();
            }}
            title="캔버스 탭 합치기"
          >
            <Square size={15} />
            <span>한 영역</span>
          </button>
          <button
            disabled={compact}
            onClick={() => {
              split(2);
              close();
            }}
          >
            <Columns2 size={15} />
            <span>2분할</span>
          </button>
          <button
            disabled={compact}
            onClick={() => {
              split(4);
              close();
            }}
          >
            <Grid2X2 size={15} />
            <span>4분할</span>
          </button>
          <label>
            <span>다른 캔버스 열기</span>
            <select
              aria-label="캔버스 열기"
              value=""
              onChange={(event) => {
                const item = availableCanvases.find(
                  (value) => value.id === event.target.value,
                );
                if (item) {
                  openCanvas(item);
                  close();
                }
              }}
            >
              <option value="">캔버스 열기…</option>
              {availableCanvases.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <hr />
          <button
            aria-pressed={relatedWires}
            onClick={() => {
              toggleWires();
              close();
            }}
          >
            <Cable size={16} />
            <span>관련 연결선만 보기</span>
            {relatedWires && <Check size={15} aria-hidden="true" />}
          </button>
          {canIsolate && (
            <button
              aria-keyshortcuts={"Control+\\ Meta+\\"}
              onClick={() => {
                close();
                isolate(activeCanvas);
              }}
            >
              <PanelTopClose size={16} />
              도구 숨기기
              <kbd className="dock-view-key" aria-hidden="true">
                {/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘\\" : "Ctrl+\\"}
              </kbd>
            </button>
          )}
          {DOCK_TOOLS.some((tool) => model.getNodeById(tool)) && (
            <button
              onClick={() => {
                for (const tool of DOCK_TOOLS)
                  if (model.getNodeById(tool))
                    model.doAction(Actions.deleteTab(tool));
                const item = catalog.get(activeCanvas);
                if (item) openCanvas(item);
                close();
              }}
            >
              <Focus size={16} />
              캔버스에 집중
            </button>
          )}
          {DOCK_TOOLS.map((tool) => (
            <button
              key={tool}
              aria-pressed={dockTabVisible(model, tool)}
              onClick={() => {
                toggleTool(tool);
                close();
              }}
            >
              {DOCK_LABELS[tool]} 패널
              {dockTabVisible(model, tool) ? (
                <Check className="menu-check" size={15} />
              ) : null}
            </button>
          ))}
          <hr />
          <button
            onClick={() => {
              const id = activeCanvasRef.current;
              const item = catalog.get(id);
              if (item) openCanvas(item);
              setPresentationRequest((current) => ({
                canvasId: id,
                version: current.version + 1,
              }));
              close();
            }}
          >
            <Presentation size={16} />
            발표 구성
          </button>
          <details className="dock-layout-menu">
            <summary>탭·패널 배치</summary>
            <div>
              <p>
                활성 탭:{" "}
                {selectedTab instanceof TabNode
                  ? selectedTab.getName()
                  : "선택 없음"}
              </p>
              <label>
                대상 그룹
                <select
                  aria-label="이동할 대상 그룹"
                  value={moveTarget}
                  onChange={(event) => setMoveTarget(event.target.value)}
                >
                  <option value="">다른 그룹 자동 선택</option>
                  {groups.map((group, index) => (
                    <option key={group.getId()} value={group.getId()}>
                      그룹 {index + 1}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => move(DockLocation.CENTER)}>
                대상 그룹에 합치기
              </button>
              <button onClick={() => move(DockLocation.LEFT)}>
                <ArrowLeft size={15} />
                왼쪽 분할
              </button>
              <button onClick={() => move(DockLocation.RIGHT)}>
                <ArrowRight size={15} />
                오른쪽 분할
              </button>
              <button onClick={() => move(DockLocation.BOTTOM)}>
                <ArrowDown size={15} />
                아래쪽 분할
              </button>
              <button
                onClick={() => {
                  const group = model.getActiveTabset();
                  if (group)
                    model.doAction(Actions.maximizeToggle(group.getId()));
                }}
              >
                <Maximize2 size={15} />
                영역 최대화·복귀
              </button>
              <button
                onClick={() => {
                  if (!composing && selectedTab instanceof TabNode)
                    model.doAction(Actions.deleteTab(selectedTab.getId()));
                }}
              >
                <X size={15} />
                활성 탭 닫기
              </button>
              <button
                onClick={() => {
                  const opened = dockCanvases(model)
                    .map((id) => catalog.get(id))
                    .filter((item): item is Canvas => !!item);
                  const next = Model.fromJson(
                    defaultDock(opened, compact),
                    model,
                  );
                  setModel(next);
                  try {
                    localStorage.setItem(
                      dockStorageKey(scope, compact),
                      serializeDock(next),
                    );
                  } catch {
                    setNotice("기본 배치를 저장하지 못했습니다.");
                  }
                }}
              >
                <RotateCcw size={15} />
                기본 배치 복원
              </button>
            </div>
          </details>
          <ViewPreferences />
        </>
      )}
    </EditorMenu>
  );
  return (
    <div
      className={`dock-workspace ${compact ? "dock-compact" : ""}`}
      data-layout-revision={revision}
      data-canvas-only={canvasOnly || undefined}
      onCompositionStartCapture={() => setComposing(true)}
      onCompositionEndCapture={() => setComposing(false)}
    >
      {model.getNodeById(dockCanvasId(activeCanvas)) ? (
        <Slot node={slots.header} />
      ) : (
        <header className="dock-empty-header">
          <button onClick={() => void home()}>
            <ArrowLeft size={17} />
            문서함
          </button>
          <span>열린 캔버스가 없습니다</span>
          {viewMenu}
        </header>
      )}
      {notice ? (
        <div className="dock-notice" role="status">
          {notice}
          <button aria-label="배치 안내 닫기" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      ) : null}
      {canvasOnly && (
        <button
          className="dock-restore-tools"
          aria-label="도구 표시"
          aria-keyshortcuts={"Escape Control+\\ Meta+\\"}
          title="도구 표시 (Esc)"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              restoreTools();
            }
          }}
          onClick={restoreTools}
        >
          <PanelTopOpen size={18} />
        </button>
      )}
      <div className="dock-layout-row">
        {shareNavigator && <Slot node={slots.navigator} />}
        <div className="dock-layout-area">
          <Layout
            model={model}
            factory={factory}
            supportsPopout={false}
            realtimeResize
            onAction={(action) => {
              if (composing) {
                setNotice("한글 입력을 마친 뒤 탭을 이동하세요.");
                return undefined;
              }
              return action;
            }}
            onTabSetPlaceHolder={() => (
              <div className="dock-empty">
                열린 캔버스가 없습니다. ‘보기 → 다른 캔버스 열기’에서 다시
                여세요.
              </div>
            )}
            i18nTranslator={(key) =>
              ({
                "flexlayout.ui.close.tab": "탭 닫기",
                "flexlayout.ui.close.tabset": "영역 닫기",
                "flexlayout.ui.active.tabset": "활성 영역",
                "flexlayout.ui.move.tabset": "영역 이동",
                "flexlayout.ui.move.tabs (?)": "탭 ?개 이동",
                "flexlayout.ui.maximize.tabset": "영역 최대화",
                "flexlayout.ui.restore.tabset": "분할로 돌아가기",
                "flexlayout.ui.overflow.menu.tooltip": "더 많은 탭",
                "flexlayout.ui.splitter": "분할 경계 크기 조절",
                "flexlayout.ui.error.rendering.component":
                  "패널을 표시하지 못했습니다",
                "flexlayout.ui.error.rendering.component.retry": "다시 시도",
                "flexlayout.ui.menu.maximize": "영역 최대화",
                "flexlayout.ui.menu.restore": "분할로 돌아가기",
                "flexlayout.ui.menu.close.all": "이 영역의 모든 탭 닫기",
                "flexlayout.ui.menu.close.right": "오른쪽 탭 닫기",
                "flexlayout.ui.menu.close.others": "다른 탭 닫기",
              })[key] ??
              I18nLabelDefaults[key] ??
              key
            }
          />
        </div>
      </div>
      {[...visited].map((id) => {
        const item = catalog.get(id);
        const project = item && projectCatalog.get(item.projectId);
        if (!item || !project) return null;
        let target = slots.canvases.get(id);
        if (!target) {
          target = element("dock-canvas-root");
          slots.canvases.set(id, target);
        }
        let session = sessions.get(id);
        if (!session) {
          session = new DocumentSession(id, auth);
          session.setLocalViewOnly(readFrameLink(id)?.viewOnly ?? false);
          sessions.set(id, session);
        }
        const visible = dockTabVisible(model, dockCanvasId(id));
        return (
          <SessionEditor
            key={id}
            {...props}
            canvas={item}
            project={project}
            managedSession={session}
            projectAvailable={projects.some((value) => value.id === project.id)}
            active={active && activeCanvas === id && visible}
            onShare={() => {
              activate(id);
              propsRef.current.onShare();
            }}
            onDashboard={() => void home()}
            onSession={activeCanvas === id ? props.onSession : undefined}
            dock={{
              viewMenu,
              restoreTools:
                canvasOnly && activeCanvas === id ? restoreTools : undefined,
              presentationRequest:
                presentationRequest.canvasId === id
                  ? presentationRequest.version
                  : 0,
              toolVisible: (tool) => dockTabVisible(model, tool),
              header: slots.header,
              navigator: shareNavigator ? slots.navigator : undefined,
              explorer: slots.explorer,
              layers: slots.layers,
              inspector: slots.inspector,
              canvas: target,
              visible,
              contextActive:
                active &&
                activeCanvas === id &&
                !!model.getNodeById(dockCanvasId(id)),
              onActivate: () => activate(id),
              toggleTool,
              openTool,
              showCanvas: () => openCanvas(item),
            }}
          />
        );
      })}
    </div>
  );
}
