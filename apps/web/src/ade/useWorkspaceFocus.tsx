import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { errorText } from "./model";
import {
  editorOwnsEscape,
  enterFocus,
  exitFocus,
  focused,
  needsWindow,
} from "./focus";

export function useWorkspaceFocus(
  active: boolean,
  editing: boolean,
  report: (error: string) => void,
  game = false,
  endNarrow?: () => void,
  endFocus?: () => void,
) {
  const [full, setFull] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const adapted = useRef(false),
    finish = useRef(endNarrow);
  finish.current = editing ? endNarrow : undefined;
  const wasFull = useRef(false);
  const finishFull = useRef(endFocus);
  finishFull.current = editing ? endFocus : undefined;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const change = () => {
      const expanded = focused(node);
      setFull(expanded);
      if (!expanded && adapted.current) {
        adapted.current = false;
        finish.current?.();
      } else if (!expanded && wasFull.current) finishFull.current?.();
      wasFull.current = expanded;
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        !focused(node) ||
        (e.key === "Escape" &&
          e.target instanceof Element &&
          e.target.closest(editorOwnsEscape))
      )
        return;
      if (
        e.key === "Escape" &&
        !e.isComposing &&
        !node.querySelector("dialog[open],[popover]:popover-open")
      ) {
        e.stopPropagation();
        e.preventDefault();
        void exitFocus(node, true).then(() =>
          node.focus({ preventScroll: true }),
        );
      } else if (e.key === "Tab" && node.matches(":popover-open")) {
        const stops = [
          ...node.querySelectorAll<HTMLElement>(
            'button,input,textarea,select,summary,a[href],iframe,[tabindex],[contenteditable="true"]',
          ),
        ].filter(
          (o) =>
            !o.matches(":disabled") &&
            !o.closest("[hidden],[inert]") &&
            (o.tabIndex >= 0 ||
              (o.isContentEditable && !o.hasAttribute("tabindex"))) &&
            o.getClientRects().length &&
            getComputedStyle(o).visibility === "visible",
        );
        if (!stops.length) {
          e.preventDefault();
          return;
        }
        const at = stops.indexOf(document.activeElement as HTMLElement);
        if (
          at < 0 ||
          (e.shiftKey && at === 0) ||
          (!e.shiftKey && at === stops.length - 1)
        ) {
          e.preventDefault();
          stops[e.shiftKey ? stops.length - 1 : 0].focus();
        }
      }
    };
    const double = (e: MouseEvent) => {
      if (focused(node) && game) {
        e.stopPropagation();
        void exitFocus(node);
      }
    };
    node.addEventListener("dblclick", double);
    node.addEventListener("toggle", change);
    document.addEventListener("fullscreenchange", change);
    if (editing) window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      node.removeEventListener("dblclick", double);
      node.removeEventListener("toggle", change);
      document.removeEventListener("fullscreenchange", change);
    };
  }, [game, editing]);
  // A wide form on a phone should retain its CSS pixel size. Only an
  // intentional edit can lift it into this window. Keep the canvas camera,
  // mounted controls and scroll position for the return trip.
  useEffect(() => {
    const node = ref.current;
    if (!node || !active || !editing || !finish.current || !node.showPopover)
      return;
    const surface = node.closest<HTMLElement>(".canvas-surface");
    const fit = () => {
      if (
        !finish.current ||
        focused(node) ||
        adapted.current ||
        !node.isConnected
      )
        return;
      const width = surface?.clientWidth ?? innerWidth,
        height = surface?.clientHeight ?? innerHeight;
      if (!needsWindow(width, height, node.offsetWidth, node.offsetHeight))
        return;
      adapted.current = true;
      void enterFocus(node, true).catch((e) => {
        adapted.current = false;
        report(errorText(e));
      });
    };
    fit();
    if (!surface) return;
    const observer = new ResizeObserver(fit);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [active, editing]);
  // The selection toolbar opens the popover in the same gesture that starts editing.
  // Rebinding keyboard handlers must not tear down that newly opened view.
  useEffect(() => {
    const node = ref.current;
    return () => {
      if (node && focused(node)) void exitFocus(node).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (full && (!active || !editing) && ref.current)
      void exitFocus(ref.current).catch(() => {});
  }, [full, active, editing]);

  const focusButton = (
    <button
      aria-label={full ? "전체 화면 나가기" : "전체 화면"}
      title={full ? "전체 화면 나가기" : "전체 화면"}
      onClick={() => {
        void (
          full ? exitFocus(ref.current!, true) : enterFocus(ref.current!)
        ).catch((e) => report(errorText(e)));
      }}
    >
      {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
    </button>
  );

  return { ref, full, focusButton };
}
