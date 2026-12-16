import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { placeSelectionTools, type FloatingRect } from "./floatingGeometry";

type Bounds = { left: number; top: number; right: number; bottom: number };
export default function SelectionToolbar({
  bounds,
  width,
  height,
  children,
  beside,
  avoid,
  label = "선택 오브젝트 도구",
}: {
  bounds: Bounds;
  width: number;
  height: number;
  children: ReactNode;
  beside?: boolean;
  avoid?: FloatingRect[];
  label?: string;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 320, height: 44 });
  const [obstacles, setObstacles] = useState<FloatingRect[]>([]);
  useLayoutEffect(() => {
    const node = toolbar.current;
    if (!node) return;
    const controls = Array.from(
      node
        .closest(".canvas-workspace")
        ?.querySelectorAll(".canvas-toolbar,.zoom-controls") ?? [],
    );
    const restore = node
      .closest(".dock-workspace")
      ?.querySelector(".dock-restore-tools");
    if (restore) controls.push(restore);
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setSize((old) =>
        old.width === rect.width && old.height === rect.height
          ? old
          : { width: rect.width, height: rect.height },
      );
      const canvas = node.parentElement?.getBoundingClientRect();
      if (canvas) {
        const next = controls
          .filter((control) => control.getClientRects().length)
          .map((control) => {
            const bounds = control.getBoundingClientRect();
            return {
              left: bounds.left - canvas.left,
              top: bounds.top - canvas.top,
              right: bounds.right - canvas.left,
              bottom: bounds.bottom - canvas.top,
            };
          });
        setObstacles((old) =>
          JSON.stringify(old) === JSON.stringify(next) ? old : next,
        );
      }
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    controls.forEach((control) => resize.observe(control));
    return () => resize.disconnect();
  }, [width, height]);
  const { left, top } = placeSelectionTools(
    bounds,
    size,
    { width, height },
    avoid ? [...obstacles, ...avoid] : obstacles,
    beside,
  );
  return (
    <div
      ref={toolbar}
      className="selection-actions canvas-context-toolbar"
      role="toolbar"
      aria-label={label}
      style={{ left, top, maxWidth: Math.max(0, width - 16) }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}
