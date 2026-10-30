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
  onTrigger,
  open: controlledOpen,
  onOpenChange,
  width = 300,
  panelClassName = "",
  children,
}: {
  label: string;
  icon: ReactNode;
  compact?: boolean;
  onOpen?: () => void;
  onTrigger?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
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
    if (controlledOpen && !node.matches(":popover-open")) node.showPopover();
    else if (!controlledOpen && node.matches(":popover-open"))
      node.hidePopover();
  }, [controlledOpen]);
  useLayoutEffect(() => {
    if (!open) return;
    const menu = panel.current;
    const button = trigger.current;
    if (!menu || !button) return;
    const place = () => {
      const anchor = button.getBoundingClientRect();
      menu.style.width = `${Math.min(width, window.innerWidth - 24)}px`;
      menu.style.maxHeight = `${Math.max(120, window.innerHeight - 24)}px`;
      const bounds = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(12, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 12))}px`;
      menu.style.top = `${Math.max(12, Math.min(anchor.bottom + 8, window.innerHeight - bounds.height - 12))}px`;
    };
    place();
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
  }, [open, width]);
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
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {children(() => panel.current?.hidePopover())}
      </div>
    </>
  );
}
