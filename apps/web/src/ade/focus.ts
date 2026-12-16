import { motionReduced, watchMotion } from "../preferences";
import { hasDesktopPersonalStore } from "../personalStore";

// CodeMirror retains the attribute with an empty value when completion is closed.
export const editorOwnsEscape =
  '[data-editor-escape="menu"],[data-editor-escape="draft"]';

/** Keep the same DOM, editors and WebGL contexts when changing the workspace view.
 * Electron's window fullscreen and our in-window focus mode have separate lifetimes. */
export function focused(element: HTMLElement) {
  return (
    document.fullscreenElement === element || element.matches(":popover-open")
  );
}
export function needsWindow(
  width: number,
  height: number,
  w: number,
  h: number,
) {
  return (
    width > 0 &&
    height > 0 &&
    ((width <= 640 && width - 100 < w * 0.8) ||
      (height <= 470 && height - 112 < h * 0.8))
  );
}
const transitions = new WeakMap<HTMLElement, Animation>();
function focusMotion(element: HTMLElement, rect: DOMRect, closing = false) {
  transitions.get(element)?.cancel();
  if (
    !element.animate ||
    motionReduced() ||
    !rect.width ||
    !rect.height ||
    document.hidden
  )
    return;
  const dest = element.getBoundingClientRect();
  if (
    !dest.width ||
    !dest.height ||
    (rect.width >= dest.width * 0.96 && rect.height >= dest.height * 0.96)
  )
    return;
  const dx = rect.x + rect.width / 2 - dest.x - dest.width / 2,
    dy = rect.y + rect.height / 2 - dest.y - dest.height / 2;
  const scale = Math.min(
    1,
    Math.max(0.12, rect.width / dest.width, rect.height / dest.height),
  );
  const x = Math.max(0, (dest.width - rect.width / scale) / 2);
  const y = Math.max(0, (dest.height - rect.height / scale) / 2);
  const small = {
    transform: "translate(" + dx + "px," + dy + "px) scale(" + scale + ")",
    clipPath: "inset(" + y + "px " + x + "px round 12px)",
    opacity: 0.64,
  };
  const full = {
    transform: "translate(0,0) scale(1)",
    clipPath: "inset(0px 0px round 0px)",
    opacity: 1,
  };
  const animation = element.animate(closing ? [full, small] : [small, full], {
    duration: closing ? 165 : 230,
    easing: closing
      ? "cubic-bezier(.45,0,.75,.3)"
      : "cubic-bezier(.18,.85,.24,1)",
  });
  transitions.set(element, animation);
  const stop = () => animation.cancel();
  const unwatch = watchMotion(stop);
  if (!closing) element.addEventListener("pointerdown", stop, true);
  function cleanup() {
    unwatch();
    element.removeEventListener("pointerdown", stop, true);
    if (transitions.get(element) === animation) transitions.delete(element);
  }
  return animation.finished.then(cleanup, cleanup);
}
export async function exitFocus(element: HTMLElement, animate = false) {
  const dest = element.closest(".canvas-object")?.getBoundingClientRect();
  if (animate && dest && element.matches(":popover-open"))
    await focusMotion(element, dest, true);
  else transitions.get(element)?.cancel();
  if (document.fullscreenElement === element) await document.exitFullscreen();
  if (element.matches(":popover-open")) element.hidePopover();
  element.removeAttribute("popover");
}
export async function enterFocus(element: HTMLElement, inWindow = false) {
  if (focused(element)) return;
  const origin = element.getBoundingClientRect();
  if (!inWindow && !hasDesktopPersonalStore() && document.fullscreenEnabled) {
    try {
      await element.requestFullscreen();
      element
        .querySelector<HTMLElement>(".garden-screen")
        ?.focus({ preventScroll: true });
      return;
    } catch {
      /* A browser may restrict native fullscreen for an embedded client. */
    }
  }
  if (typeof element.showPopover !== "function")
    throw Error("이 창에서 전체 화면을 열 수 없습니다.");
  element.setAttribute("popover", "manual");
  try {
    element.showPopover();
    void focusMotion(element, origin);
  } catch (reason) {
    element.removeAttribute("popover");
    throw reason;
  }
  requestAnimationFrame(() => {
    // The card's initial focus routine waits for the actual editor in the
    // adaptive view. Do not replace it with focus on the popover shell.
    if (inWindow || !element.isConnected || !focused(element)) return;
    (
      element.querySelector<HTMLElement>(
        ".garden-screen,[data-ade-autofocus]",
      ) ?? element
    ).focus({ preventScroll: true });
  });
}

/** A tool can finish loading later than the frame that opened its card.
 * Limit follow-up focus to this visit, and never reclaim focus after a click
 * or Tab has taken the user somewhere else. */
export function focusTool(body: HTMLElement) {
  const shell = () => body.querySelector<HTMLElement>(".ade") ?? body;
  const waiting = () =>
    !body.querySelector(".ade-panel:not([hidden]) > *") ||
    body.querySelector("[data-ade-loading]");
  const focus = () => {
    const visible = (query: string) =>
      [...body.querySelectorAll<HTMLElement>(query)].find(
        (el) =>
          !el.matches(":disabled") &&
          !el.closest("[inert],[hidden]") &&
          el.getClientRects().length > 0,
      );
    const first =
      visible(
        "[data-ade-autofocus],[data-ade-inline] > .editor-menu-trigger,.ade-doc-text[data-direct=true] .cm-content",
      ) ??
      visible(
        '.cm-content,[contenteditable="true"],textarea,input:not([type=checkbox],[type=hidden],[type=file]),select',
      );
    (first ?? shell()).focus({ preventScroll: true });
  };
  if (!waiting()) {
    focus();
    return;
  }
  shell().focus({ preventScroll: true });
  const observer = new MutationObserver(() => {
    if (document.activeElement !== body && document.activeElement !== shell()) {
      observer.disconnect();
      return;
    }
    if (waiting()) return;
    observer.disconnect();
    focus();
  });
  observer.observe(body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });
  return () => observer.disconnect();
}
