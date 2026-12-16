import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  AppWindow,
  ChevronDown,
  Copy,
  Link2,
  Palette,
  PanelRightOpen,
  Pencil,
  Play,
  Search,
  Sparkles,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { CanvasObject, DocumentSession } from "./document";
import { readScreen, validateScreen } from "./progressiveUi";
import {
  uiLocalKey,
  uiLocalSnapshot,
  uiLocalSubscribe,
  type UiTool,
} from "./progressiveSession";
import { palette } from "./ade/Palette";
import type { Tool as AdeTool } from "./ade/model";
import { searchEntries } from "./ade/search";
import "./design-commands.css";

export type DesignTool = "edit" | "style" | "generate" | "connect" | "play";
export type FoundationTool = Extract<UiTool, `foundation-${string}`>;
type DesignCommand = {
  id: string;
  label: string;
  keywords: string;
  toolName?: string;
  onSearchOnly?: boolean;
  icon: LucideIcon;
  run: () => void | Promise<void>;
  reason?: string;
};
const tools = [
  {
    tool: "edit",
    label: "선택 화면 수정",
    keywords: "편집 수정",
    icon: Pencil,
  },
  {
    tool: "style",
    label: "시안 스타일",
    keywords: "색 글꼴 간격 반응형",
    icon: Palette,
  },
  {
    tool: "generate",
    label: "시안 대안",
    keywords: "생성 비교 AI",
    icon: Sparkles,
  },
  {
    tool: "connect",
    label: "화면 연결",
    keywords: "화면 이동 버튼",
    icon: Link2,
  },
  { tool: "play", label: "시안 시연", keywords: "Play 미리보기", icon: Play },
] as const;

function CommandDialog({
  commands,
  context,
  onClose,
  onRun,
}: {
  commands: DesignCommand[];
  context: string;
  onClose: () => void;
  onRun: (command: DesignCommand) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef(document.activeElement);
  const composing = useRef(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState(commands[0]?.id ?? "");
  const filtered = query.trim()
    ? searchEntries(commands, query)
    : commands.filter((item) => !item.onSearchOnly);
  const active =
    filtered.find((command) => command.id === activeId) ?? filtered[0];
  const sharedReason =
    active?.toolName &&
    active.reason &&
    filtered.every((row) => row.toolName && row.reason === active.reason)
      ? active.reason
      : undefined;
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    input.current?.focus();
    return () => {
      node?.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected)
        opener.current.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (active)
      document
        .getElementById(`design-command-${active.id}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active?.id]);
  const choose = (command: DesignCommand) => {
    if (!command.reason) onRun(command);
  };
  return createPortal(
    <dialog
      ref={dialog}
      className="design-command-dialog"
      aria-label="명령 검색"
      onCancel={(event) => {
        event.preventDefault();
        if (!composing.current) onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
    >
      <div className="design-command-search">
        <Search size={18} aria-hidden="true" />
        <input
          ref={input}
          role="combobox"
          aria-label="명령 검색어"
          aria-controls="design-command-list"
          aria-describedby="design-command-hint"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={
            active ? `design-command-${active.id}` : undefined
          }
          value={query}
          placeholder="오브젝트 또는 명령 검색"
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveId("");
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || composing.current) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!filtered.length) return;
              const index = Math.max(
                0,
                filtered.findIndex((command) => command.id === active?.id),
              );
              const next =
                (index +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  filtered.length) %
                filtered.length;
              setActiveId(filtered[next].id);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (active) choose(active);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
        />
        <button
          className="icon-button"
          aria-label="명령 검색 닫기"
          title="명령 검색 닫기 (Escape)"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>
      {sharedReason ? (
        <p
          id="design-command-reason"
          role="status"
          className="design-command-context"
        >
          {sharedReason}
        </p>
      ) : null}
      {active && !active.toolName && context ? (
        <p className="design-command-context">{context}</p>
      ) : null}
      <ul id="design-command-list" role="listbox" aria-label="사용 가능한 명령">
        {filtered.map((command) => {
          const Icon = command.icon;
          return (
            <li
              key={command.id}
              id={`design-command-${command.id}`}
              role="option"
              aria-selected={active?.id === command.id}
              aria-disabled={!!command.reason}
              aria-describedby={
                sharedReason ? "design-command-reason" : undefined
              }
              onPointerMove={() => setActiveId(command.id)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(command)}
            >
              <Icon size={17} aria-hidden="true" />
              <span>
                <strong>{command.label}</strong>
                {command.reason && !sharedReason ? (
                  <small>{command.reason}</small>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {!filtered.length ? (
        <p className="design-command-empty" role="status">
          일치하는 명령이 없습니다.
        </p>
      ) : null}
      <p
        id="design-command-hint"
        className={active?.toolName ? "sr-only" : "design-command-help"}
      >
        방향키로 이동 · Enter 실행 · Escape 닫기
      </p>
    </dialog>,
    document.body,
  );
}

export default function DesignCommands({
  session,
  target,
  selectionCount,
  enabled,
  surface,
  workspace,
  viewKey,
  searchHost,
  onAdd,
  onCreate,
  onCreateFoundation,
  onFoundationTool,
  onTool,
  onInspect,
  onDuplicate,
  onDelete,
}: {
  session: DocumentSession;
  target?: CanvasObject;
  selectionCount: number;
  enabled: boolean;
  surface: RefObject<HTMLDivElement | null>;
  workspace: RefObject<HTMLDivElement | null>;
  viewKey: string;
  searchHost?: HTMLElement | null;
  onAdd?: (tool: AdeTool) => void;
  onCreate: () => void;
  onCreateFoundation: () => Promise<void>;
  onFoundationTool: (tool: FoundationTool) => void;
  onTool: (tool: DesignTool) => void;
  onInspect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [failure, setFailure] = useState("");
  const [toolRoute, setToolRoute] = useState<"popover" | "inspector">(
    "popover",
  );
  const inspectAction = useRef(onInspect);
  inspectAction.current = onInspect;
  const enabledNow = useRef(enabled);
  enabledNow.current = enabled;
  const pendingAction = useRef(0);
  const entry = useRef<HTMLDivElement>(null);
  const toolButton = useRef<HTMLButtonElement>(null);
  const toolPopover = useRef<HTMLDivElement>(null);
  const key = target ? uiLocalKey(session, target.id) : "";
  const local = useSyncExternalStore(
    (callback) => uiLocalSubscribe(key, callback),
    () => uiLocalSnapshot(key),
  );
  const screen = target && readScreen(target);
  const foundationBoard =
    (target?.data.designFoundation as { role?: string } | undefined)?.role ===
    "board";
  const element = screen?.ui.elements[local.selected ?? ""];
  const elementName = element
    ? `${element.type} · ${String(element.props?.text ?? element.props?.label ?? local.selected)}`
    : "";
  const context = target
    ? `${target.title || "UI 화면"}${elementName ? ` / ${elementName}` : ""}${!session.editable ? " · 읽기 전용" : ""}`
    : selectionCount > 1
      ? `${selectionCount}개 선택 · 시안을 수정하려면 UI 화면 하나를 선택하세요`
      : selectionCount
        ? "다른 종류의 오브젝트 선택 · UI 화면 하나를 선택하세요"
        : "선택 없음 · 새 시안을 만들거나 UI 화면을 선택하세요";
  const targetReason = !target
    ? selectionCount > 1
      ? "UI 화면 하나만 선택하세요"
      : "UI 화면 하나를 선택하세요"
    : "";
  const mutationReason = !session.editable
    ? "읽기 전용에서는 수정할 수 없습니다"
    : "";
  const invalidReason =
    !screen || validateScreen(screen).length
      ? "화면의 Spec을 복구한 뒤 실행하세요"
      : "";
  const toolCommands: DesignCommand[] = foundationBoard
    ? [
        {
          id: "foundation-source",
          label: "원문 편집",
          keywords: "DESIGN.md 디자인 기준",
          icon: Pencil,
          run: () => onFoundationTool("foundation-source"),
          reason: mutationReason,
        },
        {
          id: "foundation-tokens",
          label: "토큰 보기",
          keywords: "색 글꼴 간격 디자인 기준표",
          icon: Palette,
          run: () => onFoundationTool("foundation-tokens"),
        },
        {
          id: "foundation-compare",
          label: "변경 비교",
          keywords: "버전 기준",
          icon: Copy,
          run: () => onFoundationTool("foundation-compare"),
        },
        {
          id: "foundation-apply",
          label: "목업에 적용",
          keywords: "선택 화면 디자인 기준",
          icon: AppWindow,
          run: () => onFoundationTool("foundation-apply"),
          reason: mutationReason,
        },
      ]
    : tools.map(({ tool, label, keywords, icon }) => ({
        id: tool,
        label,
        keywords: `시안 UI 프로토타입 ${keywords}`,
        icon,
        run: () => onTool(tool),
        reason:
          targetReason ||
          (tool !== "play" ? mutationReason : "") ||
          (tool !== "edit" ? invalidReason : ""),
      }));
  const addCommands: DesignCommand[] =
    open && onAdd
      ? palette.map(({ tool, label, Icon, keywords }) => ({
          id: "ade-" + tool,
          label: label + " 추가",
          toolName: label,
          icon: Icon,
          keywords,
          run: () => onAdd(tool),
          reason: mutationReason,
          onSearchOnly:
            !!target ||
            !["parameter", "formula", "metric", "agent"].includes(tool),
        }))
      : [];
  const commands: DesignCommand[] = [
    ...(!target ? addCommands : []),
    {
      id: "create-foundation",
      label: "디자인 기준 만들기",
      keywords:
        "디자인 시스템 DESIGN.md YAML 토큰 기준표 파운데이션 색상 Tailwind",
      icon: Palette,
      run: onCreateFoundation,
      reason: mutationReason,
    },
    {
      id: "create",
      label: "시안 만들기",
      keywords: "UI 화면 만들기 프로토타입 추가",
      icon: AppWindow,
      run: onCreate,
      reason: mutationReason,
    },
    ...toolCommands.map((command) => ({
      ...command,
      onSearchOnly: !target && !!onAdd,
    })),
    ...(!foundationBoard && target
      ? [
          {
            id: "foundation-apply",
            label: "디자인 기준 적용",
            keywords: "토큰 DESIGN.md 기준표",
            icon: Palette,
            run: () => onFoundationTool("foundation-apply"),
            reason: mutationReason,
          },
        ]
      : []),
    {
      id: "duplicate",
      label: "선택 복제",
      onSearchOnly: !selectionCount && !!onAdd,
      keywords: "사본 복사 duplicate",
      icon: Copy,
      run: onDuplicate,
      reason:
        mutationReason ||
        (!selectionCount ? "복제할 오브젝트를 선택하세요" : ""),
    },
    {
      id: "delete",
      label: "선택 삭제",
      onSearchOnly: !selectionCount && !!onAdd,
      keywords: "제거 delete",
      icon: Trash2,
      run: onDelete,
      reason:
        mutationReason ||
        (!selectionCount ? "삭제할 오브젝트를 선택하세요" : ""),
    },
    ...(target ? addCommands : []),
  ];
  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      setToolsOpen(false);
      return;
    }
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k" ||
        !(event.target instanceof HTMLElement) ||
        event.target.closest(
          'input,textarea,select,[contenteditable="true"],dialog,[role="listbox"]',
        )
      )
        return;
      // The current logical document keeps search available while its canvas
      // is hidden by a tool tab. Other documents cannot intercept these keys.
      if (!surface.current?.isConnected) return;
      event.preventDefault();
      setToolsOpen(false);
      setOpen(true);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enabled, surface]);
  useLayoutEffect(() => {
    const frame = workspace.current;
    if (!frame) return;
    const route = () => {
      const width = frame.getBoundingClientRect().width;
      if (width > 0) setToolRoute(width < 600 ? "inspector" : "popover");
    };
    route();
    const observer = new ResizeObserver(route);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [workspace, target?.id, viewKey]);
  useLayoutEffect(() => {
    const node = toolPopover.current;
    const button = toolButton.current;
    const canvas = surface.current;
    const frame = workspace.current;
    if (!toolsOpen || !node || !button || !canvas || !frame) return;
    const inspect = () => {
      setToolRoute("inspector");
      setToolsOpen(false);
      if (node.matches(":popover-open")) node.hidePopover();
      inspectAction.current();
    };
    // A temporary menu may use empty workspace, but never the visible selected
    // UI screen. Where no useful menu fits, the same tool opens the inspector.
    const place = () => {
      const bounds = frame.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        setToolsOpen(false);
        return;
      }
      if (bounds.width < 600) {
        inspect();
        return;
      }
      const anchor = button.getBoundingClientRect();
      const left = Math.max(8, bounds.left + 8);
      const right = Math.min(innerWidth - 8, bounds.right - 8);
      const top = Math.max(8, bounds.top + 8);
      const bottom = Math.min(innerHeight - 8, bounds.bottom - 8);
      const selected =
        target &&
        canvas.querySelector<HTMLElement>(
          `[data-object-id="${CSS.escape(target.id)}"]`,
        );
      const selectedBounds = selected?.getBoundingClientRect();
      const drawBounds = canvas.getBoundingClientRect();
      const visible = selectedBounds
        ? {
            left: Math.max(left, drawBounds.left, selectedBounds.left),
            right: Math.min(right, drawBounds.right, selectedBounds.right),
            top: Math.max(top, drawBounds.top, selectedBounds.top),
            bottom: Math.min(bottom, drawBounds.bottom, selectedBounds.bottom),
          }
        : null;
      const regions =
        visible && visible.left < visible.right && visible.top < visible.bottom
          ? [
              { left: visible.right + 8, right, top, bottom },
              { left, right: visible.left - 8, top, bottom },
              { left, right, top, bottom: visible.top - 8 },
              { left, right, top: visible.bottom + 8, bottom },
            ]
          : [{ left, right, top, bottom }];
      const candidates = regions.filter(
        (region) =>
          region.right - region.left >= 260 &&
          region.bottom - region.top >= 220,
      );
      if (!candidates.length) {
        inspect();
        return;
      }
      const distance = (region: (typeof candidates)[number]) =>
        Math.abs(
          Math.max(
            region.left,
            Math.min(anchor.right - 260, region.right - 260),
          ) - anchor.left,
        ) +
        Math.abs(
          Math.max(
            region.top,
            Math.min(anchor.bottom + 8, region.bottom - 220),
          ) - anchor.bottom,
        );
      candidates.sort((a, b) => distance(a) - distance(b));
      const region = candidates[0];
      node.style.width = "260px";
      node.style.maxHeight = `${Math.min(560, region.bottom - region.top)}px`;
      const actualHeight = node.getBoundingClientRect().height;
      node.style.left = `${Math.max(region.left, Math.min(anchor.right - 260, region.right - 260))}px`;
      node.style.top = `${Math.max(region.top, Math.min(anchor.bottom + 8, region.bottom - actualHeight))}px`;
      setToolRoute("popover");
    };
    node.showPopover();
    place();
    const observer = new ResizeObserver(place);
    observer.observe(frame);
    observer.observe(canvas);
    observer.observe(button);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [
    toolsOpen,
    context,
    surface,
    workspace,
    viewKey,
    target?.x,
    target?.y,
    target?.width,
    target?.height,
  ]);
  const run = (command: DesignCommand) => {
    if (command.reason) return;
    setOpen(false);
    setToolsOpen(false);
    setFailure("");
    // Allow a dialog to restore its opener before the command deliberately
    // focuses the canvas or inspector.
    cancelAnimationFrame(pendingAction.current);
    pendingAction.current = requestAnimationFrame(async () => {
      pendingAction.current = 0;
      if (!enabledNow.current) return;
      try {
        await command.run();
      } catch (error) {
        setFailure(
          error instanceof Error ? error.message : "명령을 실행하지 못했습니다",
        );
      }
    });
  };
  useEffect(() => () => cancelAnimationFrame(pendingAction.current), []);
  const searchTrigger = (
    <button
      className="design-command-trigger"
      aria-label="명령 검색"
      title="명령 검색 (⌘K / Ctrl+K)"
      onClick={() => {
        setToolsOpen(false);
        setOpen(true);
      }}
    >
      <Search size={18} />
    </button>
  );
  return (
    <div
      className="design-command-entry"
      ref={entry}
      onKeyDown={(event) => {
        if (
          toolsOpen &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          setToolsOpen(false);
          toolButton.current?.focus();
        }
      }}
    >
      {searchHost ? createPortal(searchTrigger, searchHost) : searchTrigger}
      {target ? (
        <div className="design-context-tools">
          <button
            ref={toolButton}
            className="design-context-trigger"
            aria-label="시안 도구 열기"
            aria-expanded={toolRoute === "popover" ? toolsOpen : undefined}
            data-design-tool-route={toolRoute}
            title={
              toolRoute === "inspector"
                ? `${context} · 시안 도구를 속성 패널에서 엽니다`
                : context
            }
            onClick={() => {
              if (toolRoute === "inspector") inspectAction.current();
              else setToolsOpen(!toolsOpen);
            }}
          >
            <AppWindow size={16} />
            <span>
              {toolRoute === "inspector"
                ? "시안 도구 · 속성"
                : target.title || "시안 도구"}
            </span>
            {toolRoute === "inspector" ? (
              <PanelRightOpen size={14} />
            ) : (
              <ChevronDown size={13} />
            )}
          </button>
          {toolsOpen ? (
            <div
              ref={toolPopover}
              popover="auto"
              className="design-context-popover"
              role="group"
              aria-label="시안 작업"
              onToggle={(event) =>
                setToolsOpen(event.currentTarget.matches(":popover-open"))
              }
            >
              <p>{context}</p>
              {commands
                .filter(
                  (command) =>
                    command.id !== "create" &&
                    command.id !== "create-foundation",
                )
                .map((command) => {
                  const Icon = command.icon;
                  return (
                    <div className="design-context-action" key={command.id}>
                      <button
                        disabled={!!command.reason}
                        title={command.reason || command.label}
                        onClick={() => run(command)}
                      >
                        <Icon size={16} />
                        {command.label}
                      </button>
                      {command.reason ? <small>{command.reason}</small> : null}
                    </div>
                  );
                })}
            </div>
          ) : null}
        </div>
      ) : null}
      {failure ? (
        <span className="design-command-error" role="alert">
          {failure}
        </span>
      ) : null}
      {open ? (
        <CommandDialog
          commands={commands}
          context={target || selectionCount ? context : ""}
          onClose={() => setOpen(false)}
          onRun={run}
        />
      ) : null}
    </div>
  );
}
