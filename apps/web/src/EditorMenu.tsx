import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "./editor-menus.css";

/** Native popovers keep menus above docked panels and supply light-dismiss/Escape. */
export default function EditorMenu({
  label,
  icon,
  compact = false,
  onOpen,
  onNavigate,
  onTrigger,
  open: controlledOpen,
  afterRelease = false,
  onOpenChange,
  position,
  placement = "below",
  width = 300,
  panelClassName = "",
  children,
}: {
  label: string;
  icon: ReactNode;
  compact?: boolean;
  onOpen?: () => void;
  onNavigate?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onTrigger?: () => void;
  open?: boolean;
  afterRelease?: boolean;
  onOpenChange?: (open: boolean) => void;
  position?: { x: number; y: number };
  placement?: "below" | "beside";
  width?: number;
  panelClassName?: string;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || controlledOpen === undefined) return;
    if (controlledOpen && !node.matches(":popover-open")) {
      // A native click following pointerup dismisses popovers opened during
      // that same release. Give the captured gesture its own completion turn.
      if (afterRelease) {
        const timer = window.setTimeout(() => {
          if (node.isConnected && !node.matches(":popover-open"))
            node.showPopover();
        }, 0);
        return () => clearTimeout(timer);
      }
      node.showPopover();
    } else if (!controlledOpen && node.matches(":popover-open"))
      node.hidePopover();
  }, [controlledOpen, afterRelease]);
  useLayoutEffect(() => {
    if (!open && !controlledOpen) return;
    const menu = panel.current;
    const button = trigger.current;
    if (!menu || !button || !menu.matches(":popover-open")) return;
    const place = () => {
      const anchor = button.getBoundingClientRect();
      if (placement === "beside" && !position) {
        // Keep the field next to the tool, even as the list filters or changes
        // folders. Leave enough room for one folder, then scroll longer lists.
        const gutter = 12;
        const right = anchor.right + gutter;
        const available = window.innerWidth - right - gutter;
        const beside = available >= Math.min(width, 244);
        const menuWidth = Math.min(
          width,
          beside ? available : window.innerWidth - 2 * gutter,
        );
        const top = Math.max(
          gutter,
          Math.min(anchor.top - 12, window.innerHeight - 480 - gutter),
        );
        menu.style.left = `${beside ? right : gutter}px`;
        menu.style.top = `${top}px`;
        menu.style.width = `${menuWidth}px`;
        menu.style.maxHeight = `${Math.min(536, window.innerHeight - top - gutter)}px`;
        return;
      }
      menu.style.width = `${Math.min(width, window.innerWidth - 24)}px`;
      menu.style.maxHeight = `${Math.max(120, window.innerHeight - 24)}px`;
      const bounds = menu.getBoundingClientRect();
      const x = position ? position.x : anchor.right - bounds.width;
      menu.style.left = `${Math.max(12, Math.min(x, window.innerWidth - bounds.width - 12))}px`;
      const y = Math.max(
        12,
        Math.min(
          (position?.y ?? anchor.bottom) + 8,
          window.innerHeight - bounds.height - 12,
        ),
      );
      menu.style.top = `${y}px`;
    };
    place();
    if (placement === "beside") menu.scrollTop = 0;
    menu
      .querySelector<HTMLElement>("[data-menu-autofocus]")
      ?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(menu);
    resize.observe(button);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, controlledOpen, width, placement, position?.x, position?.y]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="editor-menu-trigger"
        popoverTarget={id}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={onTrigger}
      >
        {icon}
        {!compact ? <span>{label}</span> : null}
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className={`editor-menu-panel ${panelClassName}`}
        role="region"
        aria-label={label}
        onToggle={(event) => {
          const shown = event.currentTarget.matches(":popover-open");
          setOpen(shown);
          onOpenChange?.(shown);
          if (shown) onOpen?.();
          else
            for (const folder of event.currentTarget.querySelectorAll<HTMLDetailsElement>(
              "[data-reset-folder]",
            ))
              folder.open = false;
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          onNavigate?.(event);
          event.stopPropagation();
        }}
      >
        {children(() => panel.current?.hidePopover())}
      </div>
    </>
  );
}
