import type { ScreenRequest } from "./WebScreenLibrary";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  PanelsTopLeft,
  Folder,
  Search,
  Layers,
  PanelLeftClose,
  ChevronRight,
  FileText,
  Lock,
  ChevronsDownUp,
  Cable,
  ClipboardCheck,
  History,
  Network,
  Bot,
  Activity,
  Box,
  GitBranch,
  SlidersHorizontal,
  SquareFunction,
  Workflow,
  WandSparkles,
  Shapes,
  Gamepad2,
  BookOpenText,
  Table2,
  FileCode2,
} from "lucide-react";
import type { CanvasObject } from "./document";
import { METADATA_KINDS, isLibraryDefinition } from "./design";
import { captions } from "./ade/captions";
import { ade } from "./ade/model";
import { objectSearchText } from "./objectSearch";
import { fileCall } from "./projectFiles";
import { initialNavigator, navigatorBounds } from "./navigatorState";
import ProjectFolders from "./ProjectFolders";
import "./canvas-navigator.css";

const adeIcons = {
  agent: Bot,
  parameter: SlidersHorizontal,
  formula: SquareFunction,
  metric: Activity,
  model: Box,
  intelligence: Network,
  history: GitBranch,
  workflow: Workflow,
  verification: ClipboardCheck,
  record: History,
  generator: WandSparkles,
  game: Gamepad2,
  document: BookOpenText,
};
function RowIcon({ object }: { object: CanvasObject }) {
  const tool = ade(object)?.tool;
  const Glyph = tool
    ? (adeIcons[tool as keyof typeof adeIcons] ?? Shapes)
    : object.kind === "connector"
      ? Cable
      : object.kind === "table"
        ? Table2
        : object.kind === "code"
          ? FileCode2
          : FileText;
  return <Glyph size={15} />;
}
function CanvasNavigator({
  project,
  personal,
  objects,
  selected,
  onReveal,
  onPlace,
  screenRequest,
  screenLibrary,
  onOpenScreenList,
}: {
  screenRequest?: ScreenRequest | null;
  screenLibrary?: React.ReactNode;
  onOpenScreenList?: () => void;
  project: string;
  personal: boolean;
  objects: CanvasObject[];
  selected: string[];
  onReveal: (id: string) => void;
  onPlace: (id: string, kind: string) => void;
}) {
  const [initial] = useState(() => initialNavigator(project, personal));
  const { key, files } = initial;
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const { overlay, maxWidth } = navigatorBounds(viewport);
  const [pinned, pin] = useState(initial.mode);
  const [temporary, open] = useState<typeof initial.mode>(null);
  const mode = overlay ? temporary : pinned;
  const setMode = overlay ? open : pin;
  useEffect(() => {
    if (screenRequest) setMode("screens");
  }, [screenRequest, setMode]);
  const [preferredWidth, setWidth] = useState(initial.width);
  const width = Math.min(preferredWidth, maxWidth);
  const [query, setQuery] = useState(""),
    [collapsed, setCollapsed] = useState<Set<string>>(() => new Set()),
    [names, setNames] = useState<Record<string, string>>({});
  const search = useRef<HTMLInputElement>(null),
    drag = useRef<{ x: number; width: number } | null>(null);
  const rail = useRef<HTMLElement>(null);
  const close = () => {
    rail.current
      ?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
      ?.focus({ preventScroll: true });
    setMode(null);
  };
  const reveal = (id: string, button?: HTMLButtonElement) => {
    if (overlay) open(null);
    onReveal(id);
    // Enter in the search field jumps straight to the canvas. Browsing
    // a pinned list keeps its row focused for the next arrow key.
    if (!overlay) button?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const resize = () => {
      setViewport(window.innerWidth);
      if (!navigatorBounds(window.innerWidth).overlay) open(null);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const lastPref = useRef({ mode: initial.mode, width: initial.width });
  useEffect(() => {
    if (
      lastPref.current.mode === pinned &&
      lastPref.current.width === preferredWidth
    )
      return;
    const changed = { mode: pinned, width: preferredWidth };
    lastPref.current = changed;
    try {
      localStorage.setItem(key, JSON.stringify(changed));
    } catch {
      /* Keep the live UI usable. */
    }
  }, [key, pinned, preferredWidth]);
  useEffect(() => {
    if (mode === "search") search.current?.focus();
  }, [mode]);
  const listing = mode === "hierarchy" || mode === "search";
  const visible = useMemo(
    () =>
      listing
        ? objects.filter(
            (o) => !METADATA_KINDS.has(o.kind) && !isLibraryDefinition(o),
          )
        : [],
    [objects, listing],
  );
  const fileIds = JSON.stringify(
    [
      ...new Set(
        visible
          .map((o) => o.data.localFileId)
          .filter((id): id is string => typeof id === "string"),
      ),
    ].sort(),
  );
  useEffect(() => {
    let active = true;
    setNames({});
    if (personal)
      for (const id of JSON.parse(fileIds) as string[])
        void fileCall<{ name: string }>("recovery", { project, id })
          .then((value) => {
            if (active)
              setNames((previous) => ({ ...previous, [id]: value.name }));
          })
          .catch(() => {});
    return () => {
      active = false;
    };
  }, [personal, project, fileIds]);
  const display = useMemo(
    () =>
      listing && objects.some((o) => o.kind === "ade")
        ? captions(objects)
        : new Map<string, string>(),
    [objects, listing],
  );
  const [linksOpen, setLinksOpen] = useState(false);
  const automatic = (o: CanvasObject) =>
    o.kind === "connector" && o.data.adeGenerated === true && !o.parentId;
  const wires = mode === "hierarchy" ? visible.filter(automatic) : [];
  useEffect(() => {
    if (selected.some((id) => objects.some((o) => o.id === id && automatic(o))))
      setLinksOpen(true);
  }, [selected, objects]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const main =
    mode !== "hierarchy"
      ? []
      : wires.length
        ? visible.filter((o) => !automatic(o))
        : visible;
  const label = (o: CanvasObject) =>
    (automatic(o)
      ? (display.get(String(o.data.fromId)) ?? "…") +
        " → " +
        (display.get(String(o.data.toId)) ?? "…")
      : (o.title && display.get(o.id)) || o.title) ||
    names[String(o.data.localFileId)] ||
    o.text.split(/\r?\n/).find(Boolean)?.slice(0, 80) ||
    ({
      markdown: "문서",
      image: "이미지",
      code: "코드",
      html: "HTML",
      frame: "프레임",
      group: "그룹",
      sticky: "포스트잇",
    }[o.kind] ??
      o.kind);
  // Prefer the named object to a wire mentioning that name or a reference
  // buried in a document. Only traverse object bodies while actually searching.
  const term = query.trim().toLowerCase();
  const exact: CanvasObject[] = [],
    titles: CanvasObject[] = [],
    content: CanvasObject[] = [],
    links: CanvasObject[] = [];
  if (mode === "search")
    for (const o of visible) {
      const name = label(o).toLowerCase();
      if (automatic(o)) {
        if (name.includes(term) || objectSearchText(o).includes(term))
          links.push(o);
      } else if (name === term || o.title.toLowerCase() === term) exact.push(o);
      else if (name.includes(term)) titles.push(o);
      else if (objectSearchText(o).includes(term)) content.push(o);
    }
  const matches = [...exact, ...titles, ...content, ...links];
  const ids = new Set(main.map((o) => o.id)),
    children = new Map<string, CanvasObject[]>();
  for (const object of main) {
    const parent =
      object.parentId &&
      ids.has(object.parentId) &&
      object.parentId !== object.id
        ? object.parentId
        : "";
    const group = children.get(parent);
    if (group) group.push(object);
    else children.set(parent, [object]);
  }
  const visited = new Set<string>();
  const row = (object: CanvasObject, depth: number): React.ReactNode => {
    if (visited.has(object.id)) return null;
    visited.add(object.id);
    const nested = children.get(object.id) ?? [],
      open = !collapsed.has(object.id);
    return (
      <li key={object.id}>
        <div
          className="navigator-object-row"
          data-selected={selectedIds.has(object.id)}
          style={{ paddingLeft: depth * 14 }}
        >
          {nested.length ? (
            <button
              className="navigator-disclosure"
              aria-label={`${label(object)} ${open ? "접기" : "펼치기"}`}
              aria-expanded={open}
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (open) next.add(object.id);
                  else next.delete(object.id);
                  return next;
                })
              }
            >
              <ChevronRight size={14} className={open ? "expanded" : ""} />
            </button>
          ) : (
            <span className="navigator-disclosure" />
          )}
          <button
            className="navigator-object"
            aria-pressed={selectedIds.has(object.id)}
            title={label(object)}
            onClick={(event) => {
              reveal(object.id, event.currentTarget);
            }}
          >
            <RowIcon object={object} />
            <span>{label(object)}</span>
            {Boolean(object.data.locked) && <Lock size={12} />}
          </button>
        </div>
        {nested.length > 0 && (
          <ul hidden={!open}>{nested.map((child) => row(child, depth + 1))}</ul>
        )}
      </li>
    );
  };
  const hierarchy = (children.get("") ?? []).map((o) => row(o, 0));
  // Preserve access to malformed cyclic imports instead of recursing forever.
  for (const object of main)
    if (!visited.has(object.id)) hierarchy.push(row(object, 0));
  const tabs = [
    ...(screenLibrary
      ? [{ id: "screens" as const, label: "웹 화면", Icon: PanelsTopLeft }]
      : []),
    ...(files
      ? [{ id: "files" as const, label: "프로젝트 폴더", Icon: Folder }]
      : []),
    { id: "search" as const, label: "검색", Icon: Search },
    { id: "hierarchy" as const, label: "하이어라키", Icon: Layers },
  ];
  return (
    <aside
      className="canvas-navigator"
      data-open={mode !== null}
      style={{ "--navigator-width": `${width}px` } as React.CSSProperties}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          close();
        }
        if (
          e.target === search.current &&
          !e.nativeEvent.isComposing &&
          (e.key === "ArrowDown" || e.key === "Enter")
        ) {
          const first = e.currentTarget.querySelector<HTMLButtonElement>(
            ".navigator-object-list .navigator-object",
          );
          if (first) {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Enter" && matches.length) reveal(matches[0].id);
            else first.focus();
          }
          return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const current = e.target as HTMLElement;
          const rows = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              ".project-tree-item,.navigator-object",
            ),
          ].filter((el) => !el.closest("[hidden]"));
          const index = rows.indexOf(current as HTMLButtonElement);
          if (index >= 0) {
            e.preventDefault();
            rows[
              Math.max(
                0,
                Math.min(
                  rows.length - 1,
                  index + (e.key === "ArrowDown" ? 1 : -1),
                ),
              )
            ]?.focus();
          }
        }
      }}
    >
      <nav ref={rail} className="canvas-activity-bar" aria-label="작업 탐색">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={mode === id}
            aria-expanded={mode === id}
            onClick={() => {
              if (id === "screens" && mode !== id) onOpenScreenList?.();
              setMode((current) => (current === id ? null : id));
            }}
          >
            <Icon size={21} />
          </button>
        ))}
      </nav>
      <div className="canvas-navigator-panel" hidden={mode === null}>
        {mode === "screens" && screenLibrary}
        {files && (
          <div hidden={mode !== "files"} className="navigator-view">
            <ProjectFolders project={project} onPlace={onPlace} />
          </div>
        )}
        <div hidden={mode !== "search"} className="navigator-view">
          <header className="navigator-heading">
            <strong>검색</strong>
          </header>
          <label className="navigator-search">
            <Search size={15} />
            <input
              ref={search}
              aria-label="캔버스 검색"
              placeholder="제목·본문 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <ul className="navigator-object-list" aria-label="캔버스 검색 결과">
            {matches.map((o) => (
              <li key={o.id}>
                <button
                  className="navigator-object"
                  aria-pressed={selectedIds.has(o.id)}
                  title={label(o)}
                  onClick={(event) => {
                    reveal(o.id, event.currentTarget);
                  }}
                >
                  <RowIcon object={o} />
                  <span>{label(o)}</span>
                </button>
              </li>
            ))}
          </ul>
          {query && matches.length === 0 && (
            <p role="status" className="navigator-notice">
              검색 결과가 없습니다.
            </p>
          )}
        </div>
        <div hidden={mode !== "hierarchy"} className="navigator-view">
          <header className="navigator-heading">
            <strong>하이어라키</strong>
            <button
              title="모두 접기"
              aria-label="하이어라키 모두 접기"
              onClick={() => {
                setLinksOpen(false);
                setCollapsed(
                  new Set(
                    visible.filter((o) => children.has(o.id)).map((o) => o.id),
                  ),
                );
              }}
            >
              <ChevronsDownUp size={16} />
            </button>
          </header>
          <ul className="navigator-object-list" aria-label="캔버스 하이어라키">
            {hierarchy}
            {wires.length > 0 ? (
              <li className="navigator-cables">
                <button
                  type="button"
                  className="navigator-object"
                  aria-expanded={linksOpen}
                  onClick={() => setLinksOpen(!linksOpen)}
                >
                  <ChevronRight
                    className={linksOpen ? "expanded" : ""}
                    size={14}
                  />
                  <Cable size={15} />
                  <span>연결</span>
                  <small>{wires.length}</small>
                </button>
                {linksOpen && <ul>{wires.map((o) => row(o, 0))}</ul>}
              </li>
            ) : null}
          </ul>
        </div>
        <button
          className="navigator-collapse"
          aria-label="사이드바 접기"
          title="사이드바 접기"
          onClick={close}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>
      {mode !== null && (
        <div
          className="navigator-resize"
          role="separator"
          tabIndex={0}
          aria-label="사이드바 너비"
          aria-orientation="vertical"
          aria-valuemin={200}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, width };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current)
              setWidth(
                Math.max(
                  200,
                  Math.min(
                    maxWidth,
                    drag.current.width + e.clientX - drag.current.x,
                  ),
                ),
              );
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            const next =
              e.key === "ArrowLeft"
                ? width - 20
                : e.key === "ArrowRight"
                  ? width + 20
                  : e.key === "Home"
                    ? 200
                    : e.key === "End"
                      ? maxWidth
                      : undefined;
            if (next === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            setWidth(Math.max(200, Math.min(maxWidth, next)));
          }}
        />
      )}
    </aside>
  );
}
export default memo(CanvasNavigator);
