import { motionReduced } from "../../preferences";
import { useCallback, useLayoutEffect, useRef } from "react";
import type { Point } from "./editLink";

type Viewport = {
  width: number;
  height: number;
  origin: Point;
  moveOrigin: (point: Point) => void;
};

// CSS pixels per second. Keep a quiet center even in a split or narrow pane.
// Pressure grows gradually. A corner must not pan faster than a straight edge.
export function edgeVelocity(point: Point, width: number, height: number) {
  if (point.x < 0 || point.x > width || point.y < 0 || point.y > height) return;
  const pressure = (coordinate: number, extent: number) => {
    const margin = Math.min(48, extent * 0.14);
    if (margin <= 0) return 0;
    const distance = Math.min(coordinate, extent - coordinate);
    const value = Math.max(0, 1 - distance / margin);
    return (coordinate < extent / 2 ? 1 : -1) * value * value;
  };
  const x = pressure(point.x, width);
  const y = pressure(point.y, height);
  if (!x && !y) return;
  const speed = 660 / Math.max(1, Math.hypot(x, y));
  return { x: x * speed, y: y * speed };
}

export function useEdgePan(
  { width, height, origin, moveOrigin }: Viewport,
  point?: Point,
) {
  const velocity = point && edgeVelocity(point, width, height);
  const active = !!velocity;
  const state = useRef({ velocity, origin });
  const home = useRef<Point | null>(null);
  const frame = useRef(0);
  useLayoutEffect(() => {
    state.current = { velocity, origin };
  });
  // Accept only when the document operation succeeds. Dismissing a later
  // port or creation picker should return to the same place as Escape.
  const accept = useCallback(() => {
    cancelAnimationFrame(frame.current);
    home.current = null;
  }, []);
  const cancel = useCallback(() => {
    if (home.current) moveOrigin(home.current);
    accept();
  }, [moveOrigin, accept]);
  useLayoutEffect(() => cancel, [cancel]);
  useLayoutEffect(() => {
    if (!active) return;
    let last = performance.now() + 145;
    const step = (now: number) => {
      const { origin, velocity } = state.current;
      if (!velocity) return;
      if (now > last) {
        const dt =
          (Math.min(now - last, 34) / 1000) * (motionReduced() ? 0.55 : 1);
        last = now;
        home.current ??= origin;
        moveOrigin({
          x: origin.x + velocity.x * dt,
          y: origin.y + velocity.y * dt,
        });
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [active, moveOrigin]);
  return { accept, cancel };
}
