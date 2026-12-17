import {
  QuickPicker,
  pasteInput,
  type Location as QuickLocation,
  type Pick as QuickPick,
} from "./ade/QuickPicker";
import { createValue, clipboardImage } from "./ade/quickInput";
import { useRelatedWires } from "./ade/channels/wireView";
import { canWire, needsGrip, useWireHover } from "./ade/channels/interaction";
import { openingCamera, templateCamera } from "./ade/opening";
import { isLiveSurface } from "./ade/live/visibility";
import { DEFAULT_SHADER } from "./shaderPolicy";
import { DEFAULT_SHADER_SPEC } from "./materials";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  type PointerEvent as ReactPointerEvent,
  type Dispatch,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import {
  GripHorizontal,
  Hand,
  MousePointer2,
  StickyNote,
  Type,
  Square,
  GitBranch,
  Smile,
  Image,
  Video,
  FileText,
  Code2,
  Network,
  Frame,
  Puzzle,
  Plus,
  Minus,
  Maximize,
  Undo2,
  Redo2,
  ArrowUpRight,
  ArrowLeft,
  Group,
  Link2,
  ArrowRight,
  Trash2,
  Database,
  TerminalSquare,
  FolderGit2,
  PenTool,
  Component,
  Palette,
  Globe,
  AppWindow,
  Settings2,
  Keyboard,
  Copy,
  MessageSquare,
  MessageSquarePlus,
  Crop,
  Bot,
  PanelsTopLeft,
} from "lucide-react";
import {
  Palette as AdePalette,
  palette as adePalette,
  moveMenuFocus,
} from "./ade/Palette";
import { matchName, normalizeName } from "./ade/search";
import {
  ade,
  block,
  commit as commitAde,
  inspectorFrame,
  link as adeLink,
  nextPosition,
  relations,
  type Tool as AdeTool,
} from "./ade/model";
import { channel } from "./ade/channels/contracts";
import { Freshness } from "./ade/freshness";
import { presented } from "./ade/presentation";
import { openSpace, separateWires, wireOffsets } from "./ade/channels/geometry";
import ChannelTools, {
  Flow as ChannelFlow,
  useChannelPlugin,
} from "./ade/channels/Tools";
import { commentThreads } from "./commentThreads";
import EditorMenu from "./EditorMenu";
import SelectionToolbar from "./SelectionToolbar";
import { imageResize } from "./objectViews";
import { requestImageCrop } from "./imageCrop";
import ColorPalette from "./ColorPalette";
import { canColorSelection, recolorSelection } from "./selectionTools";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { copiedData, insertObject } from "./document";
import { htmlRunSnapshot, updateHtmlRun } from "./htmlPreview";
import { remapObjects } from "./importExport";
import { createUiScreen } from "./progressiveUi";
import { createUiDesign } from "./uiDesign";
import {
  designCanvasObject,
  designView,
  updateDesignView,
  useDesignViews,
} from "./uiDesignSession";
import { requestUiTool, uiLocalKey, updateUiLocal } from "./progressiveSession";
import DesignCommands, {
  type DesignTool,
  type FoundationTool,
} from "./DesignCommands";
import { createIdeProject } from "./canvasIde";
import { createHtmlObject } from "./htmlPreview";
import { createDesignSystem } from "./designSystem";
const DesignSystemTools = lazy(() =>
  import("./DesignSystemObject").then((module) => ({
    default: module.DesignSystemTools,
  })),
);
const ImageCropEditor = lazy(() => import("./ImageCropEditor"));
import {
  BOARD_TEMPLATES,
  DATA_KINDS,
  addDataObjects,
  boardTemplate,
  createDataObject,
} from "./dataObjects";
import { ObjectContent, type PluginType } from "./content";
import CanvasNavigator from "./CanvasNavigator";
import WebScreenLibrary, { type ScreenRequest } from "./WebScreenLibrary";
import { SCREEN_DRAG, webScreenId, type WebScreen } from "./webScreens";
const WebScreenSurface = lazy(() => import("./WebScreenSurface"));
import { revealObject } from "./objectSearch";
import { ObjectBody, sheetObject } from "./ade/ObjectBody";
import {
  editorOwnsEscape,
  enterFocus,
  focusTool,
  needsWindow,
} from "./ade/focus";
import LinkedFile from "./LinkedFile";
import { FILE_DRAG, fileCall, hasProjectFiles } from "./projectFiles";
import { startCanvasTerminal, setTerminalCanvasActive } from "./terminalLaunch";
import {
  addDesignObject,
  isDesignObject,
  makeComponent,
  resolveCanvasObjects,
  setSharedPath,
} from "./design";
import { useDocumentFonts } from "./DesignContent";
import TeamCanvasTools from "./PresentationView";
import { DEFAULT_SCRIPT, DEFAULT_SCRIPT_SPEC } from "./scriptEngine";
import KeyboardShortcuts from "./DeviceSettings";
import DataObjectBoundary from "./DataObjectBoundary";
import {
  motionReduced,
  useDevicePreferences,
  watchMotion,
} from "./preferences";
import {
  inkObject,
  connectorGeometry,
  indexConnectorScene,
  MAX_INK_POINTS,
  type InkPoint,
} from "./figjamDrawing";
import "./figjam.css";
import "./canvas-chrome.css";
import { getPersonalView, setPersonalView } from "./personalStore";
import {
  cameraView,
  overlaps,
  pruneDesignView,
  visualBounds,
} from "./canvasVisibility";
import {
  createCanvasScene,
  movableCanvasRoots,
  movedCanvasRoots,
  type CanvasDrafts,
} from "./canvasScene";
import { compactCanvasStyle } from "./canvasDetail";

type Camera = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
type Gesture = {
  type: "pan" | "move" | "resize" | "marquee";
  start: Point;
  camera: Camera;
  values: CanvasObject[];
  baseSelection: string[];
  pointerId: number;
  moved: boolean;
};
export const kinds = [
  { kind: "sticky", title: "포스트잇", icon: StickyNote },
  { kind: "text", title: "텍스트", icon: Type },
  { kind: "shape", title: "사각형", icon: Square },
  { kind: "markdown", title: "문서", icon: FileText },
  { kind: "code", title: "코드", icon: Code2 },
  { kind: "ade", title: "ADE · 에이전트", icon: Bot },
  { kind: "ide-project", title: "프로젝트 파일", icon: FolderGit2 },
  { kind: "html", title: "HTML 화면", icon: AppWindow },
  { kind: "intelligence", title: "Intelligence UI", icon: Network },
  { kind: "mermaid", title: "Mermaid", icon: Network },
  { kind: "image", title: "이미지", icon: Image },
  { kind: "video", title: "동영상", icon: Video },
  { kind: "emoji", title: "이모지", icon: Smile },
  { kind: "section", title: "섹션", icon: Frame },
  { kind: "terminal", title: "터미널", icon: TerminalSquare },
  { kind: "database", title: "DB SQL 실행", icon: Database },
  { kind: "git", title: "Git 히스토리", icon: GitBranch },
  { kind: "workspace", title: "작업 공간", icon: FolderGit2 },
  { kind: "browser", title: "실행 브라우저", icon: Globe },
  { kind: "preview", title: "소스 프리뷰", icon: Globe },
  { kind: "native-window", title: "외부 OS 창", icon: AppWindow },
  { kind: "frame", title: "디자인 프레임", icon: Frame },
  { kind: "ui-screen", title: "UI 화면", icon: AppWindow },
  { kind: "ui-design", title: "UI 시안", icon: AppWindow },
  { kind: "design-system", title: "디자인 시스템", icon: Palette },
  { kind: "path", title: "Bezier 경로", icon: PenTool },
  { kind: "icon", title: "아이콘", icon: Component },
  { kind: "json", title: "JSON 트리", icon: Code2 },
  { kind: "jsonschema", title: "JSON Schema", icon: Code2 },
  { kind: "table", title: "표·CSV", icon: Database },
  { kind: "openapi", title: "OpenAPI 명세", icon: Network },
  { kind: "request", title: "API 요청", icon: ArrowUpRight },
  { kind: "pdf", title: "PDF 문서", icon: FileText },
  { kind: "audio", title: "오디오", icon: Video },
  { kind: "decision", title: "검토와 의사결정", icon: Group },
  { kind: "board", title: "작업 보드", icon: Frame },
  { kind: "script", title: "Script 생성기", icon: Code2 },
  { kind: "shader", title: "Shader 원본", icon: Component },
];

export function createObject(
  kind: string,
  x: number,
  y: number,
  z: number,
  plugin?: PluginType,
): CanvasObject {
  if (kind === "ade") return block("agent", x, y, z);
  if (kind === "ui-screen") return { ...createUiScreen(), x, y, z };
  if (kind === "ui-design") return { ...createUiDesign(), x, y, z };
  if (kind === "ide-project") return { ...createIdeProject(), x, y, z };
  if (kind === "html") return { ...createHtmlObject(), x, y, z };
  if (kind === "intelligence") {
    const source =
      "<style>body{display:grid;place-items:center;font:24px system-ui}main{display:flex;align-items:center;gap:1em}span{border:1px solid #79998e;border-radius:12px;padding:.65em 1em;background:#edf4ef}</style><main><span>주문</span>→<span>결제</span></main>";
    return {
      ...createHtmlObject(source, "Intelligence UI"),
      data: { htmlExperience: "intelligence" },
      x,
      y,
      z,
      width: 480,
      height: 240,
    };
  }
  if (kind === "design-system") return { ...createDesignSystem(), x, y, z };
  if (DATA_KINDS.has(kind)) return createDataObject(kind, x, y, z);
  const dimensions =
    kind === "database" || kind === "terminal" || kind === "markdown"
      ? [640, kind === "terminal" ? 400 : 460]
      : [
            "terminal",
            "database",
            "git",
            "workspace",
            "browser",
            "preview",
            "native-window",
            "script",
          ].includes(kind)
        ? [520, 340]
        : kind === "section"
          ? [600, 420]
          : kind === "emoji"
            ? [120, 120]
            : kind === "shape"
              ? [220, 140]
              : kind === "sticky"
                ? [220, 200]
                : [360, 240];
  return {
    id: crypto.randomUUID(),
    kind,
    title:
      plugin?.title ?? kinds.find((item) => item.kind === kind)?.title ?? kind,
    x,
    y,
    width: dimensions[0],
    height: dimensions[1],
    z,
    color:
      kind === "sticky"
        ? "#fff1a8"
        : kind === "section"
          ? "#edf2ff"
          : "#ffffff",
    text:
      kind === "shader"
        ? DEFAULT_SHADER
        : kind === "script"
          ? DEFAULT_SCRIPT
          : kind === "mermaid"
            ? "flowchart LR\n  아이디어 --> 함께편집 --> 실행"
            : kind === "emoji"
              ? "💡"
              : "",
    data: {
      ...(kind === "shader"
        ? { shader: structuredClone(DEFAULT_SHADER_SPEC) }
        : {}),
      ...(kind === "script"
        ? { script: structuredClone(DEFAULT_SCRIPT_SPEC) }
        : {}),
      ...(kind === "frame"
        ? {
            design: {
              layout: {
                direction: "none",
                widthMode: "fixed",
                heightMode: "fixed",
                clip: false,
              },
            },
          }
        : {}),
      ...(kind === "icon"
        ? { design: { icon: "star", foreground: "#2559d6" } }
        : {}),
      ...(kind === "path"
        ? {
            design: {
              path: {
                closed: false,
                points: {
                  start: {
                    id: "start",
                    order: 0,
                    x: 24,
                    y: 180,
                    outX: 80,
                    outY: -170,
                  },
                  end: {
                    id: "end",
                    order: 1,
                    x: 300,
                    y: 60,
                    inX: -80,
                    inY: 140,
                  },
                },
              },
              stroke: { color: "#2559d6", width: 3, align: "center" },
            },
          }
        : {}),
      ...([
        "terminal",
        "database",
        "git",
        "workspace",
        "browser",
        "preview",
      ].includes(kind)
        ? { workspaceRef: "main" }
        : {}),
      ...(plugin?.defaults ?? {}),
      ...(plugin
        ? { pluginId: plugin.pluginId, pluginVersion: plugin.pluginVersion }
        : {}),
    },
    contentVersion: plugin?.schemaVersion ?? 1,
  };
}

// The canvas owns signal endpoints independently of their views. Keep other
// ADE editors mounted for drafts, local runtimes and focus restoration.
function keepAdeView(object: CanvasObject) {
  if (object.kind !== "ade") return false;
  const tool = ade(object)?.tool;
  return tool !== "parameter" && tool !== "formula" && tool !== "metric";
}

function expandSelection(ids: string[], objects: CanvasObject[]) {
  const selected = new Set(ids);
  let changed = true;
  while (changed) {
    changed = false;
    for (const object of objects)
      if (
        object.parentId &&
        selected.has(object.parentId) &&
        !selected.has(object.id)
      ) {
        selected.add(object.id);
        changed = true;
      }
  }
  return objects.filter((object) => selected.has(object.id));
}

export default function CanvasView({
  session,
  state,
  selected,
  setSelected,
  plugins,
  projectId,
  title,
  active = true,
  onOpenInspector,
  onOpenComments,
  commandHost,
  presentationHost,
  presentationSelection,
  setPresentationSelection,
  presentationRequest,
  editRequest,
  commandActive,
  restoreTools,
  navigatorHost,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  setSelected: (ids: string[]) => void;
  plugins: PluginType[];
  projectId: string;
  title: string;
  active?: boolean;
  onOpenInspector?: () => void;
  onOpenComments?: (id: string) => void;
  commandHost?: HTMLElement | null;
  presentationHost?: HTMLElement | null;
  presentationSelection: string[] | null;
  setPresentationSelection: Dispatch<SetStateAction<string[] | null>>;
  presentationRequest?: number;
  editRequest?: { id: string; version: number } | null;
  commandActive?: boolean;
  restoreTools?: () => void;
  navigatorHost?: HTMLElement;
}) {
  const designViewVersion = useDesignViews();
  const [cropId, setCropId] = useState<string | null>(null);
  const cropObject = cropId
    ? state.objects.find((object) => object.id === cropId)
    : undefined;
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<{ id: string }>).detail?.id;
      const target = session
        .snapshot()
        .objects.find((object) => object.id === id);
      if (
        active &&
        target?.kind === "image" &&
        !target.data.localFileId &&
        session.editable &&
        !target.data.locked
      ) {
        setSelected([id]);
        setCropId(id);
      }
    };
    window.addEventListener("workanything-image-crop", open);
    return () => window.removeEventListener("workanything-image-crop", open);
  }, [active, session, setSelected]);
  useEffect(() => {
    if (!active || !cropObject || !selected.includes(cropObject.id))
      setCropId(null);
  }, [active, cropObject, selected]);
  const commentsByObject = useMemo(
    () =>
      new Map(
        commentThreads(state.objects).map((thread) => [
          thread.object.id,
          thread,
        ]),
      ),
    [state.objects],
  );
  useLayoutEffect(() => {
    setTerminalCanvasActive(session, active);
    return () => setTerminalCanvasActive(session, false);
  }, [session, active]);
  const surface = useRef<HTMLDivElement>(null);
  const [screenRequest, setScreenRequest] = useState<ScreenRequest | null>(
    null,
  );
  const [liveScreens, setLiveScreens] = useState<Set<string>>(() => new Set());
  const [screenDrop, setScreenDrop] = useState<Point | null>(null);
  useEffect(() => {
    const clear = () => setScreenDrop(null);
    window.addEventListener("dragend", clear);
    return () => window.removeEventListener("dragend", clear);
  }, []);
  useEffect(() => {
    setLiveScreens((previous) => {
      if (!previous.size) return previous;
      const next = new Set(
        state.objects
          .filter((o) => previous.has(o.id) && webScreenId(o) && !o.data.locked)
          .map((o) => o.id),
      );
      return next.size === previous.size ? previous : next;
    });
  }, [state.objects]);
  useEffect(() => {
    if (!active || !session.editable || session.viewOnly)
      setLiveScreens(new Set());
  }, [active, session, session.editable, session.viewOnly]);
  const toggleScreen = (id: string, enabled: boolean) =>
    setLiveScreens((prev) => {
      const next = new Set(prev);
      if (enabled) next.add(id);
      else next.delete(id);
      return next;
    });
  const workspace = useRef<HTMLDivElement>(null);
  const [topChrome, setTopChrome] = useState<HTMLDivElement | null>(null);
  const [bottomChrome, setBottomChrome] = useState<HTMLDivElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const ink = useRef<{
    points: InkPoint[];
    camera: Camera;
    color: string;
    width: number;
    pointerId: number;
  } | null>(null);
  const inkPreview = useRef<SVGPolylineElement>(null),
    inkFrame = useRef<number | null>(null);
  const [inkDraft, setInkDraft] = useState<InkPoint[]>([]),
    [inkLimit, setInkLimit] = useState(false),
    [inkColor, setInkColor] = useState("#2559d6"),
    [inkWidth, setInkWidth] = useState(3);
  const space = useRef(false);
  const holdPan = useCallback((down: boolean) => {
    space.current = down;
    surface.current?.toggleAttribute("data-hold-pan", down);
  }, []);
  const [camera, setCamera] = useState<Camera>({ x: 70, y: 100, zoom: 1 });
  const moveOrigin = useCallback(({ x, y }: Point) => {
    setCamera((current) => ({ ...current, x, y }));
  }, []);
  const movingWorld = useRef<HTMLDivElement>(null);
  const glide = useRef<Animation | null>(null);
  const navigate = useCallback((next: Camera) => {
    const el = movingWorld.current;
    if (el && typeof el.animate === "function" && !motionReduced()) {
      const from = getComputedStyle(el).transform;
      glide.current?.cancel();
      const animation = el.animate(
        [
          { transform: from },
          {
            transform:
              "translate(" +
              next.x +
              "px," +
              next.y +
              "px) scale(" +
              next.zoom +
              ")",
          },
        ],
        { duration: 240, easing: "cubic-bezier(.22,.86,.25,1)" },
      );
      glide.current = animation;
      animation.onfinish = () => {
        if (glide.current === animation) glide.current = null;
      };
    }
    setCamera(next);
  }, []);
  useEffect(() => {
    const el = surface.current;
    const interrupt = () => {
      glide.current?.cancel();
      glide.current = null;
    };
    const stopWatching = watchMotion(interrupt);
    el?.addEventListener("pointerdown", interrupt, true);
    el?.addEventListener("wheel", interrupt, true);
    return () => {
      stopWatching();
      interrupt();
      el?.removeEventListener("pointerdown", interrupt, true);
      el?.removeEventListener("wheel", interrupt, true);
    };
  }, [session]);
  const foundationActive = useRef(commandActive ?? active);
  foundationActive.current = commandActive ?? active;
  useEffect(
    () => () => {
      foundationActive.current = false;
    },
    [],
  );
  // Preserve the world point at the centre of the view while hiding the
  // surrounding panels. Persist only the user's own pan/zoom.
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const savedCamera = useMemo(
    () => ({
      ...camera,
      x: camera.x - viewOffset.x,
      y: camera.y - viewOffset.y,
    }),
    [camera, viewOffset],
  );
  const currentView = useRef(camera);
  currentView.current = camera;
  const cameraLatest = useRef(savedCamera);
  cameraLatest.current = savedCamera;
  const reportViewFailure = useCallback(
    (failure: unknown) => {
      const message =
        failure instanceof Error
          ? failure.message
          : "보기 위치를 저장하지 못했습니다.";
      window.dispatchEvent(
        new CustomEvent("workanything-personal-storage-error", {
          detail: {
            key: `view:${session.canvasId}`,
            message,
            retry: () =>
              setPersonalView(
                session.canvasId,
                cameraLatest.current,
                session.auth.projectSession ?? null,
              ),
          },
        }),
      );
    },
    [session],
  );
  const [cameraReady, setCameraReady] = useState(!session.personal);
  const initialViewResolved = useRef(false);
  useEffect(() => {
    if (!session.personal) return;
    let active = true;
    void getPersonalView(session.canvasId, session.auth.projectSession ?? null)
      .then((view) => {
        if (active && view) {
          initialViewResolved.current = true;
          setCamera(view);
        }
      })
      .catch((failure) => {
        if (active) reportViewFailure(failure);
      })
      .finally(() => {
        if (active) setCameraReady(true);
      });
    return () => {
      active = false;
    };
  }, [session, reportViewFailure]);
  const pendingViewSave = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!session.personal || !cameraReady || !active) return;
    const save = () => {
      pendingViewSave.current = null;
      void setPersonalView(
        session.canvasId,
        savedCamera,
        session.auth.projectSession ?? null,
      ).catch(reportViewFailure);
    };
    pendingViewSave.current = save;
    const timer = setTimeout(save, 120);
    return () => clearTimeout(timer);
  }, [active, savedCamera, cameraReady, session, reportViewFailure]);
  // Coalesce pan/zoom, but don't discard the last change if the user
  // leaves for another document before the debounce timer fires.
  useEffect(() => {
    if (!active || !session.personal) return;
    return () => pendingViewSave.current?.();
  }, [active, session]);
  const [viewportSize, setViewportSize] = useState({
    width: 1024,
    height: 768,
  });
  useEffect(() => {
    const node = surface.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // A hidden personal workspace has no layout, but its mounted editors and
      // sandboxed renderer drafts still belong to the last visible viewport.
      if (width <= 0 || height <= 0) return;
      // A dock portal may still have no bounds at mount. Use its first real size.
      const initial = openingCamera(session.canvasId, width, height);
      if (initial) {
        initialViewResolved.current = true;
        setCamera(initial);
      }
      setViewportSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [session.canvasId]);
  // A project file doesn't include the previous machine's private view. Wait
  // for local restoration and a visible pane. Later peer edits or resizes
  // must never pull the canvas away from the user's current position.
  useLayoutEffect(() => {
    const pane = surface.current;
    if (
      initialViewResolved.current ||
      !cameraReady ||
      !active ||
      !pane?.clientWidth ||
      !pane.clientHeight
    )
      return;
    if (
      !state.objects.length &&
      !(session.personal ? state.localReady : state.connection === "online")
    )
      return;
    initialViewResolved.current = true;
    const initial = templateCamera(
      state.objects,
      pane.clientWidth,
      pane.clientHeight,
    );
    if (initial) setCamera(initial);
  }, [
    active,
    cameraReady,
    session.personal,
    state.objects,
    state.localReady,
    state.connection,
    viewportSize,
  ]);
  const toolsHidden = !!restoreTools;
  const previouslyHidden = useRef(false);
  useLayoutEffect(() => {
    if (previouslyHidden.current === toolsHidden) return;
    previouslyHidden.current = toolsHidden;
    const node = surface.current;
    const offset =
      toolsHidden &&
      cameraReady &&
      node &&
      node.clientWidth &&
      node.clientHeight
        ? {
            x: (node.clientWidth - viewportSize.width) / 2,
            y: (node.clientHeight - viewportSize.height) / 2,
          }
        : { x: 0, y: 0 };
    if (offset.x === viewOffset.x && offset.y === viewOffset.y) return;
    glide.current?.cancel();
    setCamera((c) => ({
      ...c,
      x: c.x + offset.x - viewOffset.x,
      y: c.y + offset.y - viewOffset.y,
    }));
    setViewOffset(offset);
  }, [toolsHidden, cameraReady, viewportSize, viewOffset]);
  const [tool, setTool] = useState("select");
  const [quick, setQuick] = useState<QuickLocation>();
  const [editing, setEditing] = useState<string | null>(null);
  // A microtask from an embedded editor can run before the window listener.
  // An Escape used to end editing must not also deselect / move the camera.
  const editorEscapes = useRef(new WeakSet<KeyboardEvent>());
  const [focusedBody, setFocusedBody] = useState<string | null>(null);
  const enterObject = useCallback(
    (object: CanvasObject) => {
      if (object.data.locked || ["section", "group"].includes(object.kind))
        return;
      setSelected([object.id]);
      setTool("select");
      const frame = inspectorFrame(object);
      const viewport = surface.current;
      if (frame && viewport) {
        const { clientWidth: w, clientHeight: h } = viewport;
        const { x, y, zoom } = currentView.current;
        const left = x + frame.left * zoom;
        const top = y + frame.top * zoom;
        if (
          !needsWindow(w, h, frame.width, frame.height) &&
          (zoom < 0.65 ||
            left < 66 ||
            top < 12 ||
            left + frame.width * zoom > w - 12 ||
            top + frame.height * zoom > h - 12)
        )
          revealObject(object.id, true);
        else setEditing(object.id);
        return;
      }
      if (object.kind === "html" && !object.data.localFileId) {
        if (object.data.htmlExperience === "intelligence")
          surface.current
            ?.querySelector<HTMLElement>(
              `[data-object-id="${CSS.escape(object.id)}"] .intelligence-control`,
            )
            ?.focus({ preventScroll: true });
        else if (session.editable && htmlRunSnapshot(session, object.id).source)
          updateHtmlRun(session, object.id, { input: true });
      } else if (object.kind === "ui-design") {
        updateDesignView(session, object, { selecting: true });
      } else if (
        (ade(object) || isLiveSurface(object.kind)) &&
        cameraLatest.current.zoom < 0.65
      ) {
        // Entering a tiny overview should reveal a readable surface. The
        // previous overview stays in the same Alt+Left navigation trail.
        revealObject(object.id, true);
      } else if (ade(object)?.tool === "gameEditor") {
        revealObject(object.id, true, false);
      } else setEditing(object.id);
    },
    [session, setSelected],
  );
  useEffect(() => {
    if (
      editing &&
      (!active ||
        !selected.includes(editing) ||
        !state.objects.some(
          (object) => object.id === editing && !object.data.locked,
        ))
    )
      setEditing(null);
    for (const object of state.objects) {
      if (active && selected.includes(object.id) && !object.data.locked)
        continue;
      if (object.kind === "html" && htmlRunSnapshot(session, object.id).input)
        updateHtmlRun(session, object.id, { input: false });
      if (object.kind === "ui-design" && designView(session, object).selecting)
        updateDesignView(session, object, { selecting: false });
    }
  }, [active, selected, editing, state.objects, session]);
  useLayoutEffect(() => {
    if (!editing) return;
    let stopWaiting: (() => void) | undefined;
    const frame = requestAnimationFrame(() => {
      const body = surface.current?.querySelector<HTMLElement>(
        `[data-object-id="${CSS.escape(editing)}"] > .object-body`,
      );
      if (
        !body ||
        (body.contains(document.activeElement) &&
          document.activeElement !== body &&
          !document.activeElement?.matches(".ade"))
      )
        return;
      if (body.parentElement?.dataset.ade) {
        stopWaiting = focusTool(body);
        return;
      }
      const input =
        body.querySelector<HTMLElement>("[data-ade-autofocus]") ??
        body.querySelector<HTMLElement>(
          '.cm-content,[contenteditable="true"],textarea,input:not([type="checkbox"]),select',
        );
      (input ?? body.querySelector("iframe") ?? body).focus({
        preventScroll: true,
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      stopWaiting?.();
    };
  }, [editing]);
  useEffect(() => {
    if (!editRequest || !session.editable) return;
    const object = session
      .snapshot()
      .objects.find((item) => item.id === editRequest.id);
    if (!object || object.data.locked) return;
    setSelected([object.id]);
    setTool("select");
    setEditing(object.id);
  }, [editRequest, session, setSelected]);
  const [drafts, setDrafts] = useState<CanvasDrafts>({});
  const pendingDrafts = useRef<CanvasDrafts>({});
  const draftFrame = useRef<number | null>(null);
  const previewDrafts = (next: CanvasDrafts) => {
    pendingDrafts.current = next;
    if (draftFrame.current !== null) return;
    draftFrame.current = requestAnimationFrame(() => {
      draftFrame.current = null;
      setDrafts(pendingDrafts.current);
    });
  };
  const cancelDraftFrame = useCallback(() => {
    if (draftFrame.current !== null) cancelAnimationFrame(draftFrame.current);
    draftFrame.current = null;
  }, []);
  useEffect(() => cancelDraftFrame, [cancelDraftFrame]);
  const clearDrafts = useCallback(() => {
    cancelDraftFrame();
    pendingDrafts.current = {};
    setDrafts(pendingDrafts.current);
  }, [cancelDraftFrame]);
  const baseObjects = useMemo(
    () =>
      resolveCanvasObjects(
        state.objects.map((object) => designCanvasObject(session, object)),
      ),
    [state.objects, session, designViewVersion],
  );
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  // Keep creation tools in the add menu while working with live objects.
  // Use persisted objects so panning and local dragging never move a control.
  const compactTools = useMemo(
    () => state.objects.some((o) => o.kind === "ade" && !o.data.hidden),
    [state.objects],
  );
  const draw = useCallback(() => {
    setTool("pen");
    setSelected([]);
    setEditing(null);
    surface.current?.focus({ preventScroll: true });
  }, [setSelected]);
  const [objectQuery, setObjectQuery] = useState("");
  const matchesObject = (name: string) => matchName(name, objectQuery);
  const { values: preferences } = useDevicePreferences();
  const { snap, grid } = preferences;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const editable = session.editable;
  useEffect(
    () => () => {
      if (inkFrame.current !== null) cancelAnimationFrame(inkFrame.current);
    },
    [],
  );
  const palettePlugins = useMemo(() => {
    const preferred = new Map<string, PluginType>();
    for (const plugin of plugins) {
      const current = preferred.get(plugin.kind);
      if (!current || (plugin.recommended && !current.recommended))
        preferred.set(plugin.kind, plugin);
    }
    return [...preferred.values()];
  }, [plugins]);
  const fontErrors = useDocumentFonts(state.objects, session.auth.token);
  useEffect(() => {
    if (!active) return;
    const select = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string }>).detail;
      if (session.objects.has(detail.id)) setSelected([detail.id]);
    };
    window.addEventListener("workanything-design-select", select);
    return () =>
      window.removeEventListener("workanything-design-select", select);
  }, [active, session, setSelected]);
  useEffect(() => {
    if (!active || tool !== "select") return;
    let frame = 0;
    const selectFocusedFrame = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Pointer events stay inside sandboxed renderers. Browser focus still
        // identifies their host without reading or intercepting child content.
        const element = document.activeElement;
        if (
          space.current ||
          !(element instanceof HTMLIFrameElement) ||
          !surface.current?.contains(element)
        )
          return;
        const id = element
          .closest(".canvas-object")
          ?.getAttribute("data-object-id");
        if (id) setSelected([id]);
      });
    };
    window.addEventListener("blur", selectFocusedFrame);
    return () => {
      window.removeEventListener("blur", selectFocusedFrame);
      cancelAnimationFrame(frame);
    };
  }, [active, tool, setSelected]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const selectFromContent = useCallback(
    (object: CanvasObject) => {
      if (object.kind === "ui-design")
        surface.current?.focus({ preventScroll: true });
      setSelected([object.id]);
    },
    [setSelected],
  );
  const contextTargets = useMemo(
    () =>
      selectedIds.size
        ? state.objects.filter((object) => selectedIds.has(object.id))
        : [],
    [state.objects, selectedIds],
  );
  const selectedObject = contextTargets[0];
  const contextBounds = useMemo(() => {
    const bounds = {
      left: Infinity,
      top: Infinity,
      right: -Infinity,
      bottom: -Infinity,
    };
    for (const object of contextTargets) {
      const box = visualBounds(object);
      bounds.left = Math.min(bounds.left, box.x);
      bounds.top = Math.min(bounds.top, box.y);
      bounds.right = Math.max(bounds.right, box.x + box.width);
      bounds.bottom = Math.max(bounds.bottom, box.y + box.height);
    }
    return bounds;
  }, [contextTargets]);
  const contextPosition = {
    left: contextBounds.left * camera.zoom + camera.x,
    top: contextBounds.top * camera.zoom + camera.y,
    right: contextBounds.right * camera.zoom + camera.x,
    bottom: contextBounds.bottom * camera.zoom + camera.y,
  };
  const editFrame =
    selectedObject && editing === selectedObject.id
      ? inspectorFrame(selectedObject)
      : undefined;
  const [relatedOnly] = useRelatedWires(session.auth, session.canvasId);
  const hover = useWireHover(active && tool === "select" && !cropId);
  const hoveredObject =
    hover.id && !editing && camera.zoom >= 0.42 && !selected.includes(hover.id)
      ? state.objects.find(
          (o) =>
            o.id === hover.id && !o.data.locked && !o.data.hidden && canWire(o),
        )
      : undefined;
  const pluginChannels = useChannelPlugin(session, selectedObject);
  const hasChannelTools =
    selected.length === 1 &&
    selectedObject &&
    !!(
      ade(selectedObject) ||
      channel(selectedObject) ||
      pluginChannels ||
      (selectedObject.kind === "html" && !selectedObject.data.localFileId)
    );
  const [trail, setTrail] = useState<
    {
      destination: string;
      camera: Camera;
      selected: string[];
      editing: string | null;
    }[]
  >([]);
  useEffect(() => {
    setTrail([]);
  }, [session]);
  const returnToPrevious = useCallback(() => {
    const entry = trail.at(-1);
    if (!entry) return;
    const visible = state.objects.filter(
      (o) => !o.data.hidden && entry.selected.includes(o.id),
    );
    setTrail(trail.slice(0, -1));
    navigate(entry.camera);
    setSelected(visible.map((o) => o.id));
    setEditing(
      visible.some((o) => o.id === entry.editing && !o.data.locked)
        ? entry.editing
        : null,
    );
    setFocusedBody(null);
    surface.current?.focus({ preventScroll: true });
  }, [state.objects, trail, setSelected, navigate]);
  useEffect(() => {
    if (!active || !trail.length) return;
    const back = (e: KeyboardEvent) => {
      if (
        e.key !== "ArrowLeft" ||
        !e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.isComposing ||
        e.defaultPrevented ||
        !surface.current?.contains(e.target as Node) ||
        (e.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"],dialog,[popover]:popover-open',
        )
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      returnToPrevious();
    };
    window.addEventListener("keydown", back, true);
    return () => window.removeEventListener("keydown", back, true);
  }, [active, trail, returnToPrevious]);
  const colorAvailable = useMemo(
    () => selected.length > 0 && canColorSelection(contextTargets, selected),
    [contextTargets, selected],
  );
  const mixedColor = useMemo(
    () => new Set(contextTargets.map((object) => object.color)).size > 1,
    [contextTargets],
  );
  useEffect(() => {
    if (!active) return;
    const reveal = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; canvas?: string }>)
        .detail;
      const id = detail?.id;
      if (
        !id ||
        (detail.canvas && detail.canvas !== session.canvasId) ||
        !session.objects.has(id)
      )
        return;
      const visit = (values: CanvasObject[]): CanvasObject | undefined => {
        for (const value of values) {
          if (value.id === id) return value;
          const found = visit(
            (value.data.__resolvedChildren as CanvasObject[] | undefined) ??
              (value as CanvasObject & { children?: CanvasObject[] })
                .children ??
              [],
          );
          if (found) return found;
        }
      };
      const resolved = resolveCanvasObjects(state.objects);
      const target =
          visit(resolved) ??
          state.objects.find((object) => object.id === id) ??
          session
            .snapshot()
            .objects.find((object) => object.id === id && !object.data.hidden),
        rect = surface.current?.getBoundingClientRect();
      if (!target || !rect) return;
      const follow = (
        event as CustomEvent<{
          open?: boolean;
          history?: boolean;
          include?: string[];
        }>
      ).detail;
      if (follow.history && (id !== editing || follow.include?.length))
        setTrail((prev) => [
          ...prev.slice(-31),
          { camera, selected, editing, destination: id },
        ]);
      // Opening a connected inspector keeps the source visible when both fit
      // at a readable scale. A deliberate group jump may still zoom farther.
      const pair =
        follow.open && !follow.include && ade(target)?.tool === "gameEditor"
          ? session
              .snapshot()
              .objects.map(channel)
              .find((w) => w && w.target === id && w.input === "scene")?.source
          : undefined;
      const companion = pair
        ? session
            .snapshot()
            .objects.find(
              (o) =>
                o.id === pair &&
                !o.data.hidden &&
                !o.data.private &&
                ade(o)?.tool === "game",
            )
        : undefined;
      const include =
        companion &&
        (Math.max(target.x + target.width, companion.x + companion.width) -
          Math.min(target.x, companion.x)) *
          0.82 <=
          rect.width - 144 &&
        (Math.max(target.y + target.height, companion.y + companion.height) -
          Math.min(target.y, companion.y)) *
          0.82 <=
          rect.height - 150
          ? [companion.id]
          : follow.include;
      if (Array.isArray(include) && include.length) {
        const ids = new Set([id, ...include]);
        const group = session
          .snapshot()
          .objects.filter(
            (o) => ids.has(o.id) && o.kind !== "connector" && !o.data.hidden,
          );
        if (!group.length) return;
        const left = Math.min(...group.map((o) => o.x)),
          top = Math.min(...group.map((o) => o.y));
        const width = Math.max(...group.map((o) => o.x + o.width)) - left;
        const height = Math.max(...group.map((o) => o.y + o.height)) - top;
        const zoom = Math.max(
          0.15,
          Math.min(1, (rect.width - 144) / width, (rect.height - 150) / height),
        );
        navigate({
          zoom,
          x: (rect.width - width * zoom) / 2 - left * zoom + 16,
          y: (rect.height - height * zoom) / 2 - top * zoom,
        });
        setSelected([id]);
        setEditing(
          follow.open &&
            (ade(target) || isLiveSurface(target.kind)) &&
            !target.data.locked
            ? id
            : null,
        );
        setFocusedBody(null);
        surface.current?.focus({ preventScroll: true });
        return;
      }
      // A connector's stored rectangle describes its creation, not its live
      // endpoints. Follow the curve currently drawn between the two objects.
      if (target.kind === "connector" && channel(target)) {
        const { start, end, label } = separateWires(
          connectorGeometry(target, indexConnectorScene(resolved)),
          wireOffsets(resolved).get(target.id) ?? 0,
        );
        const cx = label.x,
          cy = label.y + 10;
        const zoom = Math.max(
          0.15,
          Math.min(
            1,
            (rect.width - 144) /
              Math.max(
                1,
                2 * Math.max(Math.abs(cx - start.x), Math.abs(cx - end.x)),
              ),
            (rect.height - 150) /
              Math.max(
                1,
                2 * Math.max(Math.abs(cy - start.y), Math.abs(cy - end.y)),
              ),
          ),
        );
        (follow.history ? navigate : setCamera)({
          x: rect.width / 2 - cx * zoom,
          y: rect.height / 2 - cy * zoom,
          zoom,
        });
        setSelected([id]);
        setEditing(null);
        setFocusedBody(null);
        surface.current?.focus({ preventScroll: true });
        return;
      }
      const frame =
        follow.open && !target.data.locked ? inspectorFrame(target) : undefined;
      const width = frame?.width ?? target.width;
      const height = frame?.height ?? target.height;
      const foundation =
        (target.data.designFoundation as { role?: string } | undefined)
          ?.role === "board";
      const zoom = Math.min(
        1,
        Math.max(
          0.15,
          Math.min(
            (rect.width - 100) / width,
            foundation ? 1 : (rect.height - 140) / height,
          ),
        ),
      );
      (follow.history ? navigate : setCamera)({
        // Reserve the left tool rail when the object uses nearly all the width.
        x:
          rect.width / 2 -
          (target.x + target.width / 2) * zoom +
          (ade(target) || isLiveSurface(target.kind)
            ? Math.max(0, 70 - (rect.width - width * zoom) / 2)
            : 0),
        y: foundation
          ? 40 - target.y * zoom
          : rect.height / 2 - (target.y + target.height / 2) * zoom,
        zoom,
      });
      setSelected([id]);
      setEditing(
        follow.open &&
          (ade(target) || isLiveSurface(target.kind)) &&
          !target.data.locked
          ? id
          : null,
      );
      surface.current?.focus({ preventScroll: true });
    };
    window.addEventListener("workanything:reveal-object", reveal);
    return () =>
      window.removeEventListener("workanything:reveal-object", reveal);
  }, [
    active,
    session,
    state.objects,
    setSelected,
    camera,
    selected,
    editing,
    navigate,
  ]);
  const getPoint = (clientX: number, clientY: number): Point => {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  };
  const world = (point: Point): Point => ({
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  });

  function openQuick(point: Point, initial?: QuickPick) {
    const root = surface.current;
    if (
      !root ||
      !active ||
      tool !== "select" ||
      !session.editable ||
      session.viewOnly ||
      space.current ||
      cropId ||
      ink.current ||
      gesture.current
    )
      return;
    const bounds = root.getBoundingClientRect();
    setEditing(null);
    setSelected([]);
    setQuick({
      screen: { x: point.x + bounds.left, y: point.y + bounds.top },
      world: world(point),
      initial,
    });
  }
  useEffect(() => {
    if (!active || !editable || tool !== "select") setQuick(undefined);
  }, [active, editable, tool]);
  useLayoutEffect(() => setQuick(undefined), [session]);
  function placement(o: CanvasObject, point: Point) {
    const v = {
      ...world({ x: 78, y: 48 }),
      width: Math.max(1, viewportSize.width - 104) / camera.zoom,
      height: Math.max(1, viewportSize.height - 96) / camera.zoom,
    };
    return openSpace(
      {
        ...o,
        x: Math.max(
          v.x,
          Math.min(v.x + v.width - o.width, point.x - o.width / 2),
        ),
        y: Math.max(
          v.y,
          Math.min(v.y + v.height - o.height, point.y - o.height / 2),
        ),
      },
      session.snapshot().objects,
      v,
    );
  }
  const add = useCallback(
    (
      kind: string,
      position?: Point,
      databaseView?: "tables",
      center = false,
    ) => {
      if (!session.editable) return;
      const bounds = surface.current?.getBoundingClientRect();
      const x =
        position?.x ??
        ((bounds?.width ?? 1000) / 2 - camera.x) / camera.zoom - 110;
      const y =
        position?.y ??
        ((bounds?.height ?? 700) / 2 - camera.y) / camera.zoom - 80;
      const object = createObject(
        kind,
        Math.round(x),
        Math.round(y),
        Math.max(0, ...state.objects.map((o) => o.z)) + 1,
        palettePlugins.find((p) => p.kind === kind),
      );
      if (databaseView === "tables") {
        object.data = { ...object.data, databaseView };
        object.title = "DB 테이블 탐색";
        object.width = 800;
        object.height = 520;
      }
      if (
        ["database", "terminal", "markdown", "design-system", "ade"].includes(
          kind,
        ) &&
        !position
      ) {
        object.x = Math.round(
          ((bounds?.width ?? 1000) / 2 - camera.x) / camera.zoom -
            object.width / 2,
        );
        object.y = Math.round(
          ((bounds?.height ?? 700) / 2 - camera.y) / camera.zoom -
            object.height / 2,
        );
      }
      if (kind.startsWith("plugin:") && !position) {
        Object.assign(
          object,
          openSpace(object, state.objects, {
            x: (82 - camera.x) / camera.zoom,
            y: (64 - camera.y) / camera.zoom,
            width: ((bounds?.width ?? 1000) - 106) / camera.zoom,
            height: ((bounds?.height ?? 700) - 128) / camera.zoom,
          }),
        );
      }
      if (position && center)
        Object.assign(object, placement(object, position));
      if (isDesignObject(object)) addDesignObject(session, object);
      else session.add(object);
      if (kind === "terminal" && !session.personal)
        void startCanvasTerminal(session, object.id).catch(() => {});
      setSelected([object.id]);
      setEditing(
        ["sticky", "text", "shape", "markdown", "code", "mermaid"].includes(
          kind,
        )
          ? object.id
          : null,
      );
      setTool("select");
      surface.current?.focus({ preventScroll: true });
      return object;
    },
    [session, state.objects, camera, palettePlugins, setSelected, viewportSize],
  );
  const placeScreen = (screen: WebScreen, position?: Point) => {
    if (!session.personal || !editable || session.viewOnly) return;
    const rect = surface.current!.getBoundingClientRect();
    const width = 640,
      height = 420;
    const center = world({ x: rect.width / 2, y: rect.height / 2 });
    const object = {
      ...createObject(
        "browser",
        Math.round(position?.x ?? center.x - width / 2),
        Math.round(position?.y ?? center.y - height / 2),
        Math.max(0, ...state.objects.map((o) => o.z)) + 1,
      ),
      width,
      height,
      title: screen.title,
      data: { webScreenId: screen.id },
    };
    session.add(object);
    toggleScreen(object.id, true);
    setSelected([object.id]);
    setEditing(null);
    setTool("select");
  };
  const placeFile = (id: string, kind: string, position?: Point) => {
    if (!session.personal || !session.editable) return;
    const bounds = surface.current?.getBoundingClientRect();
    const object = createObject(
      kind,
      position?.x ?? ((bounds?.width ?? 1000) / 2 - camera.x) / camera.zoom,
      position?.y ?? ((bounds?.height ?? 700) / 2 - camera.y) / camera.zoom,
      Math.max(0, ...state.objects.map((o) => o.z)) + 1,
    );
    object.text = "";
    object.title = "";
    object.data = { localFileId: id };
    if (kind !== "markdown") {
      object.width = 520;
      object.height = 380;
    }
    if (!position) {
      object.x -= object.width / 2;
      object.y -= object.height / 2;
    }
    session.add(object);
    setSelected([object.id]);
  };
  // Panning changes the file placement transform. Keep it current without
  // causing the entire navigator tree to render on every camera frame.
  const placeCurrent = useRef(placeFile);
  useLayoutEffect(() => {
    placeCurrent.current = placeFile;
  });
  const placeFromNavigator = useCallback(
    (id: string, kind: string) => placeCurrent.current(id, kind),
    [],
  );
  const navigateFromTree = useCallback(
    (id: string) => revealObject(id, false, true),
    [],
  );
  const createDesign = useCallback(() => {
    const object = add("ui-screen");
    if (!object) return;
    requestUiTool(session, object.id, "edit");
    onOpenInspector?.();
  }, [add, session, onOpenInspector]);
  const createFoundation = useCallback(async () => {
    if (!session.editable) throw Error("편집 권한이 필요합니다.");
    const { createDesignFoundation } =
      await import("./designFoundationActions");
    if (!foundationActive.current) return;
    const rect = surface.current?.getBoundingClientRect();
    const { source } = await createDesignFoundation(session, {
      x: Math.round(((rect?.width ?? 1000) / 2 - camera.x) / camera.zoom - 600),
      y: Math.round(((rect?.height ?? 700) / 2 - camera.y) / camera.zoom - 240),
    });
    if (!foundationActive.current) return;
    setSelected([source.id]);
    setEditing(null);
    setTool("select");
    if (rect) {
      const zoom = Math.max(
        0.15,
        Math.min(1, (rect.width - 80) / source.width, 1),
      );
      setCamera({
        x: rect.width / 2 - (source.x + source.width / 2) * zoom,
        y: 96 - source.y * zoom,
        zoom,
      });
    }
  }, [session, camera, setSelected]);
  const openFoundationTool = useCallback(
    (tool: FoundationTool) => {
      if (selected.length !== 1)
        throw Error("기준표 또는 목업 하나를 선택하세요.");
      const target = session
        .snapshot()
        .objects.find((object) => object.id === selected[0]);
      if (!target || target.kind !== "ui-screen")
        throw Error("UI 화면을 선택하세요.");
      updateUiLocal(uiLocalKey(session, target.id), {
        previewDraft: false,
        mode: "edit",
      });
      requestUiTool(session, target.id, tool);
      onOpenInspector?.();
    },
    [selected, session, onOpenInspector],
  );
  const openDesignTool = useCallback(
    (tool: DesignTool) => {
      if (selected.length !== 1) throw Error("UI 화면 하나만 선택하세요.");
      const target = session
        .snapshot()
        .objects.find((object) => object.id === selected[0]);
      if (!target || target.kind !== "ui-screen")
        throw Error("UI 화면 하나를 선택하세요.");
      if (tool !== "play" && !session.editable)
        throw Error("읽기 전용에서는 수정할 수 없습니다.");
      requestUiTool(session, target.id, tool);
      if (tool !== "play") onOpenInspector?.();
    },
    [selected, session, onOpenInspector],
  );
  const inspectDesign = useCallback(() => {
    if (selected.length !== 1) return;
    const target = session
      .snapshot()
      .objects.find((object) => object.id === selected[0]);
    if (!target || target.kind !== "ui-screen") return;
    if (session.editable)
      requestUiTool(
        session,
        target.id,
        (target.data.designFoundation as { role?: string } | undefined)
          ?.role === "board"
          ? "foundation-tokens"
          : "edit",
      );
    onOpenInspector?.();
  }, [selected, session, onOpenInspector]);
  const duplicate = useCallback(() => {
    if (!session.editable) return;
    const source = expandSelection(selected, state.objects);
    const copies = remapObjects(
      source.map((object) => ({
        ...object,
        data: copiedData(object.data),
      })),
      24,
    ).map((object, index) => ({
      ...object,
      x: source[index].x + 24,
      y: source[index].y + 24,
      z: source[index].z + state.objects.length,
    }));
    void Promise.all(copies.map((object) => session.prepareImage(object)))
      .then((prepared) => {
        if (!session.editable || session.viewOnly)
          throw Error("편집 권한이 필요합니다.");
        session.undoManager.stopCapturing();
        session.transact(() =>
          prepared.forEach((object) => insertObject(session.doc, object)),
        );
        session.undoManager.stopCapturing();
        setSelected(prepared.map((object) => object.id));
      })
      .catch(reportViewFailure);
  }, [session, selected, state.objects, setSelected]);
  const group = useCallback(() => {
    if (!session.editable || selected.length < 2) return;
    const objects = state.objects.filter((object) =>
      selected.includes(object.id),
    );
    const x = Math.min(...objects.map((o) => o.x)) - 20,
      y = Math.min(...objects.map((o) => o.y)) - 40;
    const groupObject = {
      ...createObject(
        "section",
        x,
        y,
        Math.min(...objects.map((o) => o.z)) - 1,
      ),
      title: "선택 묶음",
      width: Math.max(...objects.map((o) => o.x + o.width)) - x + 20,
      height: Math.max(...objects.map((o) => o.y + o.height)) - y + 20,
    };
    session.undoManager.stopCapturing();
    session.transact(() => {
      insertObject(session.doc, groupObject);
      for (const object of objects)
        session.objects.get(object.id)?.set("parentId", groupObject.id);
    });
    session.undoManager.stopCapturing();
    setSelected([groupObject.id]);
  }, [session, selected, state.objects, setSelected]);
  const connect = () => {
    if (selected.length !== 2 || !editable) return;
    const [from, to] = selected.map((id) =>
      state.objects.find((o) => o.id === id)!,
    );
    const object = {
      ...createObject(
        "connector",
        from.x,
        from.y,
        Math.max(...state.objects.map((o) => o.z)) + 1,
      ),
      title: "연결",
      width: Math.max(20, Math.abs(to.x - from.x)),
      height: Math.max(20, Math.abs(to.y - from.y)),
      color: "#606b7b",
      data: { fromId: from.id, toId: to.id },
    };
    session.add(object);
    setSelected([object.id]);
  };
  // Adding a tool can take the user away from the source in a crowded
  // viewport. Use the same local, reversible camera as a link traversal.
  const revealAddition = (id: string, next: Camera) => {
    if (next.x === camera.x && next.y === camera.y && next.zoom === camera.zoom)
      return;
    setTrail((prev) => [
      ...prev.slice(-31),
      { destination: id, camera, selected, editing },
    ]);
    navigate(next);
  };
  const addAde = (
    tool: AdeTool,
    inputs: CanvasObject[] = [],
    point?: Point,
  ) => {
    if (!session.editable) return;
    const bounds = surface.current?.getBoundingClientRect();
    const object = block(
      tool,
      0,
      0,
      Math.max(0, ...state.objects.map((o) => o.z)) + 1,
      tool === "model" ? { waitingForSource: true } : {},
    );
    if (point) Object.assign(object, placement(object, point));
    else if (inputs.length) {
      const right = inputs.reduce((a, b) =>
        a.x + a.width > b.x + b.width ? a : b,
      );
      Object.assign(
        object,
        nextPosition(right, state.objects, object.width, object.height),
      );
    } else {
      const center = world({
        x: (bounds?.width ?? 1000) / 2,
        y: (bounds?.height ?? 700) / 2,
      });
      const desired = {
        ...object,
        x: center.x - object.width / 2,
        y: center.y - object.height / 2,
      };
      Object.assign(
        object,
        openSpace(desired, state.objects, {
          ...world({ x: 84, y: 64 }),
          width: ((bounds?.width ?? 1000) - 108) / camera.zoom,
          height: ((bounds?.height ?? 700) - 122) / camera.zoom,
        }),
      );
    }
    commitAde(session, [
      object,
      ...inputs.map((input) => adeLink(input, object, "input")),
    ]);
    setSelected([object.id]);
    setEditing(
      point && ["parameter", "formula", "metric"].includes(tool)
        ? null
        : object.id,
    );
    setTool("select");
    fitAddition(object, bounds);
  };
  const arriving = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = arriving.current;
    if (!id) return;
    arriving.current = undefined;
    const node = surface.current?.querySelector<HTMLElement>(
      '[data-object-id="' + CSS.escape(id) + '"] > .object-body',
    );
    if (!node || !node.animate || motionReduced() || document.hidden) return;
    const entering = node.animate(
      [
        { opacity: 0.32, scale: ".97" },
        { opacity: 1, scale: "1" },
      ],
      {
        duration: 170,
        easing: "cubic-bezier(.2,.82,.28,1)",
      },
    );
    const stop = () => entering.cancel();
    const clear = watchMotion(stop);
    node.addEventListener("pointerdown", stop, true);
    const done = () => {
      node.removeEventListener("pointerdown", stop, true);
      clear();
    };
    void entering.finished.then(done, done);
    return stop;
  }, [state.objects]);
  async function quickAdd(pick: QuickPick, signal: AbortSignal) {
    if (!quick || signal.aborted || !session.editable || session.viewOnly)
      return;
    const point = quick.world;
    const bounds = surface.current?.getBoundingClientRect();
    if ("tool" in pick) {
      surface.current?.focus({ preventScroll: true });
      return addAde(pick.tool, [], point);
    }
    if ("object" in pick) {
      const added = add(pick.object, point, undefined, true);
      if (added) fitAddition(added, bounds);
      return;
    }
    const front = () =>
      Math.max(0, ...session.snapshot().objects.map((o) => o.z)) + 1;
    const item =
      "file" in pick
        ? await clipboardImage(pick.file, createObject, front())
        : await createValue(pick.value, createObject, front());
    if (signal.aborted || !foundationActive.current) return;
    const prepared = await session.prepareImage(
      item,
      undefined,
      "file" in pick ? { width: 480, height: 360 } : undefined,
    );
    if (signal.aborted || !foundationActive.current) return;
    const object = { ...prepared, ...placement(prepared, point), z: front() };
    arriving.current = object.id;
    commitAde(session, [object]);
    // The freshly created content is ready for direct manipulation. No
    // implicit code execution, navigation or editor is started by a paste.
    setEditing(null);
    setSelected([]);
    surface.current?.focus({ preventScroll: true });
    fitAddition(object, bounds);
  }
  function fitAddition(object: CanvasObject, bounds?: DOMRect) {
    if (bounds) {
      const zoom = Math.min(
        camera.zoom,
        Math.max(
          0.15,
          Math.min(
            (bounds.width - 118) / object.width,
            (bounds.height - 136) / object.height,
          ),
        ),
      );
      const x = Math.max(
        82 - object.x * zoom,
        Math.min(
          camera.x,
          bounds.width - 32 - (object.x + object.width) * zoom,
        ),
      );
      const y = Math.max(
        70 - object.y * zoom,
        Math.min(
          camera.y,
          bounds.height - 62 - (object.y + object.height) * zoom,
        ),
      );
      revealAddition(object.id, { x, y, zoom });
    }
  }
  const fit = useCallback(() => {
    const objects = baseObjects.filter((o) => o.kind !== "connector");
    if (!objects.length) return setCamera({ x: 70, y: 100, zoom: 1 });
    const x = Math.min(...objects.map((o) => o.x)),
      y = Math.min(...objects.map((o) => o.y)),
      width = Math.max(...objects.map((o) => o.x + o.width)) - x,
      height = Math.max(...objects.map((o) => o.y + o.height)) - y;
    const bounds = surface.current!.getBoundingClientRect();
    const zoom = Math.min(
      1.5,
      (bounds.width - 120) / width,
      (bounds.height - 180) / height,
    );
    setCamera({
      x: (bounds.width - width * zoom) / 2 - x * zoom,
      y: (bounds.height - height * zoom) / 2 - y * zoom,
      zoom,
    });
  }, [baseObjects]);

  const cancelGesture = useCallback(
    (id?: number) => {
      const drag = gesture.current;
      const pen = ink.current;
      const owner = drag?.pointerId ?? pen?.pointerId;
      if (owner === undefined || (id !== undefined && id !== owner)) return;
      gesture.current = null;
      ink.current = null;
      if (surface.current?.hasPointerCapture(owner))
        surface.current.releasePointerCapture(owner);
      if (drag?.type === "pan") setCamera(drag.camera);
      if (pen) setInkDraft([]);
      if (drag) {
        clearDrafts();
        setMarquee(null);
      }
    },
    [clearDrafts],
  );
  useEffect(() => {
    if (!active) {
      cancelGesture();
      holdPan(false);
    }
  }, [active, cancelGesture, holdPan]);
  useEffect(() => {
    if (!active) return;
    const keydown = (event: KeyboardEvent) => {
      if (editorEscapes.current.has(event)) return;
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        editing &&
        !event.isComposing &&
        surface.current &&
        (surface.current.contains(event.target as Node) ||
          // File drop controls disappear once an imported source takes over.
          (event.target === document.body &&
            !document.querySelector("dialog[open],[popover]:popover-open"))) &&
        !(event.target as HTMLElement).closest("dialog")
      ) {
        event.preventDefault();
        setEditing(null);
        surface.current.focus({ preventScroll: true });
        return;
      }
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"],dialog,button:not(.intelligence-control,.ade-grip),a,[role="listbox"],[role="slider"]',
        ) ||
        ((event.target as HTMLElement).closest(".intelligence-control") &&
          ["Enter", " ", "Tab"].includes(event.key))
      )
        return;
      if (!surface.current?.contains(event.target as Node)) return;
      if (ink.current && event.key !== "Escape") {
        event.preventDefault();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (event.key === "?") {
        event.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (event.code === "Space") {
        holdPan(true);
        event.preventDefault();
      }
      if (event.key === "Escape") {
        if (
          restoreTools &&
          tool === "select" &&
          !selected.length &&
          !gesture.current &&
          !ink.current &&
          !document.querySelector("dialog[open], [popover]:popover-open")
        ) {
          event.preventDefault();
          restoreTools();
          return;
        }
        if (
          !gesture.current &&
          trail.length &&
          selected.includes(trail.at(-1)!.destination)
        ) {
          event.preventDefault();
          returnToPrevious();
          return;
        }
        cancelGesture();
        setInkLimit(false);
        setEditing(null);
        setSelected([]);
        setTool("select");
        surface.current?.focus({ preventScroll: true });
      }
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? session.redo() : session.undo();
      }
      if (mod && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setSelected(
          resolveCanvasObjects(presented(state.objects)).map((o) => o.id),
        );
      }
      if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicate();
      }
      if (mod && event.key.toLowerCase() === "g") {
        event.preventDefault();
        group();
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selected.length
      ) {
        event.preventDefault();
        session.remove(
          expandSelection(selected, state.objects).map((o) => o.id),
        );
        setSelected([]);
      }
      if (
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
          event.key,
        ) &&
        selected.length &&
        editable
      ) {
        event.preventDefault();
        const step = event.shiftKey
          ? preferences.largeNudge
          : preferences.nudge;
        if (!event.repeat) session.undoManager.stopCapturing();
        session.transact(() =>
          expandSelection(selected, state.objects)
            .filter((object) => !object.data.locked)
            .forEach((object) => {
              const map = session.objects.get(object.id)!;
              map.set(
                "x",
                object.x +
                  (event.key === "ArrowRight"
                    ? step
                    : event.key === "ArrowLeft"
                      ? -step
                      : 0),
              );
              map.set(
                "y",
                object.y +
                  (event.key === "ArrowDown"
                    ? step
                    : event.key === "ArrowUp"
                      ? -step
                      : 0),
              );
            }),
        );
      }
      if (!mod && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "v") setTool("select");
        if (key === "h") setTool("hand");
        if (key === "p" && editable) draw();
        if (key === "n") add("sticky");
        if (key === "t") add("text");
        if (key === "r") add("shape");
        if (key === "f") fit();
        if (
          key === "enter" &&
          !selectedObject &&
          event.target === surface.current &&
          editable &&
          tool === "select"
        ) {
          event.preventDefault();
          openQuick({
            x: surface.current.clientWidth / 2,
            y: surface.current.clientHeight / 2,
          });
        }
        if (
          key === "enter" &&
          selectedObject &&
          !(event.target as HTMLElement).closest(".ade-grip")
        ) {
          event.preventDefault();
          enterObject(selectedObject);
        }
      }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.code === "Space") holdPan(false);
      if (
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        session.undoManager.stopCapturing();
    };
    const blur = () => {
      holdPan(false);
      cancelGesture();
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", blur);
    };
  }, [
    active,
    session,
    state.objects,
    selected,
    selectedObject,
    editable,
    add,
    fit,
    draw,
    tool,
    restoreTools,
    duplicate,
    group,
    setSelected,
    preferences.nudge,
    preferences.largeNudge,
    editing,
    enterObject,
    trail,
    returnToPrevious,
    cancelGesture,
    holdPan,
  ]);

  useEffect(() => {
    session.presence(
      active
        ? { selection: selected }
        : { selection: [], editing: null, cursor: null },
      !active,
    );
    if (!active) session.awareness.setLocalStateField("selection", null);
    if (selected.some((id) => !session.objects.has(id)))
      setSelected(selected.filter((id) => session.objects.has(id)));
  }, [active, selected, state.objects, session, setSelected]);
  useEffect(() => {
    const node = surface.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (ink.current) {
        event.preventDefault();
        return;
      }
      if (
        (event.target as HTMLElement).closest(
          ".canvas-toolbar,.zoom-controls,.team-canvas-tools,.presentation-stage,dialog,.ade-quick-picker",
        )
      )
        return;
      if (
        (event.target as HTMLElement).closest(".object-body") &&
        !(event.target as HTMLElement).closest(".intelligence-surface") &&
        !(event.ctrlKey || event.metaKey)
      )
        return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const point = getPoint(event.clientX, event.clientY);
        setCamera((current) => {
          const zoom = Math.max(
            0.15,
            Math.min(3, current.zoom * Math.exp(-event.deltaY * 0.008)),
          );
          return {
            zoom,
            x: point.x - ((point.x - current.x) * zoom) / current.zoom,
            y: point.y - ((point.y - current.y) * zoom) / current.zoom,
          };
        });
      } else
        setCamera((current) => ({
          ...current,
          x: current.x - event.deltaX,
          y: current.y - event.deltaY,
        }));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);

  const startGesture = (
    event: ReactPointerEvent,
    type: Gesture["type"],
    values: CanvasObject[] = [],
  ) => {
    event.preventDefault();
    event.stopPropagation();
    surface.current?.focus({ preventScroll: true });
    if (type !== "move") surface.current?.setPointerCapture(event.pointerId);
    gesture.current = {
      type,
      start: getPoint(event.clientX, event.clientY),
      camera,
      values,
      baseSelection: event.shiftKey ? selected : [],
      pointerId: event.pointerId,
      moved: false,
    };
    if (type !== "pan") setEditing(null);
  };
  const beginInk = (event: ReactPointerEvent) => {
    if (!session.editable || event.button !== 0 || ink.current) return;
    event.preventDefault();
    event.stopPropagation();
    surface.current?.focus({ preventScroll: true });
    surface.current?.setPointerCapture(event.pointerId);
    gesture.current = null;
    clearDrafts();
    setMarquee(null);
    setEditing(null);
    setSelected([]);
    setInkLimit(false);
    const point = world(getPoint(event.clientX, event.clientY));
    ink.current = {
      points: [point],
      camera: { ...camera },
      color: inkColor,
      width: inkWidth,
      pointerId: event.pointerId,
    };
    setInkDraft([point]);
  };
  const objectDown = (event: ReactPointerEvent, object: CanvasObject) => {
    if (tool === "pen" && event.button === 0 && !space.current) {
      beginInk(event);
      return;
    }
    if (tool === "hand" || space.current || event.button === 1)
      return startGesture(event, "pan");
    if (event.button !== 0) return;
    if (
      (event.target as HTMLElement).closest(".object-body") &&
      bodyInteractive(object)
    )
      return;
    event.stopPropagation();
    surface.current?.focus({ preventScroll: true });
    if (event.shiftKey) {
      setSelected(
        selected.includes(object.id)
          ? selected.filter((id) => id !== object.id)
          : [...selected, object.id],
      );
      return;
    }
    const ids = selected.includes(object.id) ? selected : [object.id];
    setSelected(ids);
    if (editable && !object.data.locked && event.button === 0)
      startGesture(
        event,
        "move",
        expandSelection(ids, state.objects).filter((o) => !o.data.locked),
      );
  };
  const pointerMove = (event: ReactPointerEvent) => {
    const point = getPoint(event.clientX, event.clientY),
      position = world(point);
    if (active) session.presence({ cursor: position, selection: selected });
    if (ink.current) {
      if (event.pointerId !== ink.current.pointerId) return;
      const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const next = samples.length ? samples : [event.nativeEvent];
      for (const sample of next) {
        if (ink.current.points.length >= MAX_INK_POINTS) {
          setInkLimit(true);
          break;
        }
        const p = getPoint(sample.clientX, sample.clientY);
        ink.current.points.push({
          x: (p.x - ink.current.camera.x) / ink.current.camera.zoom,
          y: (p.y - ink.current.camera.y) / ink.current.camera.zoom,
        });
      }
      if (inkFrame.current === null)
        inkFrame.current = requestAnimationFrame(() => {
          inkFrame.current = null;
          inkPreview.current?.setAttribute(
            "points",
            ink.current?.points
              .map((point) => `${point.x},${point.y}`)
              .join(" ") ?? "",
          );
        });
      return;
    }
    const dragGesture = gesture.current;
    if (!dragGesture || dragGesture.pointerId !== event.pointerId) return;
    if (dragGesture.type === "move") {
      if (
        !dragGesture.moved &&
        Math.hypot(
          point.x - dragGesture.start.x,
          point.y - dragGesture.start.y,
        ) < 4
      )
        return;
      dragGesture.moved = true;
      if (!surface.current?.hasPointerCapture(event.pointerId))
        surface.current?.setPointerCapture(event.pointerId);
    }
    const dx = (point.x - dragGesture.start.x) / dragGesture.camera.zoom,
      dy = (point.y - dragGesture.start.y) / dragGesture.camera.zoom;
    if (dragGesture.type === "pan")
      setCamera({
        ...dragGesture.camera,
        x: dragGesture.camera.x + point.x - dragGesture.start.x,
        y: dragGesture.camera.y + point.y - dragGesture.start.y,
      });
    else if (dragGesture.type === "move") {
      const base = dragGesture.values[0];
      const adjustX =
        snap && !event.altKey && base
          ? Math.round((base.x + dx) / 8) * 8 - base.x
          : dx;
      const adjustY =
        snap && !event.altKey && base
          ? Math.round((base.y + dy) / 8) * 8 - base.y
          : dy;
      previewDrafts(
        Object.fromEntries(
          dragGesture.values.map((o) => [
            o.id,
            { x: Math.round(o.x + adjustX), y: Math.round(o.y + adjustY) },
          ]),
        ),
      );
    } else if (dragGesture.type === "resize") {
      const object = dragGesture.values[0];
      if (object.kind === "image") {
        previewDrafts({ [object.id]: imageResize(object, dx, dy) });
        return;
      }
      let width = Math.max(48, object.width + dx),
        height = Math.max(40, object.height + dy);
      if (event.shiftKey) height = width / (object.width / object.height);
      previewDrafts({
        [object.id]: { width: Math.round(width), height: Math.round(height) },
      });
    } else {
      const start = {
        x:
          (dragGesture.start.x - dragGesture.camera.x) /
          dragGesture.camera.zoom,
        y:
          (dragGesture.start.y - dragGesture.camera.y) /
          dragGesture.camera.zoom,
      };
      const rect = {
        x: Math.min(start.x, position.x),
        y: Math.min(start.y, position.y),
        width: Math.abs(position.x - start.x),
        height: Math.abs(position.y - start.y),
      };
      setMarquee(rect);
      setSelected([
        ...new Set([
          ...dragGesture.baseSelection,
          ...presented(state.objects, dragGesture.baseSelection)
            .filter(
              (o) =>
                o.x >= rect.x &&
                o.y >= rect.y &&
                o.x + o.width <= rect.x + rect.width &&
                o.y + o.height <= rect.y + rect.height,
            )
            .map((o) => o.id),
        ]),
      ]);
    }
  };
  const finishGesture = (event?: ReactPointerEvent) => {
    if (
      event &&
      gesture.current &&
      event.pointerId !== gesture.current.pointerId
    )
      return;
    if (ink.current) {
      if (event && event.pointerId !== ink.current.pointerId) return;
      const current = ink.current;
      ink.current = null;
      setInkDraft([]);
      if (session.editable) {
        addDesignObject(
          session,
          inkObject(
            current.points,
            current.color,
            current.width,
            Math.max(0, ...state.objects.map((object) => object.z)) + 1,
          ),
        );
        setSelected([]);
      }
      return;
    }
    if (
      session.editable &&
      gesture.current &&
      (gesture.current.type === "move" || gesture.current.type === "resize")
    ) {
      const locked = new Set(
        session
          .snapshot()
          .objects.filter((object) => object.data.locked)
          .map((object) => object.id),
      );
      session.undoManager.stopCapturing();
      session.transact(() => {
        for (const [id, values] of Object.entries(pendingDrafts.current)) {
          const map = session.objects.get(id);
          if (map && !locked.has(id))
            for (const [key, value] of Object.entries(values))
              if (
                map.get("kind") === "instance" &&
                (key === "width" || key === "height")
              )
                setSharedPath(
                  map,
                  `data.instance.overrideFields.$root|${key}`,
                  value,
                );
              else map.set(key, value);
        }
      });
      session.undoManager.stopCapturing();
    }
    if (event && surface.current?.hasPointerCapture(event.pointerId))
      surface.current.releasePointerCapture(event.pointerId);
    gesture.current = null;
    clearDrafts();
    setMarquee(null);
  };
  const [trace, setTrace] = useState<{ owner: string; ids: string[] }>();
  useEffect(() => {
    const highlight = (event: Event) => {
      const data = (event as CustomEvent).detail;
      if (
        !active ||
        data?.canvasId !== session.canvasId ||
        typeof data.owner !== "string" ||
        !Array.isArray(data.ids)
      )
        return;
      if (!data.ids.length)
        setTrace((previous) =>
          previous?.owner === data.owner ? undefined : previous,
        );
      else setTrace({ owner: data.owner, ids: data.ids.slice(0, 500) });
    };
    window.addEventListener("workanything:trace", highlight);
    return () => window.removeEventListener("workanything:trace", highlight);
  }, [active, session]);
  const highlighted = useMemo(
    () => new Set(active && trace && trace.owner === editing ? trace.ids : []),
    [trace, active, editing],
  );
  const hasHistory = useMemo(
    () => baseObjects.some((o) => ade(o)?.inHistory === true),
    [baseObjects],
  );
  const shownIds = useMemo(
    () =>
      hasHistory
        ? new Set(
            presented(baseObjects, [...selected, ...highlighted]).map(
              (o) => o.id,
            ),
          )
        : null,
    [hasHistory, baseObjects, selected, highlighted],
  );
  const visible = useMemo(
    () =>
      shownIds ? baseObjects.filter((o) => shownIds.has(o.id)) : baseObjects,
    [baseObjects, shownIds],
  );
  const adePinned = useMemo(
    () => visible.filter(keepAdeView).map((o) => o.id),
    [visible],
  );
  const baseScene = useMemo(() => createCanvasScene(visible), [visible]);
  const movable = useMemo(
    () => movableCanvasRoots(state.objects, baseScene.roots),
    [state.objects, baseScene],
  );
  const moved = useMemo(
    () => movedCanvasRoots(drafts, movable, baseScene.roots),
    [drafts, movable, baseScene],
  );
  const scene = useMemo(
    () =>
      moved
        ? baseScene
        : createCanvasScene(
            resolveCanvasObjects(
              state.objects
                .filter((o) => !shownIds || shownIds.has(o.id))
                .map((object) =>
                  designCanvasObject(
                    session,
                    drafts[object.id]
                      ? { ...object, ...drafts[object.id] }
                      : object,
                  ),
                ),
            ),
          ),
    [
      baseScene,
      moved,
      state.objects,
      drafts,
      session,
      designViewVersion,
      shownIds,
    ],
  );
  const selectedConnector =
    selected.length === 1 && selectedObject?.kind === "connector"
      ? selectedObject
      : undefined;
  const writeConnector = (
    field: "fromId" | "toId" | "arrow" | "relation",
    value: string,
  ) => {
    if (
      !selectedConnector ||
      !session.editable ||
      selectedConnector.data.locked
    )
      return;
    session.undoManager.stopCapturing();
    session.transact(() => {
      const map = session.objects.get(selectedConnector.id);
      if (map) setSharedPath(map, `data.${field}`, value || undefined);
    });
    session.undoManager.stopCapturing();
  };
  const view = useMemo(
    () => cameraView(camera, viewportSize),
    [camera, viewportSize],
  );
  const wireSpread = useMemo(() => wireOffsets(visible), [visible]);
  const connectorViews = useMemo(
    () =>
      scene.queryConnectors(view, selectedIds, moved).map((item) => ({
        ...item,
        geometry: separateWires(item.geometry, wireSpread.get(item.id) ?? 0),
      })),
    [scene, view, selectedIds, moved, wireSpread],
  );
  const selectedWire =
    hasChannelTools && selectedObject.kind === "connector"
      ? connectorViews.find((item) => item.object.id === selectedObject.id)
          ?.geometry
      : undefined;
  const wireCenter = selectedWire
    ? {
        x: camera.x + selectedWire.label.x * camera.zoom,
        y: camera.y + (selectedWire.label.y + 10) * camera.zoom,
      }
    : undefined;

  const isVisible = (o: CanvasObject) => overlaps(visualBounds(o), view);
  const directSignal = (object: CanvasObject) =>
    tool === "select" &&
    editable &&
    active &&
    camera.zoom >= 0.42 &&
    !object.data.locked &&
    ((object.kind === "table" && object.data.tablePreview === "values") ||
      ["parameter", "metric", "model", "architecture", "game"].includes(
        ade(object)?.tool ?? "",
      ) ||
      (ade(object)?.tool === "formula" && ade(object)?.plot === true));
  const bodyInteractive = (object: CanvasObject) =>
    !object.data.locked &&
    (webScreenId(object) !== null ||
      editing === object.id ||
      (object.kind === "ui-design" &&
        selected.includes(object.id) &&
        designView(session, object).selecting) ||
      (object.kind === "html" && htmlRunSnapshot(session, object.id).input));
  // An active editor/IME and selected request's device-only form draft must not
  // be destroyed by camera movement. HTML browsing contexts also retain live
  // execution state. Derived VM/GPU previews remain suspendable.
  const bodyPinned = (o: CanvasObject) =>
    liveScreens.has(o.id) ||
    o.kind === "database" ||
    o.kind === "terminal" ||
    o.kind === "html" ||
    keepAdeView(o) ||
    (o.kind === "ade" && selected.includes(o.id)) ||
    (editing === o.id && !["script", "shader"].includes(o.kind)) ||
    focusedBody === o.id ||
    (o.kind === "request" && selected.includes(o.id));
  const canvasDesigns = useMemo(() => {
    const awaiting: string[] = [];
    let measured = 0;
    for (const item of baseObjects) {
      if (item.kind !== "ui-design") continue;
      if (designView(session, item).measured) measured++;
      else if (!item.data.hidden && awaiting.length < 8) awaiting.push(item.id);
    }
    return { awaiting, measured };
  }, [baseObjects, session, designViewVersion]);
  const requiredObjects = useMemo(
    () =>
      new Set([
        ...selected,
        ...liveScreens,
        ...canvasDesigns.awaiting,
        ...scene.pinnedIds,
        ...adePinned,
        ...(editing ? [editing] : []),
        ...(focusedBody ? [focusedBody] : []),
      ]),
    [
      selected,
      liveScreens,
      canvasDesigns,
      scene,
      editing,
      focusedBody,
      adePinned,
    ],
  );
  const viewportObjects = useMemo(
    () => scene.queryObjects(view, requiredObjects, moved),
    [scene, view, requiredObjects, moved],
  );
  const displayObjects = useMemo(
    () =>
      viewportObjects
        .filter((o) => o.kind !== "connector")
        .map((o) =>
          editing === o.id || focusedBody === o.id
            ? o
            : pruneDesignView(o, view),
        ),
    [viewportObjects, view, editing, focusedBody],
  );
  const compactStyles = useMemo(() => {
    const styles = new Map<
      string,
      NonNullable<ReturnType<typeof compactCanvasStyle>>
    >();
    for (const object of viewportObjects) {
      if (requiredObjects.has(object.id) || object.id === cropId) continue;
      const style = compactCanvasStyle(object, camera.zoom);
      if (style) styles.set(object.id, style);
    }
    return styles;
  }, [viewportObjects, requiredObjects, cropId, camera.zoom]);
  const peersByObject = useMemo(() => {
    const peers = new Map<string, SessionStatus["peers"]>();
    for (const peer of state.peers) {
      const ids = new Set(peer.selection);
      if (peer.editing) ids.add(peer.editing);
      for (const id of ids) {
        const current = peers.get(id);
        if (current) current.push(peer);
        else peers.set(id, [peer]);
      }
    }
    return peers;
  }, [state.peers]);

  // A jump from search or a wire can activate a card under another layer.
  // Only lift the local interaction. Peers and undo keep the document's z-order.
  const interactionZ = useMemo(
    () => visible.reduce((max, item) => Math.max(max, item.z + 11), 11),
    [visible],
  );
  const canvasContent = (
    <div
      className="canvas-workspace"
      ref={workspace}
      data-testid="canvas-workspace"
    >
      <div
        className="canvas-chrome-top"
        ref={setTopChrome}
        data-testid="canvas-chrome-top"
      />
      <div
        className={`canvas-surface ${tool === "hand" ? "hand-tool" : tool === "pen" ? "pen-tool" : ""} ${grid ? "show-grid" : ""}`}
        ref={surface}
        onPointerOverCapture={hover.over}
        onPointerLeave={hover.leave}
        onPointerDownCapture={(e) => {
          if (e.pointerType === "touch") hover.leave();
        }}
        onKeyDownCapture={(e) => {
          // A range keeps keyboard focus after the pointer is released.
          // Its arrows adjust the value, but the space bar still pans.
          if (
            e.code === "Space" &&
            !e.nativeEvent.isComposing &&
            !editing &&
            active &&
            (e.target as Element).closest("[data-ade-inline]") &&
            !(e.target as Element).closest(".garden-screen")
          ) {
            e.preventDefault();
            e.stopPropagation();
            holdPan(true);
          }
        }}
        data-wires={relatedOnly ? "related" : "ambient"}
        onDoubleClick={(e) => {
          if (
            e.defaultPrevented ||
            e.button !== 0 ||
            e.shiftKey ||
            e.metaKey ||
            e.altKey ||
            e.ctrlKey ||
            !(e.target as Element).matches(
              ".canvas-surface,.canvas-world,.canvas-empty,.design-empty-actions",
            )
          )
            return;
          openQuick(getPoint(e.clientX, e.clientY));
        }}
        onPaste={(e) => {
          if (
            e.defaultPrevented ||
            !active ||
            !editable ||
            editing ||
            cropId ||
            tool !== "select" ||
            quick ||
            !(e.target as Element).matches(".canvas-surface,.canvas-object")
          )
            return;
          const input = pasteInput(e);
          if (input) {
            e.preventDefault();
            openQuick(
              { x: viewportSize.width / 2, y: viewportSize.height / 2 },
              input,
            );
          }
        }}
        onDragOver={(event) => {
          if (
            session.personal &&
            editable &&
            event.dataTransfer.types.includes(SCREEN_DRAG)
          )
            setScreenDrop(getPoint(event.clientX, event.clientY));
          if (
            session.personal &&
            (event.dataTransfer.types.includes(FILE_DRAG) ||
              (editable &&
                [SCREEN_DRAG, "text/uri-list"].some((t) =>
                  event.dataTransfer.types.includes(t),
                )))
          ) {
            event.preventDefault();
            event.dataTransfer.dropEffect = event.dataTransfer.types.includes(
              SCREEN_DRAG,
            )
              ? "copy"
              : "link";
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setScreenDrop(null);
        }}
        onDrop={(event) => {
          setScreenDrop(null);
          if (
            session.personal &&
            editable &&
            !session.viewOnly &&
            !event.dataTransfer.types.includes(FILE_DRAG)
          ) {
            const p = world(getPoint(event.clientX, event.clientY));
            const screen = event.dataTransfer.getData(SCREEN_DRAG);
            if (screen) {
              event.preventDefault();
              try {
                const item = JSON.parse(screen);
                if (
                  item.project === projectId &&
                  typeof item.title === "string" &&
                  webScreenId({
                    kind: "browser",
                    data: { webScreenId: item.id },
                  })
                )
                  placeScreen(item, p);
              } catch {
                /* Ignore unrelated drag data. */
              }
              return;
            }
            const uri = event.dataTransfer
              .getData("text/uri-list")
              .split(/\r?\n/)
              .find((line) => line && !line.startsWith("#"));
            if (uri) {
              event.preventDefault();
              setScreenRequest({ url: uri, position: p });
              return;
            }
          }
          const payload = event.dataTransfer.getData(FILE_DRAG);
          if (!payload || !session.personal || !session.editable) return;
          event.preventDefault();
          const rect = surface.current!.getBoundingClientRect();
          const position = world({
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
          try {
            const input = JSON.parse(payload);
            if (input.project !== projectId) return;
            void fileCall<{ id: string; kind: string }>("bind", input)
              .then((file) => placeFile(file.id, file.kind, position))
              .catch(reportViewFailure);
          } catch (error) {
            reportViewFailure(error);
          }
        }}
        tabIndex={0}
        role="region"
        aria-label="편집 캔버스"
        aria-describedby="canvas-keyboard-help"
        data-testid="canvas-surface"
        data-scene-count={scene.roots.size}
        data-rendered-roots={displayObjects.length}
        data-ui-design-measured={canvasDesigns.measured}
        style={{
          backgroundSize: `${24 * camera.zoom}px ${24 * camera.zoom}px`,
          backgroundPosition: `${camera.x}px ${camera.y}px`,
        }}
        onPointerDown={(event) => {
          if (
            (event.target as HTMLElement).closest(
              "button,input,dialog,.canvas-toolbar,.zoom-controls,.canvas-help,.canvas-object,.canvas-empty,.team-canvas-tools,.presentation-stage",
            )
          )
            return;
          surface.current?.focus({ preventScroll: true });
          if (event.button === 1 || space.current || tool === "hand")
            startGesture(event, "pan");
          else if (tool === "pen") beginInk(event);
          else {
            setEditing(null);
            if (!event.shiftKey) setSelected([]);
            startGesture(event, "marquee");
          }
        }}
        onPointerMove={pointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={(e) => cancelGesture(e.pointerId)}
        onLostPointerCapture={(e) => {
          if (e.currentTarget === e.target) cancelGesture(e.pointerId);
        }}
      >
        {screenDrop && (
          <div
            className="ws-drop"
            aria-hidden="true"
            style={{
              left: screenDrop.x,
              top: screenDrop.y,
              width: 640 * camera.zoom,
              height: 420 * camera.zoom,
            }}
          />
        )}
        <TeamCanvasTools
          presentationSelection={presentationSelection}
          setPresentationSelection={setPresentationSelection}
          settingsRequest={presentationRequest}
          onAddArea={() => {
            add("section");
            setPresentationSelection(null);
          }}
          controlsHost={presentationHost}
          headerActive={commandActive ?? active}
          enabled={active}
          session={session}
          state={state}
          selected={selected}
          setSelected={setSelected}
          camera={camera}
          setCamera={setCamera}
          surface={surface}
          interactionRoot={workspace}
        />
        {topChrome
          ? createPortal(
              <>
                <div
                  className="canvas-toolbar"
                  role="toolbar"
                  aria-label="캔버스 도구"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    title="선택 (V)"
                    aria-label="선택"
                    className={tool === "select" ? "active" : ""}
                    onClick={() => setTool("select")}
                  >
                    <MousePointer2 size={18} />
                  </button>
                  <button
                    title="이동 (H / Space)"
                    aria-label="캔버스 이동"
                    className={tool === "hand" ? "active" : ""}
                    onClick={() => setTool("hand")}
                  >
                    <Hand size={18} />
                  </button>
                  {!compactTools || tool === "pen" ? (
                    <>
                      <span className="toolbar-divider" />
                      <button
                        title="펜 자유그리기 (P)"
                        aria-label="펜 자유그리기"
                        aria-pressed={tool === "pen"}
                        disabled={!editable}
                        className={tool === "pen" ? "active" : ""}
                        onClick={draw}
                      >
                        <PenTool size={18} />
                      </button>
                    </>
                  ) : null}
                  {tool === "pen" ? (
                    <div className="pen-options">
                      <input
                        aria-label="펜 색상"
                        type="color"
                        value={inkColor}
                        onChange={(event) => setInkColor(event.target.value)}
                      />
                      <input
                        aria-label="펜 두께"
                        type="number"
                        min={1}
                        max={32}
                        value={inkWidth}
                        onChange={(event) =>
                          setInkWidth(
                            Math.max(
                              1,
                              Math.min(32, Number(event.target.value) || 1),
                            ),
                          )
                        }
                      />
                    </div>
                  ) : null}
                  {!compactTools &&
                    kinds.slice(0, 3).map(({ kind, title, icon: Icon }) => (
                      <button
                        key={kind}
                        title={title}
                        aria-label={`${title} 추가`}
                        disabled={!editable}
                        onClick={() => add(kind)}
                      >
                        <Icon size={18} />
                      </button>
                    ))}
                  <EditorMenu
                    label="오브젝트 더 보기"
                    placement="beside"
                    onNavigate={moveMenuFocus}
                    compact
                    icon={<Plus size={19} />}
                    onTrigger={() => setObjectQuery("")}
                  >
                    {(close) => (
                      <>
                        <label className="object-menu-search">
                          <input
                            aria-label="추가할 오브젝트 검색"
                            placeholder="오브젝트 검색"
                            onKeyDown={(event) => {
                              if (
                                event.nativeEvent.isComposing ||
                                !["Enter", "ArrowDown"].includes(event.key)
                              )
                                return;
                              const menu =
                                event.currentTarget.closest(
                                  ".editor-menu-panel",
                                );
                              const rows = [
                                ...(menu?.querySelectorAll<HTMLElement>(
                                  "button:enabled,summary",
                                ) ?? []),
                              ].filter((el) => el.getClientRects().length);
                              const first = rows[0];
                              if (!first) return;
                              event.preventDefault();
                              if (
                                event.key === "Enter" &&
                                objectQuery.trim() &&
                                (rows.length === 1 ||
                                  normalizeName(first.textContent ?? "") ===
                                    normalizeName(objectQuery))
                              )
                                first.click();
                              else first.focus();
                            }}
                            value={objectQuery}
                            onChange={(event) => {
                              const menu =
                                event.currentTarget.closest(
                                  ".editor-menu-panel",
                                );
                              if (menu) menu.scrollTop = 0;
                              setObjectQuery(event.target.value);
                            }}
                            data-menu-autofocus
                          />
                        </label>
                        {session.personal && matchesObject("웹 화면 VFX") && (
                          <button
                            disabled={!editable}
                            onClick={() => {
                              close();
                              setScreenRequest({});
                            }}
                          >
                            <PanelsTopLeft size={17} />웹 화면
                          </button>
                        )}
                        <AdePalette
                          query={objectQuery}
                          disabled={!editable}
                          add={(tool) => {
                            close();
                            addAde(tool);
                          }}
                        />
                        {compactTools &&
                        matchesObject("펜 자유그리기 pen draw") ? (
                          <button
                            disabled={!editable}
                            onClick={() => {
                              close();
                              draw();
                            }}
                          >
                            <PenTool size={17} />펜 자유그리기
                          </button>
                        ) : null}
                        {(compactTools || objectQuery.trim()
                          ? kinds
                          : kinds.slice(3)
                        )
                          .filter(
                            (item) =>
                              item.kind !== "ade" &&
                              matchesObject(`${item.title} ${item.kind}`),
                          )
                          .map(({ kind, title, icon: Icon }) => (
                            <button
                              key={kind}
                              disabled={!editable}
                              onClick={() => {
                                close();
                                add(kind);
                              }}
                            >
                              <Icon size={17} />
                              {title}
                            </button>
                          ))}
                        {matchesObject("시안 만들기") ? (
                          <button
                            disabled={!editable}
                            onClick={() => {
                              close();
                              createDesign();
                            }}
                          >
                            <AppWindow size={17} />
                            시안 만들기
                          </button>
                        ) : null}
                        {matchesObject("DB 테이블 탐색") ? (
                          <button
                            disabled={!editable}
                            onClick={() => {
                              close();
                              add("database", undefined, "tables");
                            }}
                          >
                            <Database size={17} />
                            DB 테이블 탐색
                          </button>
                        ) : null}
                        {BOARD_TEMPLATES.filter((item) =>
                          matchesObject(`${item.title} 템플릿`),
                        ).map((template) => (
                          <button
                            key={template.id}
                            disabled={!editable}
                            onClick={() => {
                              close();
                              const objects = boardTemplate(
                                template.id,
                                world({ x: 160, y: 160 }).x,
                                world({ x: 160, y: 160 }).y,
                                Math.max(
                                  0,
                                  ...state.objects.map((item) => item.z),
                                ) + 1,
                              );
                              addDataObjects(session, objects);
                              setSelected([objects[0].id]);
                            }}
                          >
                            <Frame size={17} />
                            {template.title} 템플릿
                          </button>
                        ))}
                        {palettePlugins
                          .filter((item) => matchesObject(item.title))
                          .map((plugin) => (
                            <button
                              key={plugin.kind}
                              disabled={!editable}
                              onClick={() => {
                                close();
                                add(plugin.kind);
                              }}
                            >
                              <Puzzle size={17} />
                              {plugin.title}
                            </button>
                          ))}
                        {selected.length > 0 &&
                        matchesObject("선택을 컴포넌트로 만들기") ? (
                          <>
                            <hr />
                            <button
                              disabled={!editable}
                              onClick={() => {
                                close();
                                const id = makeComponent(session, selected);
                                if (id) setSelected([id]);
                              }}
                            >
                              <Component size={17} />
                              선택을 컴포넌트로 만들기
                            </button>
                          </>
                        ) : null}
                        {![
                          ...(compactTools ? ["펜 자유그리기 pen draw"] : []),
                          ...kinds.map((item) => `${item.title} ${item.kind}`),
                          ...adePalette.map((item) => item.keywords),
                          ...BOARD_TEMPLATES.map(
                            (item) => `${item.title} 템플릿`,
                          ),
                          ...palettePlugins.map((item) => item.title),
                          "시안 만들기",
                          "DB 테이블 탐색",
                          ...(selected.length
                            ? ["선택을 컴포넌트로 만들기"]
                            : []),
                        ].some(matchesObject) ? (
                          <p role="status">일치하는 오브젝트가 없습니다.</p>
                        ) : null}
                      </>
                    )}
                  </EditorMenu>
                  {!compactTools || (editable && (state.undo || state.redo)) ? (
                    <>
                      <span className="toolbar-divider" />
                      <button
                        title="내 변경 실행 취소 (⌘Z)"
                        aria-label="실행 취소"
                        disabled={!editable || !state.undo}
                        onClick={session.undo}
                      >
                        <Undo2 size={18} />
                      </button>
                      <button
                        title="내 변경 다시 실행 (⌘⇧Z)"
                        aria-label="다시 실행"
                        disabled={!editable || !state.redo}
                        onClick={session.redo}
                      >
                        <Redo2 size={18} />
                      </button>
                    </>
                  ) : null}
                  <DesignCommands
                    session={session}
                    target={
                      selected.length === 1 &&
                      selectedObject?.kind === "ui-screen"
                        ? selectedObject
                        : undefined
                    }
                    selectionCount={selected.length}
                    enabled={commandActive ?? active}
                    surface={surface}
                    workspace={workspace}
                    viewKey={`${camera.x}:${camera.y}:${camera.zoom}`}
                    searchHost={commandHost}
                    onAdd={active ? addAde : undefined}
                    onCreate={createDesign}
                    onCreateFoundation={createFoundation}
                    onFoundationTool={openFoundationTool}
                    onTool={openDesignTool}
                    onInspect={inspectDesign}
                    onDuplicate={duplicate}
                    onDelete={() => {
                      if (!session.editable) return;
                      session.remove(
                        expandSelection(
                          selected,
                          session.snapshot().objects,
                        ).map((object) => object.id),
                      );
                      setSelected([]);
                    }}
                  />
                </div>
              </>,
              topChrome,
            )
          : null}
        {trail.length > 0 ? (
          <button
            type="button"
            className="ade-back"
            title="이전 위치 · Alt ←"
            aria-label="이전 위치"
            aria-keyshortcuts="Alt+ArrowLeft"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={returnToPrevious}
          >
            <ArrowLeft size={17} />
          </button>
        ) : null}
        {scene.visibleCount > 0 && !viewportObjects.some(isVisible) ? (
          <button className="canvas-offscreen-hint" onClick={fit}>
            <Maximize size={16} />
            화면 밖 작업물 보기
          </button>
        ) : null}
        {selected.length === 1 &&
        selectedObject?.kind === "design-system" &&
        (commandActive ?? active) ? (
          <Suspense fallback={null}>
            <DesignSystemTools
              key={`${session.canvasId}.${selectedObject.id}`}
              session={session}
              object={selectedObject}
              state={state}
              surface={surface}
              viewKey={`${camera.x}:${camera.y}:${camera.zoom}`}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {quick && active && editable && tool === "select" ? (
          <QuickPicker
            place={quick}
            kinds={kinds}
            plugins={palettePlugins}
            apply={quickAdd}
            close={(focus) => {
              setQuick(undefined);
              if (focus) surface.current?.focus({ preventScroll: true });
            }}
          />
        ) : null}
        {!scene.roots.size &&
        !quick &&
        (state.localReady || session.personal) &&
        tool !== "pen" ? (
          <div className="canvas-empty">
            <div className="design-empty-actions">
              <button
                aria-label="오브젝트 만들기"
                title="오브젝트 만들기 · 빈 곳 더블클릭"
                className="primary"
                disabled={!editable}
                onClick={() =>
                  openQuick({
                    x: viewportSize.width / 2,
                    y: viewportSize.height / 2,
                  })
                }
              >
                <Plus size={18} />
              </button>
              <button
                className="secondary"
                title="첫 포스트잇 추가"
                aria-label="첫 포스트잇 추가"
                disabled={!editable}
                onClick={() => add("sticky")}
              >
                <StickyNote size={17} />
              </button>
              <button
                className="secondary"
                disabled={!editable}
                onClick={createDesign}
                title="시안 만들기"
                aria-label="시안 만들기"
              >
                <AppWindow size={17} />
              </button>
            </div>
            {!editable ? <small>보기 권한으로 참여 중입니다</small> : null}
          </div>
        ) : null}
        {inkLimit ? (
          <p className="ink-limit" role="status">
            한 획의 2048점 한도에 도달했습니다. 포인터를 놓고 새 획을 그리세요.
          </p>
        ) : null}
        <div
          ref={movingWorld}
          className="canvas-world"
          data-ade-overview={
            highlighted.size && camera.zoom < 0.68 ? "related" : undefined
          }
          style={{
            ...(highlighted.size
              ? { "--ade-trace-scale": String(1 / Math.max(0.12, camera.zoom)) }
              : {}),
            transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`,
          }}
        >
          {inkDraft.length ? (
            <svg className="freehand-draft" aria-label="그리는 중인 획">
              <polyline
                ref={inkPreview}
                points={inkDraft
                  .map((point) => `${point.x},${point.y}`)
                  .join(" ")}
                stroke={ink.current?.color ?? inkColor}
                strokeWidth={ink.current?.width ?? inkWidth}
              />
            </svg>
          ) : null}
          <svg className="connector-world">
            <defs>
              <marker
                id="arrow-head"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto-start-reverse"
              >
                <path d="M0,0 L8,4 L0,8" fill="context-stroke" />
              </marker>
            </defs>
            {connectorViews.map(({ object, geometry: { label, d } }) => {
              const route = channel(object);
              const ambient =
                !!object.data.adeGenerated &&
                !route &&
                !selected.includes(object.id);
              const related =
                (route || ambient) &&
                (selected.includes(object.id) ||
                  [object.data.fromId, object.data.toId].some(
                    (id) =>
                      typeof id === "string" &&
                      (selected.includes(id) ||
                        id === hover.id ||
                        id === focusedBody ||
                        id === editing),
                  ));
              return (
                <g
                  key={object.id}
                  className="connector"
                  data-connector-id={object.id}
                  data-channel={route?.mode}
                  data-channel-from={route?.source}
                  data-channel-to={route?.target}
                  data-channel-selected={
                    (route && selected.includes(object.id)) || undefined
                  }
                  aria-label={route || ambient ? object.title : undefined}
                  data-relation={
                    ambient ? String(object.data.relation) : undefined
                  }
                  data-related={related || undefined}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelected([object.id]);
                  }}
                >
                  <path
                    d={d}
                    stroke={
                      selected.includes(object.id)
                        ? "#2559d6"
                        : ambient
                          ? "#96a6bb"
                          : object.color
                    }
                    strokeWidth={
                      route
                        ? selected.includes(object.id)
                          ? 2.3
                          : 1.6
                        : ambient
                          ? 1.35
                          : 2
                    }
                    strokeDasharray={
                      route?.mode === "command"
                        ? "6 4"
                        : route?.mode === "event"
                          ? "1 5"
                          : undefined
                    }
                    strokeLinecap={route ? "round" : undefined}
                    fill="none"
                    markerStart={
                      object.data.arrow === "start" ||
                      object.data.arrow === "both"
                        ? "url(#arrow-head)"
                        : undefined
                    }
                    markerEnd={
                      ambient ||
                      object.data.arrow === "none" ||
                      object.data.arrow === "start"
                        ? undefined
                        : "url(#arrow-head)"
                    }
                  />
                  <path
                    d={d}
                    stroke="transparent"
                    strokeWidth="14"
                    fill="none"
                  />
                  {route ? (
                    <ChannelFlow session={session} route={route} path={d} />
                  ) : null}
                  {object.text && !ambient ? (
                    <text
                      className="connector-label"
                      aria-label="연결선 레이블"
                      x={label.x}
                      y={label.y}
                    >
                      {object.text
                        .slice(0, 500)
                        .split("\n")
                        .slice(0, 6)
                        .map((line, index) => (
                          <tspan
                            key={index}
                            x={label.x}
                            dy={index ? "1.2em" : 0}
                          >
                            {line}
                          </tspan>
                        ))}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {displayObjects.map((object) => (
            <div
              key={object.id}
              className={`canvas-object object-${object.kind} ${object.kind === "path" && (object.data.freehand as { namespace?: string })?.namespace === "workanything.freehand.v1" ? "freehand-object" : ""} ${isDesignObject(object) || object.kind === "script" ? "design-object" : ""} ${selected.includes(object.id) ? "selected" : ""} ${editing === object.id ? "editing" : ""}`}
              data-object-id={object.id}
              data-ade={ade(object)?.tool}
              data-detail={compactStyles.has(object.id) ? "compact" : undefined}
              data-compact-text={
                compactStyles.has(object.id) &&
                object.kind === "text" &&
                Boolean(object.text)
                  ? true
                  : undefined
              }
              data-web-screen={webScreenId(object) ?? undefined}
              data-cropping={active && cropId === object.id}
              data-ade-related={highlighted.has(object.id) || undefined}
              data-testid={`object-${object.kind}`}
              role="group"
              aria-label={object.title}
              aria-description={
                !bodyInteractive(object) &&
                object.data.htmlExperience !== "intelligence" &&
                !object.data.locked &&
                !["section", "group"].includes(object.kind)
                  ? "두 번 클릭하거나 Enter 키로 내용 조작"
                  : undefined
              }
              tabIndex={selected.includes(object.id) ? 0 : -1}
              onKeyDownCapture={(event) => {
                // Embedded editors may stop all bubbling keys. Escape still
                // exits this canvas interaction unless a dialog owns it.
                if (
                  event.key === "Escape" &&
                  !(event.target as Element).closest(editorOwnsEscape) &&
                  editing === object.id &&
                  !event.nativeEvent.isComposing &&
                  !(event.target as Element).closest(
                    "dialog,[popover]:popover-open",
                  )
                ) {
                  // Let embedded surfaces release their own input first.
                  editorEscapes.current.add(event.nativeEvent);
                  queueMicrotask(() => {
                    setEditing(null);
                    setFocusedBody(null);
                    surface.current?.focus({ preventScroll: true });
                  });
                }
              }}
              onPointerDownCapture={(event) => {
                if (
                  (event.target as Element).closest(
                    "[popover]:popover-open,:fullscreen",
                  )
                )
                  return;
                if (
                  tool === "select" &&
                  event.button === 0 &&
                  !space.current &&
                  (event.metaKey || event.ctrlKey) &&
                  editable &&
                  !object.data.locked &&
                  !cropId
                ) {
                  const ids = selected.includes(object.id)
                    ? selected
                    : [object.id];
                  setSelected(ids);
                  startGesture(
                    event,
                    "move",
                    expandSelection(ids, state.objects).filter(
                      (o) => !o.data.locked,
                    ),
                  );
                  surface.current?.setPointerCapture(event.pointerId);
                  return;
                }
                if (
                  directSignal(object) &&
                  event.button === 0 &&
                  !space.current &&
                  (!event.shiftKey || ade(object)?.tool === "model") &&
                  (event.target as Element).closest("[data-ade-inline]")
                ) {
                  if (editing && editing !== object.id) setEditing(null);
                  if (!selected.includes(object.id)) {
                    if (ade(object)?.tool === "game") setSelected([object.id]);
                    else if (selected.length) setSelected([]);
                  }
                  return;
                }
                if (
                  tool === "select" &&
                  !space.current &&
                  !event.shiftKey &&
                  event.button === 0 &&
                  (event.target as Element).closest(
                    ".intelligence-control,.html-session-start,.html-session-controls",
                  )
                ) {
                  if (
                    (event.target as Element).closest(
                      ".html-session-start,.html-session-controls",
                    )
                  )
                    setSelected([object.id]);
                  return;
                }
                // Inactive HTML has its own input cover. Capture before its
                // event isolation so pressing the preview also moves the object.
                if (
                  (event.target as HTMLElement).closest(".object-body") &&
                  (!bodyInteractive(object) ||
                    tool === "hand" ||
                    space.current ||
                    event.button === 1)
                ) {
                  objectDown(event, object);
                  return;
                }
                if (
                  event.button === 0 &&
                  !event.shiftKey &&
                  !space.current &&
                  tool === "select" &&
                  !selected.includes(object.id)
                )
                  setSelected([object.id]);
              }}
              onFocusCapture={(event) => {
                if (
                  (event.target as Element).matches(
                    "input,textarea,select,[contenteditable=true]",
                  ) ||
                  (["ide-project", "ide-view"].includes(object.kind) &&
                    (event.target as Element).matches(
                      "button,summary,a,[tabindex]",
                    ))
                ) {
                  setFocusedBody(object.id);
                  if (
                    object.kind === "markdown" &&
                    !selected.includes(object.id)
                  )
                    setSelected([object.id]);
                }
              }}
              onBlurCapture={(event) => {
                if (
                  !event.currentTarget.contains(
                    event.relatedTarget as Node | null,
                  )
                )
                  setFocusedBody((previous) =>
                    previous === object.id ? null : previous,
                  );
              }}
              style={{
                left: object.x,
                top: object.y,
                width: object.width,
                height: object.height,
                ...(editing === object.id ? editFrame : undefined),
                zIndex:
                  cropId === object.id
                    ? 99999
                    : editing === object.id &&
                        (ade(object) || object.data.localFileId)
                      ? interactionZ
                      : object.z + 10,
                backgroundColor:
                  isDesignObject(object) ||
                  (object.color === "#ffffff" &&
                    [
                      "parameter",
                      "formula",
                      "metric",
                      "game",
                      "solstice",
                      "agent",
                      "simulation",
                    ].includes(ade(object)?.tool ?? ""))
                    ? "transparent"
                    : object.color,
                opacity:
                  highlighted.size && camera.zoom < 0.68
                    ? "calc(" +
                      (typeof object.data.opacity === "number"
                        ? object.data.opacity
                        : 1) +
                      " * var(--ade-relevance,1))"
                    : typeof object.data.opacity === "number"
                      ? object.data.opacity
                      : 1,
                borderRadius:
                  object.kind === "shape" && object.data.shape === "ellipse"
                    ? "50%"
                    : undefined,
                transform: object.data.rotation
                  ? `rotate(${Number(object.data.rotation)}deg)`
                  : undefined,
                ...compactStyles.get(object.id),
              }}
              onPointerDown={(e) => objectDown(e, object)}
              onDoubleClickCapture={(event) => {
                if (
                  object.data.locked ||
                  tool !== "select" ||
                  space.current ||
                  event.shiftKey
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (
                  event.button === 0 &&
                  !event.shiftKey &&
                  tool === "select" &&
                  !space.current
                )
                  enterObject(object);
              }}
            >
              {active &&
              editable &&
              !object.data.locked &&
              !cropId &&
              tool === "select" &&
              camera.zoom >= 0.42 &&
              !webScreenId(object) &&
              needsGrip(object) &&
              (hover.id === object.id || selected.includes(object.id)) ? (
                <button
                  className="ade-grip"
                  aria-label={object.title + " 이동"}
                  title="이동"
                  type="button"
                  style={{
                    transform:
                      "translateX(-50%) scale(" + 1 / camera.zoom + ")",
                  }}
                  tabIndex={selected.includes(object.id) ? 0 : -1}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    if (!e.detail) setSelected([object.id]);
                  }}
                >
                  <GripHorizontal size={16} />
                </button>
              ) : null}
              {(peersByObject.has(object.id) ||
                Boolean(object.data.locked)) && (
                <div className="object-status">
                  {peersByObject.get(object.id)?.map((peer) => (
                    <span
                      className="peer-selection-label"
                      key={peer.clientId}
                      aria-label={`${peer.name} · ${peer.editing === object.id ? "본문 편집 중" : "선택 중"}`}
                    >
                      {peer.name} ·{" "}
                      {peer.editing === object.id ? "편집" : "선택"}
                    </span>
                  ))}
                  {object.data.locked ? (
                    <span className="object-lock">잠금</span>
                  ) : null}
                </div>
              )}
              {webScreenId(object) && (
                <button
                  type="button"
                  className="ws-grip"
                  aria-label={object.title + " 이동"}
                  title="이동"
                  onPointerDown={(e) => objectDown(e, object)}
                >
                  <GripHorizontal size={19} />
                </button>
              )}
              {!compactStyles.has(object.id) && (
                <ObjectBody
                  object={object}
                  active={active}
                  editing={editing === object.id}
                  end={() => {
                    setEditing(null);
                    surface.current?.focus({ preventScroll: true });
                  }}
                  inert={
                    // HTML and UI previews own their input cover. The embedded
                    // frame is inert separately, leaving its placement surface
                    // available to the existing canvas pointer controller.
                    object.kind !== "html" &&
                    (object.kind !== "ui-screen" ||
                      !!object.data.locked ||
                      !!object.data.localFileId) &&
                    !bodyInteractive(object) &&
                    !directSignal(object)
                  }
                >
                  {object.kind === "ui-design" ||
                  isVisible(object) ||
                  bodyPinned(object) ? (
                    <DataObjectBoundary object={object}>
                      {typeof object.data.localFileId === "string" ? (
                        <LinkedFile
                          session={session}
                          objectId={object.id}
                          interactionActive={editing === object.id && active}
                          onExit={() => {
                            setEditing(null);
                            surface.current?.focus();
                          }}
                          project={projectId}
                          id={object.data.localFileId}
                          enabled={Boolean(
                            session.personal && hasProjectFiles(),
                          )}
                          readOnly={!editable || Boolean(object.data.locked)}
                        />
                      ) : webScreenId(object) ? (
                        <Suspense fallback={null}>
                          <WebScreenSurface
                            session={session}
                            project={projectId}
                            id={webScreenId(object)!}
                            object={object}
                            editable={
                              editable &&
                              !object.data.locked &&
                              !session.viewOnly &&
                              session.personal
                            }
                            live={
                              active &&
                              session.personal &&
                              editable &&
                              !session.viewOnly &&
                              !object.data.locked &&
                              liveScreens.has(object.id)
                            }
                            setLive={(enabled) =>
                              toggleScreen(object.id, enabled)
                            }
                          />
                        </Suspense>
                      ) : (
                        <ObjectContent
                          object={object}
                          session={session}
                          editing={editing === object.id}
                          readOnly={!editable || Boolean(object.data.locked)}
                          viewOnly={session.viewOnly}
                          plugin={plugins.find((p) => p.kind === object.kind)}
                          selectedIds={selected}
                          zoom={camera.zoom}
                          visible={isVisible(object)}
                          projectId={projectId}
                          interactionActive={active && (commandActive ?? true)}
                          onEndEdit={() => {
                            if (editing !== object.id) return;
                            setEditing(null);
                            surface.current?.focus({ preventScroll: true });
                          }}
                          onDirectEdit={() => enterObject(object)}
                          onSelectObject={selectFromContent}
                        />
                      )}
                    </DataObjectBoundary>
                  ) : (
                    <div
                      className="offscreen-object"
                      aria-label="화면 밖 오브젝트"
                    >
                      화면 밖 · 본문 일시 중단
                    </div>
                  )}
                </ObjectBody>
              )}
              {Array.isArray(object.data.adeSourceVersions) ? (
                <div className="ade-origin">
                  <Freshness item={object} objects={state.objects} />
                </div>
              ) : null}
              {active && cropId === object.id && cropObject ? (
                <Suspense fallback={null}>
                  <ImageCropEditor
                    key={object.id}
                    object={cropObject}
                    session={session}
                    zoom={camera.zoom}
                    toolBounds={contextPosition}
                    viewportSize={viewportSize}
                    toolbarHost={surface.current}
                    onClose={() => {
                      setCropId(null);
                      surface.current?.focus({ preventScroll: true });
                    }}
                  />
                </Suspense>
              ) : null}
              {selected.includes(object.id) &&
              cropId !== object.id &&
              editable &&
              object.kind !== "ui-design" &&
              !(editing === object.id && editFrame) &&
              !object.data.locked ? (
                <button
                  className="resize-handle"
                  title={
                    object.kind === "image"
                      ? "크기 변경 · 이미지 비율 유지"
                      : "크기 변경 · Shift 비율 유지"
                  }
                  aria-label={`${object.title} 크기 변경`}
                  onPointerDown={(e) => startGesture(e, "resize", [object])}
                />
              ) : null}
              {selected.includes(object.id) &&
              cropId !== object.id &&
              ((!ade(object) && !pluginChannels) ||
                gesture.current?.type === "resize") ? (
                <div className="object-dimensions">
                  {Math.round(object.width)} × {Math.round(object.height)}
                </div>
              ) : null}
            </div>
          ))}
          {marquee ? (
            <div
              className="selection-marquee"
              style={{
                left: marquee.x,
                top: marquee.y,
                width: marquee.width,
                height: marquee.height,
              }}
            />
          ) : null}
          {state.peers
            .filter((peer) => peer.cursor)
            .map((peer) => (
              <div
                className="peer-cursor"
                key={peer.clientId}
                style={{
                  left: peer.cursor!.x,
                  top: peer.cursor!.y,
                  color: peer.color ?? "#a13bc3",
                  zIndex: 100000,
                }}
              >
                <MousePointer2 size={19} fill="currentColor" />
                <span>{peer.name}</span>
              </div>
            ))}
        </div>
        {onOpenComments
          ? displayObjects
              .filter(
                (object) =>
                  commentsByObject.has(object.id) &&
                  overlaps(visualBounds(object), view),
              )
              .map((object) => {
                const thread = commentsByObject.get(object.id)!;
                return (
                  <button
                    key={`comment-${object.id}`}
                    className="canvas-comment-pin"
                    aria-label={`${object.title} 댓글 ${thread.count || "기록"}`}
                    title={`${object.title} 댓글`}
                    data-resolved={thread.open === 0}
                    style={{
                      left: Math.max(
                        8,
                        Math.min(
                          viewportSize.width - 38,
                          (object.x + object.width) * camera.zoom +
                            camera.x -
                            12,
                        ),
                      ),
                      top: Math.max(
                        8,
                        Math.min(
                          viewportSize.height - 38,
                          object.y * camera.zoom + camera.y - 12,
                        ),
                      ),
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenComments(object.id);
                    }}
                  >
                    <MessageSquare size={16} />
                    {thread.count > 0 ? (
                      <span aria-hidden="true">
                        {thread.count > 99 ? "99+" : thread.count}
                      </span>
                    ) : null}
                  </button>
                );
              })
          : null}
        {surface.current &&
        editable &&
        !cropId &&
        !gesture.current &&
        tool === "select"
          ? [
              selected.length === 1 &&
              selectedObject &&
              (hasChannelTools || canWire(selectedObject))
                ? selectedObject
                : undefined,
              hoveredObject,
            ].map((subject) =>
              subject ? (
                <ChannelTools
                  key={subject.id}
                  hoverOnly={subject === hoveredObject}
                  activate={() => setSelected([subject.id])}
                  item={subject}
                  session={session}
                  objects={state.objects}
                  editing={!!editing}
                  surface={surface.current!}
                  width={viewportSize.width}
                  height={viewportSize.height}
                  origin={camera}
                  moveOrigin={moveOrigin}
                  zoom={camera.zoom}
                  bounds={
                    wireCenter
                      ? {
                          left: wireCenter.x - 12,
                          right: wireCenter.x + 12,
                          top: wireCenter.y - 12,
                          bottom: wireCenter.y + 12,
                        }
                      : contextPosition
                  }
                  edit={() => enterObject(subject)}
                  select={(id) => {
                    setSelected(id ? [id] : []);
                    setEditing(null);
                    surface.current?.focus({ preventScroll: true });
                    const destination = session
                      .snapshot()
                      .objects.find((o) => o.id === id);
                    if (!destination || destination.kind === "connector")
                      return;
                    const { width, height } = viewportSize;
                    const zoom = Math.min(
                      camera.zoom,
                      Math.max(
                        0.15,
                        Math.min(
                          (width - 128) / destination.width,
                          (height - 152) / destination.height,
                        ),
                      ),
                    );
                    const x = Math.max(
                      82 - destination.x * zoom,
                      Math.min(
                        camera.x,
                        width - 36 - (destination.x + destination.width) * zoom,
                      ),
                    );
                    const y = Math.max(
                      72 - destination.y * zoom,
                      Math.min(
                        camera.y,
                        height -
                          64 -
                          (destination.y + destination.height) * zoom,
                      ),
                    );
                    revealAddition(destination.id, { x, y, zoom });
                  }}
                  agent={() => addAde("agent", [subject])}
                  duplicate={duplicate}
                  comment={
                    onOpenComments
                      ? () => onOpenComments(subject.id)
                      : undefined
                  }
                />
              ) : null,
            )
          : null}
        {bottomChrome
          ? createPortal(
              <>
                {surface.current &&
                contextTargets.length > 0 &&
                !hasChannelTools &&
                !cropId &&
                editable &&
                !editing &&
                !focusedBody &&
                !gesture.current &&
                !(
                  selected.length === 1 && selectedObject?.kind === "ui-screen"
                ) &&
                !(
                  selected.length === 1 &&
                  selected[0] === focusedBody &&
                  ["ide-project", "ide-view"].includes(
                    selectedObject?.kind ?? "",
                  )
                )
                  ? createPortal(
                      <SelectionToolbar
                        bounds={contextPosition}
                        width={viewportSize.width}
                        height={viewportSize.height}
                      >
                        {selected.length > 1 ? (
                          <span>{selected.length}개 선택</span>
                        ) : null}
                        {selectedObject &&
                        selected.length === 1 &&
                        sheetObject(selectedObject) &&
                        !selectedObject.data.locked ? (
                          <button
                            type="button"
                            aria-label="전체 화면"
                            title="전체 화면"
                            onClick={() => {
                              const sheet =
                                surface.current?.querySelector<HTMLElement>(
                                  '[data-object-id="' +
                                    CSS.escape(selectedObject.id) +
                                    '"] > .ade-sheet',
                                );
                              if (!sheet) return;
                              setEditing(selectedObject.id);
                              void enterFocus(sheet, true).catch(() =>
                                setEditing(null),
                              );
                            }}
                          >
                            <Maximize size={16} />
                          </button>
                        ) : null}
                        {colorAvailable ? (
                          <EditorMenu
                            label="색상"
                            compact
                            width={204}
                            icon={
                              <span
                                className={`selection-color-preview${mixedColor ? " is-mixed" : ""}`}
                                style={{
                                  backgroundColor: mixedColor
                                    ? undefined
                                    : selectedObject?.color,
                                }}
                              />
                            }
                          >
                            {(close) => (
                              <ColorPalette
                                key={selected.join("|")}
                                value={
                                  mixedColor ? undefined : selectedObject?.color
                                }
                                onSelect={(color, custom) => {
                                  recolorSelection(session, selected, color);
                                  if (!custom) {
                                    close();
                                    surface.current?.focus({
                                      preventScroll: true,
                                    });
                                  }
                                }}
                              />
                            )}
                          </EditorMenu>
                        ) : null}
                        {selected.length === 1 &&
                        selectedObject?.kind === "image" &&
                        !selectedObject.data.localFileId ? (
                          <button
                            aria-label="이미지에서 자르기"
                            title="가상 자르기"
                            disabled={!editable || !!selectedObject.data.locked}
                            onClick={() => requestImageCrop(selectedObject.id)}
                          >
                            <Crop size={16} />
                          </button>
                        ) : null}
                        <button
                          title="선택 복제 (⌘D)"
                          aria-label="복제"
                          onClick={duplicate}
                        >
                          <Copy size={16} />
                        </button>
                        {selected.length === 1 && onOpenComments ? (
                          <button
                            aria-label="댓글 달기"
                            title="댓글 달기"
                            onClick={() => onOpenComments(selected[0])}
                          >
                            <MessageSquarePlus size={16} />
                          </button>
                        ) : null}
                        {editable &&
                        contextTargets.length > 0 &&
                        contextTargets.length <= 100 &&
                        contextTargets.every((o) => o.kind !== "connector") ? (
                          <button
                            aria-label="선택으로 에이전트 만들기"
                            title="선택으로 에이전트 만들기"
                            onClick={() => addAde("agent", contextTargets)}
                          >
                            <Bot size={16} />
                          </button>
                        ) : null}
                        {selected.length >= 2 ? (
                          <button
                            aria-label="묶기"
                            title="섹션으로 묶기 (⌘G)"
                            onClick={group}
                          >
                            <Group size={15} />
                          </button>
                        ) : null}
                        {selected.length === 2 ? (
                          <button
                            aria-label="연결"
                            title="연결"
                            onClick={connect}
                          >
                            <Link2 size={15} />
                          </button>
                        ) : null}
                        <button
                          aria-label="상세 속성 열기"
                          title="상세 속성"
                          onClick={onOpenInspector}
                        >
                          <Settings2 size={16} />
                        </button>
                        <button
                          aria-label="선택 삭제"
                          disabled={contextTargets.some(
                            (object) => object.data.locked,
                          )}
                          onClick={() => {
                            session.remove(
                              expandSelection(selected, state.objects).map(
                                (o) => o.id,
                              ),
                            );
                            setSelected([]);
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                        {selectedConnector ? (
                          <div
                            className="connector-controls"
                            aria-label="연결선 끝점과 방향"
                          >
                            <select
                              aria-label="연결 의미"
                              value={String(
                                selectedConnector.data.relation ?? "reference",
                              )}
                              disabled={
                                !editable || !!selectedConnector.data.locked
                              }
                              onChange={(event) =>
                                writeConnector("relation", event.target.value)
                              }
                            >
                              {Object.entries(relations).map(
                                ([value, title]) => (
                                  <option key={value} value={value}>
                                    {title}
                                  </option>
                                ),
                              )}
                            </select>
                            {(["fromId", "toId"] as const).map((field) => {
                              const value = String(
                                  selectedConnector.data[field] ?? "",
                                ),
                                targets = state.objects.filter(
                                  (item) =>
                                    item.id !== selectedConnector.id &&
                                    ![
                                      "connector",
                                      "variable",
                                      "theme",
                                      "font",
                                      "library",
                                      "canvas-info",
                                    ].includes(item.kind) &&
                                    !item.data.hidden &&
                                    !item.data.libraryMember,
                                );
                              return (
                                <label key={field}>
                                  {field === "fromId" ? "시작 대상" : "끝 대상"}
                                  <select
                                    aria-label={`연결선 ${field === "fromId" ? "시작" : "끝"} 대상`}
                                    value={value}
                                    onChange={(event) =>
                                      writeConnector(field, event.target.value)
                                    }
                                  >
                                    <option value="">자유 끝점</option>
                                    {value &&
                                    !targets.some(
                                      (item) => item.id === value,
                                    ) ? (
                                      <option value={value} disabled>
                                        누락된 대상 · {value}
                                      </option>
                                    ) : null}
                                    {targets.map((item) => (
                                      <option key={item.id} value={item.id}>
                                        {item.title}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              );
                            })}
                            <label>
                              화살표
                              <select
                                aria-label="연결선 화살표 방향"
                                value={String(
                                  selectedConnector.data.arrow ?? "end",
                                )}
                                onChange={(event) =>
                                  writeConnector("arrow", event.target.value)
                                }
                              >
                                <option value="end">끝 방향</option>
                                <option value="start">시작 방향</option>
                                <option value="both">양쪽</option>
                                <option value="none">화살표 없음</option>
                              </select>
                            </label>
                          </div>
                        ) : null}
                      </SelectionToolbar>,
                      surface.current,
                    )
                  : null}
                {settingsOpen && (
                  <KeyboardShortcuts onClose={() => setSettingsOpen(false)} />
                )}
                <p
                  className="canvas-a11y-status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {selected.length
                    ? `${selected.length}개 선택: ${state.objects
                        .filter((o) => selected.includes(o.id))
                        .slice(0, 5)
                        .map((o) => o.title)
                        .join(", ")}${selected.length > 5 ? " 외" : ""}`
                    : "선택한 오브젝트 없음"}
                </p>
                <div className="sr-only" id="canvas-keyboard-help">
                  Shift 클릭으로 다중 선택 · Alt 드래그로 스냅 해제
                </div>
                {fontErrors.length ? (
                  <div className="canvas-font-error" role="alert">
                    폰트 연결: {fontErrors.join(" · ")}
                  </div>
                ) : null}
                <div
                  className="zoom-controls"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    aria-label="단축키"
                    title="단축키 (?)"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Keyboard size={16} />
                  </button>
                  <span className="toolbar-divider" />
                  <button
                    aria-label="축소"
                    onClick={() =>
                      setCamera((c) => ({
                        ...c,
                        zoom: Math.max(0.15, c.zoom / 1.2),
                      }))
                    }
                  >
                    <Minus size={16} />
                  </button>
                  <button
                    className="zoom-value"
                    onClick={() => setCamera((c) => ({ ...c, zoom: 1 }))}
                  >
                    {Math.round(camera.zoom * 100)}%
                  </button>
                  <button
                    aria-label="확대"
                    onClick={() =>
                      setCamera((c) => ({
                        ...c,
                        zoom: Math.min(3, c.zoom * 1.2),
                      }))
                    }
                  >
                    <Plus size={16} />
                  </button>
                  <button
                    aria-label="모두 보기"
                    title="모두 보기 (F)"
                    onClick={fit}
                  >
                    <Maximize size={16} />
                  </button>
                </div>
              </>,
              bottomChrome,
            )
          : null}
      </div>
      <div
        className="canvas-chrome-bottom"
        ref={setBottomChrome}
        data-testid="canvas-chrome-bottom"
      />
    </div>
  );
  const navigatorPanel = active && (
    <CanvasNavigator
      key={projectId}
      project={projectId}
      personal={session.personal}
      objects={state.objects}
      selected={selected}

      screenRequest={screenRequest}
      onOpenScreenList={() => setScreenRequest({})}
      screenLibrary={
        session.personal && (
          <WebScreenLibrary
            project={projectId}
            auth={session.auth}
            editable={editable && !session.viewOnly}
            onPlace={placeScreen}
            request={screenRequest}
          />
        )
      }
      onPlace={placeFromNavigator}
      onReveal={navigateFromTree}
    />
  );
  return (
    <div className="canvas-navigation-layout">
      {navigatorHost
        ? createPortal(navigatorPanel, navigatorHost)
        : navigatorPanel}
      {canvasContent}
    </div>
  );
}
