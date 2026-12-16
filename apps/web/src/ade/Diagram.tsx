import { motionReduced } from "../preferences";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  placement,
  related,
  type Arc,
  type Direction,
  type Vertex,
} from "./graphLayout";
import { canonical, errorText } from "./model";
import "./diagram.css";

export function Diagram({
  nodes,
  links,
  label,
  current,
  choose,
  direction = "LR",
  preview = false,
  route,
  outputs,
}: {
  nodes: Vertex[];
  links: Arc[];
  label: string;
  current?: string;
  choose?: (id: string) => void;
  direction?: Direction;
  preview?: boolean;
  route?: (from: string, to: string, slot: 0 | 1) => void;
  outputs?: ReadonlySet<string>;
}) {
  const scroll = useRef<HTMLDivElement>(null),
    marker = "ade-tip-" + useId().replace(/:/g, "");
  const [dense, fit] = useState(false);
  useEffect(() => {
    const el = scroll.current;
    if (!el || !route) return;
    const observer = new ResizeObserver(([entry]) =>
      fit(entry.contentRect.width < 518),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [!!route]);
  const layout = useMemo(() => {
    try {
      return placement(nodes, links, direction, dense);
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [canonical(nodes), canonical(links), direction, dense]);
  const [drag, move] = useState<{
    from: string;
    x: number;
    y: number;
    target?: string;
    slot: 0 | 1;
  }>();
  const relatedTo = related(links, current ?? "");
  const connected = (id: string) =>
    !current ||
    current === id ||
    relatedTo.before.has(id) ||
    relatedTo.after.has(id);
  const center = (node: HTMLElement) => {
    const box = scroll.current;
    if (!box) return;
    const matrix = new DOMMatrixReadOnly(node.style.transform);
    const x = matrix.m41 + node.offsetWidth / 2,
      y = matrix.m42 + node.offsetHeight / 2;
    const left =
      x < box.scrollLeft + 72 || x > box.scrollLeft + box.clientWidth - 72
        ? x - box.clientWidth / 2
        : box.scrollLeft;
    const top =
      y < box.scrollTop + 35 || y > box.scrollTop + box.clientHeight - 35
        ? y - box.clientHeight / 2
        : box.scrollTop;
    box.scrollTo({
      left,
      top,
      behavior: motionReduced() ? "instant" : "smooth",
    });
  };
  useEffect(() => {
    const match = scroll.current?.querySelector<HTMLElement>(
      '[aria-pressed="true"]',
    );
    if (match) center(match);
  }, [current, layout]);
  if ("error" in layout) return <small role="alert">{layout.error}</small>;
  if (!layout.nodes.length) return null;
  const start = drag && layout.nodes.find((n) => n.id === drag.from);
  const tip = drag && layout.nodes.find((n) => n.id === drag.target);
  function cursor(event: PointerEvent<HTMLSpanElement>, from: string) {
    const root = event.currentTarget.closest(".ade-diagram")!;
    const el = event.currentTarget.parentElement!;
    const box = el.getBoundingClientRect();
    const x = ((event.clientX - box.left) * el.offsetWidth) / box.width;
    const y = ((event.clientY - box.top) * el.offsetHeight) / box.height;
    const node = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-node-id]");
    const target =
      node && root.contains(node) ? node.dataset.nodeId : undefined;
    const where = node?.getBoundingClientRect();
    const slot: 0 | 1 =
      where && event.clientY > where.top + where.height / 2 ? 1 : 0;
    return { from, x, y, target, slot };
  }
  return (
    <div
      className="ade-diagram"
      ref={scroll}
      role="group"
      aria-label={label}
      data-preview={preview}
      data-dense={dense}
    >
      <div style={{ width: layout.width, height: layout.height }}>
        <svg width={layout.width} height={layout.height} aria-hidden="true">
          <defs>
            <marker
              id={marker}
              markerWidth="6"
              markerHeight="6"
              refX="5.5"
              refY="3"
              orient="auto"
            >
              <path d="M0,0L6,3L0,6Z" fill="context-stroke" />
            </marker>
          </defs>
          {layout.links.map((l, i) => (
            <g key={i}>
              <path
                d={l.curve}
                strokeWidth={1.4}
                stroke={
                  connected(l.from) && connected(l.to) && !!current
                    ? "#5680dd"
                    : "#b7c4d8"
                }
                markerEnd={"url(#" + marker + ")"}
                fill="none"
              />
              {l.label && l.mid ? (
                <text x={l.mid.x} y={l.mid.y - 6} textAnchor="middle">
                  {l.label}
                </text>
              ) : null}
            </g>
          ))}
          {start && drag ? (
            <path
              d={
                "M" +
                (start.x + start.width) +
                " " +
                (start.y + start.height / 2) +
                " Q" +
                (start.x + start.width + 48) +
                " " +
                (start.y + start.height / 2) +
                " " +
                drag.x +
                " " +
                drag.y
              }
              pointerEvents="none"
              fill="none"
              stroke="#2559d6"
              strokeWidth={2}
            />
          ) : null}
        </svg>
        {route
          ? layout.nodes.map((n) =>
              !outputs || outputs.has(n.id) ? (
                <span
                  key={n.id}
                  aria-hidden="true"
                  className="ade-route"
                  data-output={n.id}
                  data-chosen={n.id === current}
                  style={{
                    left: n.x + n.width - 9,
                    top: n.y + n.height / 2 - 9,
                  }}
                  onPointerDown={(event) => {
                    if (event.button || drag) return;
                    event.stopPropagation();
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    move(cursor(event, n.id));
                  }}
                  onPointerMove={(event) => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId))
                      move(cursor(event, n.id));
                  }}
                  onPointerCancel={() => move(undefined)}
                  onLostPointerCapture={() => move(undefined)}
                  onPointerUp={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId))
                      return;
                    const { target, slot } = cursor(event, n.id);
                    move(undefined);
                    if (target && target !== n.id) route(n.id, target, slot);
                  }}
                />
              ) : null,
            )
          : null}
        {layout.nodes.map((n, i) => {
          const body = (
            <>
              <span>{n.title}</span>
              {n.detail ? <small>{n.detail}</small> : null}
            </>
          );
          const style = {
            width: n.width,
            height: n.height,
            transform: "translate(" + n.x + "px," + n.y + "px)",
          };
          if (preview || !choose)
            return (
              <div key={n.id} className="ade-node" style={style}>
                {body}
              </div>
            );
          return (
            <button
              type="button"
              key={n.id}
              className="ade-node"
              style={style}
              title={[n.title, n.detail].filter(Boolean).join(" · ")}
              data-node-id={n.id}
              data-target={tip?.id === n.id ? drag?.slot : undefined}
              aria-label={n.title}
              aria-pressed={n.id === current}
              data-related={connected(n.id)}
              data-state={n.state}
              onClick={() => choose(n.id)}
              onKeyDown={(e) => {
                const forward = ["ArrowRight", "ArrowDown"].includes(e.key);
                if (
                  !forward &&
                  !["ArrowLeft", "ArrowUp", "Home", "End"].includes(e.key)
                )
                  return;
                e.preventDefault();
                e.stopPropagation();
                const at =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? nodes.length - 1
                      : (i + (forward ? 1 : -1) + nodes.length) % nodes.length;
                const node =
                  scroll.current?.querySelectorAll<HTMLButtonElement>(
                    "button.ade-node",
                  )[at];
                node?.focus({ preventScroll: true });
                choose(nodes[at].id);
              }}
            >
              {body}
            </button>
          );
        })}
      </div>
    </div>
  );
}
