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
  GripHorizontal,
  PanelsTopLeft,
} from "lucide-react";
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
import { useDevicePreferences } from "./preferences";
import { inkObject, MAX_INK_POINTS, type InkPoint } from "./figjamDrawing";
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
  const [camera, setCamera] = useState<Camera>({ x: 70, y: 100, zoom: 1 });
  const foundationActive = useRef(commandActive ?? active);
  foundationActive.current = commandActive ?? active;
  useEffect(
    () => () => {
      foundationActive.current = false;
    },
    [],
  );
  const cameraLatest = useRef(camera);
  cameraLatest.current = camera;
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
  useEffect(() => {
    if (!session.personal) return;
    let active = true;
    void getPersonalView(session.canvasId, session.auth.projectSession ?? null)
      .then((view) => {
        if (active && view) setCamera(view);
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
  useEffect(() => {
    if (!session.personal || !cameraReady) return;
    const timer = setTimeout(() => {
      void setPersonalView(
        session.canvasId,
        camera,
        session.auth.projectSession ?? null,
      ).catch(reportViewFailure);
    }, 120);
    return () => clearTimeout(timer);
  }, [camera, cameraReady, session, reportViewFailure]);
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
      setViewportSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [tool, setTool] = useState("select");
  const [editing, setEditing] = useState<string | null>(null);
  const [focusedBody, setFocusedBody] = useState<string | null>(null);
  const enterObject = useCallback(
    (object: CanvasObject) => {
      if (object.data.locked || ["section", "group"].includes(object.kind))
        return;
      setSelected([object.id]);
      setTool("select");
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
    const frame = requestAnimationFrame(() => {
      const body = surface.current?.querySelector<HTMLElement>(
        `[data-object-id="${CSS.escape(editing)}"] > .object-body`,
      );
      if (!body || body.contains(document.activeElement)) return;
      const input = body.querySelector<HTMLElement>(
        '.cm-content,[contenteditable="true"],textarea,input:not([type="checkbox"]),select',
      );
      (input ?? body.querySelector("iframe") ?? body).focus({
        preventScroll: true,
      });
    });
    return () => cancelAnimationFrame(frame);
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
  const [objectQuery, setObjectQuery] = useState("");
  const matchesObject = (name: string) =>
    name.toLocaleLowerCase().includes(objectQuery.trim().toLocaleLowerCase());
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
  const revealFromNavigator = useCallback(
    (id: string) => {
      setSelected([id]);
      revealObject(id);
    },
    [setSelected],
  );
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
      const id = (event as CustomEvent<{ id: string }>).detail?.id;
      if (!id || !session.objects.has(id)) return;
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
      const target =
          visit(resolveCanvasObjects(state.objects)) ??
          state.objects.find((object) => object.id === id),
        rect = surface.current?.getBoundingClientRect();
      if (!target || !rect) return;
      const foundation =
        (target.data.designFoundation as { role?: string } | undefined)
          ?.role === "board";
      const zoom = Math.min(
        1,
        Math.max(
          0.15,
          Math.min(
            (rect.width - 100) / target.width,
            foundation ? 1 : (rect.height - 140) / target.height,
          ),
        ),
      );
      setCamera({
        x: rect.width / 2 - (target.x + target.width / 2) * zoom,
        y: foundation
          ? 40 - target.y * zoom
          : rect.height / 2 - (target.y + target.height / 2) * zoom,
        zoom,
      });
      setSelected([id]);
      setEditing(null);
      surface.current?.focus({ preventScroll: true });
    };
    window.addEventListener("workanything:reveal-object", reveal);
    return () =>
      window.removeEventListener("workanything:reveal-object", reveal);
  }, [active, session, state.objects, setSelected]);
  const getPoint = (clientX: number, clientY: number): Point => {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  };
  const world = (point: Point): Point => ({
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  });

  const add = useCallback(
    (kind: string, position?: Point, databaseView?: "tables") => {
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
        ["database", "terminal", "markdown", "design-system"].includes(kind) &&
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
    [session, state.objects, camera, palettePlugins, setSelected],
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

  useEffect(() => {
    if (!active) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        editing &&
        !event.isComposing &&
        surface.current?.contains(event.target as Node) &&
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
          'input,textarea,select,[contenteditable="true"],dialog,button:not(.intelligence-control),a,[role="listbox"]',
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
        space.current = true;
        event.preventDefault();
      }
      if (event.key === "Escape") {
        if (gesture.current) {
          const pointerId = gesture.current.pointerId;
          if (surface.current?.hasPointerCapture(pointerId))
            surface.current.releasePointerCapture(pointerId);
          gesture.current = null;
          clearDrafts();
          setMarquee(null);
        }
        ink.current = null;
        setInkDraft([]);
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
        setSelected(resolveCanvasObjects(state.objects).map((o) => o.id));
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
        if (key === "p" && editable) {
          setTool("pen");
          setSelected([]);
          setEditing(null);
        }
        if (key === "n") add("sticky");
        if (key === "t") add("text");
        if (key === "r") add("shape");
        if (key === "f") fit();
        if (key === "enter" && selectedObject) {
          event.preventDefault();
          enterObject(selectedObject);
        }
      }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.code === "Space") space.current = false;
      if (
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        session.undoManager.stopCapturing();
    };
    const blur = () => {
      space.current = false;
      ink.current = null;
      setInkDraft([]);
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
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
    duplicate,
    group,
    setSelected,
    preferences.nudge,
    preferences.largeNudge,
    editing,
    enterObject,
    clearDrafts,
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
          ".canvas-toolbar,.zoom-controls,.team-canvas-tools,.presentation-stage,dialog",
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
          ...state.objects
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
  const baseScene = useMemo(
    () => createCanvasScene(baseObjects),
    [baseObjects],
  );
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
              state.objects.map((object) =>
                designCanvasObject(
                  session,
                  drafts[object.id]
                    ? { ...object, ...drafts[object.id] }
                    : object,
                ),
              ),
            ),
          ),
    [baseScene, moved, state.objects, drafts, session, designViewVersion],
  );
  const selectedConnector =
    selected.length === 1 && selectedObject?.kind === "connector"
      ? selectedObject
      : undefined;
  const writeConnector = (
    field: "fromId" | "toId" | "arrow",
    value: string,
  ) => {
    if (!selectedConnector || !session.editable) return;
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
  const connectorViews = useMemo(
    () => scene.queryConnectors(view, selectedIds, moved),
    [scene, view, selectedIds, moved],
  );
  const isVisible = (o: CanvasObject) => overlaps(visualBounds(o), view);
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
        ...(editing ? [editing] : []),
        ...(focusedBody ? [focusedBody] : []),
      ]),
    [selected, liveScreens, canvasDesigns, scene, editing, focusedBody],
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
        onPointerCancel={() => {
          ink.current = null;
          setInkDraft([]);
          gesture.current = null;
          clearDrafts();
          setMarquee(null);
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
                  <span className="toolbar-divider" />
                  <button
                    title="펜 자유그리기 (P)"
                    aria-label="펜 자유그리기"
                    aria-pressed={tool === "pen"}
                    disabled={!editable}
                    className={tool === "pen" ? "active" : ""}
                    onClick={() => {
                      setTool("pen");
                      setSelected([]);
                      setEditing(null);
                      surface.current?.focus({ preventScroll: true });
                    }}
                  >
                    <PenTool size={18} />
                  </button>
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
                  {kinds.slice(0, 3).map(({ kind, title, icon: Icon }) => (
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
                    compact
                    icon={<Plus size={19} />}
                    onOpen={() => setObjectQuery("")}
                  >
                    {(close) => (
                      <>
                        <label className="object-menu-search">
                          오브젝트 추가
                          <input
                            aria-label="추가할 오브젝트 검색"
                            placeholder="문서, 이미지, 코드…"
                            value={objectQuery}
                            onChange={(event) =>
                              setObjectQuery(event.target.value)
                            }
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
                        {(objectQuery.trim() ? kinds : kinds.slice(3))
                          .filter((item) =>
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
                          ...kinds.map((item) => `${item.title} ${item.kind}`),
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
        {!scene.roots.size &&
        (state.localReady || session.personal) &&
        tool !== "pen" ? (
          <div className="canvas-empty">
            <div className="empty-mark">
              <StickyNote size={28} />
              <ArrowRight size={18} />
              <FileText size={28} />
            </div>
            <h2>
              {session.personal
                ? "생각을 펼칠 개인 캔버스"
                : "함께 생각할 공간"}
            </h2>
            <p>
              메모, 문서, 코드와 자료를 한곳에 놓으세요.
              <br />
              {session.personal
                ? "개인 작업은 이 기기에 보관됩니다."
                : "팀원과 같은 캔버스에서 바로 편집할 수 있습니다."}
            </p>
            <div className="design-empty-actions">
              <button
                className="primary"
                disabled={!editable}
                onClick={() => add("sticky")}
              >
                <Plus size={16} />첫 포스트잇 추가
              </button>
              <button
                className="secondary"
                disabled={!editable}
                onClick={createDesign}
                title="모델 연결 없이 UI 화면을 만들고 편집합니다"
              >
                <AppWindow size={16} />
                시안 만들기
              </button>
            </div>
            <small>
              {editable
                ? "N 메모 · T 텍스트 · Space 드래그로 이동"
                : "보기 권한으로 참여 중입니다"}
            </small>
          </div>
        ) : null}
        {inkLimit ? (
          <p className="ink-limit" role="status">
            한 획의 2048점 한도에 도달했습니다. 포인터를 놓고 새 획을 그리세요.
          </p>
        ) : null}
        <div
          className="canvas-world"
          style={{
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
              return (
                <g
                  key={object.id}
                  className="connector"
                  data-connector-id={object.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelected([object.id]);
                  }}
                >
                  <path
                    d={d}
                    stroke={
                      selected.includes(object.id) ? "#2559d6" : object.color
                    }
                    strokeWidth="2"
                    fill="none"
                    markerStart={
                      object.data.arrow === "start" ||
                      object.data.arrow === "both"
                        ? "url(#arrow-head)"
                        : undefined
                    }
                    markerEnd={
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
                  {object.text &&
                  (camera.zoom >= 0.4 || selectedIds.has(object.id)) ? (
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
                  !(event.target as Element).closest(
                    '[data-editor-escape="menu"]',
                  ) &&
                  editing === object.id &&
                  !event.nativeEvent.isComposing &&
                  !(event.target as Element).closest(
                    "dialog,[popover]:popover-open",
                  )
                ) {
                  // Let embedded surfaces release their own input first.
                  queueMicrotask(() => {
                    setEditing(null);
                    setFocusedBody(null);
                    surface.current?.focus({ preventScroll: true });
                  });
                }
              }}
              onPointerDownCapture={(event) => {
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
                zIndex: cropId === object.id ? 99999 : object.z + 10,
                backgroundColor: isDesignObject(object)
                  ? "transparent"
                  : object.color,
                opacity:
                  typeof object.data.opacity === "number"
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
                <div
                  className="object-body"
                  tabIndex={-1}
                  inert={object.kind !== "html" && !bodyInteractive(object)}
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
                          interactionActive={active && (commandActive ?? true)}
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
                </div>
              )}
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
              {selected.includes(object.id) && cropId !== object.id ? (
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
        {bottomChrome
          ? createPortal(
              <>
                {surface.current &&
                contextTargets.length > 0 &&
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
  return (
    <div className="canvas-navigation-layout">
      {active && (
        <CanvasNavigator
          key={projectId}
          project={projectId}
          personal={session.personal}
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
          objects={state.objects}
          selected={selected}
          onPlace={placeFile}
          onReveal={revealFromNavigator}
        />
      )}
      {canvasContent}
    </div>
  );
}
