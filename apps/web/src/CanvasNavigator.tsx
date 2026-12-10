import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Folder,
  Search,
  Layers,
  PanelLeftClose,
  ChevronRight,
  FileText,
  Lock,
  ChevronsDownUp,
  PanelsTopLeft,
} from "lucide-react";
import type { CanvasObject } from "./document";
import { METADATA_KINDS, isLibraryDefinition } from "./design";
import { objectSearchText } from "./objectSearch";
import { fileCall } from "./projectFiles";
import { currentProjectSession } from "./personalStore";
import ProjectFolders from "./ProjectFolders";
import "./canvas-navigator.css";

import type { ReactNode } from "react";
import type { ScreenRequest } from "./WebScreenLibrary";
type Mode = "files" | "search" | "hierarchy" | "screens";
export default function CanvasNavigator({
  project,
  personal,
  objects,
  selected,
  onReveal,
  onPlace,
  screenLibrary,
  screenRequest,
  onOpenScreenList,
}: {
  project: string;
  personal: boolean;
  objects: CanvasObject[];
  selected: string[];
  onReveal: (id: string) => void;
  onPlace: (id: string, kind: string) => void;
  screenLibrary?: ReactNode;
  screenRequest?: ScreenRequest | null;
  onOpenScreenList?: () => void;
}) {
  const session = currentProjectSession();
  const key = `workanything.navigator.v1.${session ? `${session}.` : ""}${project}`;
  const [mode, setMode] = useState<Mode | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "{}");
      if (
        [
          "files",
          "search",
          "hierarchy",
          ...(screenLibrary ? ["screens"] : []),
          null,
        ].includes(v.mode)
      )
        return v.mode;
    } catch {
      /* Optional view preference. */
    }
    return session || window.innerWidth < 700
      ? null
      : personal
        ? "files"
        : "hierarchy";
  });
  const [width, setWidth] = useState(() => {
      try {
        const value = JSON.parse(localStorage.getItem(key) ?? "{}").width;
        return typeof value === "number" && Number.isFinite(value)
          ? Math.max(200, Math.min(420, value))
          : 260;
      } catch {
        return 260;
      }
    }),
    [query, setQuery] = useState(""),
    [collapsed, setCollapsed] = useState<Set<string>>(() => new Set()),
    [names, setNames] = useState<Record<string, string>>({});
  const search = useRef<HTMLInputElement>(null),
    drag = useRef<{ x: number; width: number } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify({ mode, width }));
    } catch {
      /* Keep the live UI usable. */
    }
  }, [key, mode, width]);
  useEffect(() => {
    if (mode === "search") search.current?.focus();
  }, [mode]);
  const visible = useMemo(
    () =>
      objects.filter(
        (o) => !METADATA_KINDS.has(o.kind) && !isLibraryDefinition(o),
      ),
    [objects],
  );
  const fileIds = useMemo(
    () =>
      JSON.stringify(
        [
          ...new Set(
            visible
              .map((o) => o.data.localFileId)
              .filter((id): id is string => typeof id === "string"),
          ),
        ].sort(),
      ),
    [visible],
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
  const label = useCallback(
    (o: CanvasObject) =>
      o.title ||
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
        o.kind),
    [names],
  );
  const searchText = useMemo(
    () =>
      mode === "search"
        ? visible.map(
            (object) =>
              objectSearchText(object) + " " + label(object).toLowerCase(),
          )
        : [],
    [visible, label, mode],
  );
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return mode === "search"
      ? visible.filter((_, position) => searchText[position].includes(needle))
      : [];
  }, [mode, query, searchText, visible]);
  const { roots, children } = useMemo(() => {
    const children = new Map<string, CanvasObject[]>();
    if (mode !== "hierarchy") return { roots: [], children };
    const ids = new Set(visible.map((o) => o.id));
    for (const object of visible) {
      const parent =
        object.parentId &&
        ids.has(object.parentId) &&
        object.parentId !== object.id
          ? object.parentId
          : "";
      const previous = children.get(parent);
      if (previous) previous.push(object);
      else children.set(parent, [object]);
    }
    const roots = [...(children.get("") ?? [])];
    const covered = new Set<string>();
    const visit = (root: CanvasObject) => {
      const pending = [root];
      while (pending.length) {
        const node = pending.pop()!;
        if (covered.has(node.id)) continue;
        covered.add(node.id);
        for (const child of children.get(node.id) ?? []) pending.push(child);
      }
    };
    roots.forEach(visit);
    // Cyclic imports are still reachable. Collapsing a branch does not promote
    // its descendants to the top level.
    for (const object of visible)
      if (!covered.has(object.id)) {
        roots.push(object);
        visit(object);
      }
    return { roots, children };
  }, [mode, visible]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const searchRows = useMemo(
    () =>
      matches.map((object) => (
        <li key={object.id}>
          <button
            className="navigator-object"
            aria-pressed={selectedIds.has(object.id)}
            title={label(object)}
            onClick={(event) => {
              onReveal(object.id);
              event.currentTarget.focus();
            }}
          >
            <FileText size={15} />
            <span>{label(object)}</span>
          </button>
        </li>
      )),
    [matches, label, selectedIds, onReveal],
  );
  const hierarchy = useMemo(() => {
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
                onReveal(object.id);
                event.currentTarget.focus();
              }}
            >
              <FileText size={15} />
              <span>{label(object)}</span>
              {Boolean(object.data.locked) && <Lock size={12} />}
            </button>
          </div>
          {open && nested.length > 0 && (
            <ul>{nested.map((child) => row(child, depth + 1))}</ul>
          )}
        </li>
      );
    };
    return roots.map((o) => row(o, 0));
  }, [roots, children, collapsed, selectedIds, onReveal, label]);
  const tabs = [
    { id: "files" as const, label: "프로젝트 폴더", Icon: Folder },
    { id: "search" as const, label: "검색", Icon: Search },
    { id: "hierarchy" as const, label: "하이어라키", Icon: Layers },
    ...(screenLibrary
      ? [{ id: "screens" as const, label: "웹 화면", Icon: PanelsTopLeft }]
      : []),
  ];
  useEffect(() => {
    if (screenRequest) setMode("screens");
  }, [screenRequest]);
  return (
    <aside
      className="canvas-navigator"
      data-open={mode !== null}
      style={{ "--navigator-width": `${width}px` } as React.CSSProperties}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          setMode(null);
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
      <nav className="canvas-activity-bar" aria-label="작업 탐색">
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
        <div hidden={mode !== "files"} className="navigator-view">
          {personal ? (
            <ProjectFolders project={project} onPlace={onPlace} />
          ) : (
            <p className="navigator-notice">
              로컬 폴더는 개인 프로젝트에서 연결하세요.
            </p>
          )}
        </div>
        {mode === "search" && (
          <div className="navigator-view">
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
              {searchRows}
            </ul>
            {query && matches.length === 0 && (
              <p role="status" className="navigator-notice">
                검색 결과가 없습니다.
              </p>
            )}
          </div>
        )}
        {mode === "hierarchy" && (
          <div className="navigator-view">
            <header className="navigator-heading">
              <strong>하이어라키</strong>
              <button
                title="모두 접기"
                aria-label="하이어라키 모두 접기"
                onClick={() =>
                  setCollapsed(
                    new Set(
                      visible
                        .filter((o) => children.has(o.id))
                        .map((o) => o.id),
                    ),
                  )
                }
              >
                <ChevronsDownUp size={16} />
              </button>
            </header>
            <ul
              className="navigator-object-list"
              aria-label="캔버스 하이어라키"
            >
              {hierarchy}
            </ul>
          </div>
        )}
        <button
          className="navigator-collapse"
          aria-label="사이드바 접기"
          title="사이드바 접기"
          onClick={() => setMode(null)}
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
          aria-valuemax={420}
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
                    420,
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
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setWidth((v) =>
                Math.max(
                  200,
                  Math.min(420, v + (e.key === "ArrowRight" ? 20 : -20)),
                ),
              );
            }
          }}
        />
      )}
    </aside>
  );
}
