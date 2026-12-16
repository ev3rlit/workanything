import { useEffect, useState, useRef, type PointerEvent } from "react";
import type { CanvasObject } from "../../document";
import { isLiveSurface } from "../live/visibility";

export function canWire(o: CanvasObject) {
  return (
    o.kind === "ade" ||
    ["table", "request", "database"].includes(o.kind) ||
    (o.kind === "html" && !o.data.localFileId) ||
    o.kind.startsWith("plugin:")
  );
}
export function needsGrip(o: CanvasObject) {
  return (
    canWire(o) ||
    isLiveSurface(o.kind) ||
    [
      "code",
      "markdown",
      "ui-design",
      "ui-screen",
      "ide-project",
      "ide-view",
    ].includes(o.kind)
  );
}

// Give a pointer crossing the short gap from a node to its wire time to
// reach it. Touch uses selection and must not leave a sticky hover state.
export function useWireHover(active: boolean) {
  const [id, show] = useState<string>();
  const current = useRef<string | undefined>(undefined);
  const pending = useRef<number | undefined>(undefined);
  function leave() {
    clearTimeout(pending.current);
    pending.current = undefined;
    current.current = undefined;
    show(undefined);
  }
  useEffect(() => {
    if (!active) leave();
    window.addEventListener("blur", leave);
    return () => {
      clearTimeout(pending.current);
      window.removeEventListener("blur", leave);
    };
  }, [active]);
  function over(e: PointerEvent) {
    if (!active || e.pointerType === "touch") return;
    const target = e.target as Element;
    const next =
      target.closest<HTMLElement>("[data-object-id]")?.dataset.objectId ??
      target.closest<HTMLElement>("[data-plug-owner]")?.dataset.plugOwner;
    if (next) {
      clearTimeout(pending.current);
      pending.current = undefined;
      if (next !== current.current) {
        current.current = next;
        show(next);
      }
    } else if (current.current && !pending.current)
      pending.current = window.setTimeout(leave, 150);
  }
  return { id: active ? id : undefined, over, leave };
}
