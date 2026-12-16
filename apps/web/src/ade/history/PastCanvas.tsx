import { useMemo, useRef, useState } from "react";
import { Focus, Scan } from "lucide-react";
import type { CanvasObject } from "../../document";
import { ade, edges } from "../model";
import { literal } from "../agent/context";

type Box = { x: number; y: number; width: number; height: number };
function bounds(items: Box[]): Box {
  if (!items.length) return { x: 0, y: 0, width: 1, height: 1 };
  const x = Math.min(...items.map((o) => o.x)),
    y = Math.min(...items.map((o) => o.y));
  const width = Math.max(...items.map((o) => o.x + o.width)) - x,
    height = Math.max(...items.map((o) => o.y + o.height)) - y;
  const p = Math.max(14, Math.min(width, height) * 0.052);
  return { x: x - p, y: y - p, width: width + p * 2, height: height + p * 2 };
}
function summary(o: CanvasObject) {
  const data = ade(o);
  if (data)
    return String(
      data.goal ??
        data.formula ??
        data.hypothesis ??
        data.prompt ??
        data.description ??
        o.text,
    ).slice(0, 550);
  if (o.kind === "table") {
    try {
      return literal(o).slice(0, 550).replaceAll('"', "");
    } catch {
      return "";
    }
  }
  return o.text.slice(0, 550);
}
// Read-only projections. Opening a historical application must not restart its
// session, run embedded code or grant it a live data subscription.
export default function PastCanvas({
  objects,
  pick,
  selected,
}: {
  objects: CanvasObject[];
  selected: string;
  pick: (id: string) => void;
}) {
  const [area, view] = useState<Box>();
  const drag = useRef<{
    x: number;
    y: number;
    scale: number;
    box: Box;
    id: string;
    moving: boolean;
  } | null>(null);
  const items = useMemo(
    () =>
      objects.filter((o) => o.kind !== "connector").sort((a, b) => a.z - b.z),
    [objects],
  );
  const index = useMemo(() => new Map(items.map((o) => [o.id, o])), [items]);
  const all = useMemo(() => bounds(items), [items]),
    box = area ?? all;
  const focus = (id: string) => {
    const o = index.get(id);
    if (o) {
      pick(id);
      view(bounds([o]));
    }
  };
  function zoom(factor: number, px?: number, py?: number) {
    const f = Math.max(
      (0.008 * all.width) / box.width,
      Math.min((1.6 * all.width) / box.width, factor),
    );
    const x = px ?? box.x + box.width / 2,
      y = py ?? box.y + box.height / 2;
    view({
      x: x + (box.x - x) * f,
      y: y + (box.y - y) * f,
      width: box.width * f,
      height: box.height * f,
    });
  }
  if (!items.length) return null;
  return (
    <div className="ade-past-wrap" data-focused={!!area}>
      <svg
        role="group"
        tabIndex={0}
        className="ade-past"
        aria-label="과거 캔버스"
        viewBox={[box.x, box.y, box.width, box.height].join(" ")}
        onPointerDown={(e) => {
          const scale = e.currentTarget.getScreenCTM()?.a;
          if (!scale || e.button !== 0) return;
          const id =
            (e.target as Element).closest("g")?.getAttribute("data-id") ?? "";
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            scale,
            box,
            id,
            moving: false,
          };
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          if (!d.moving && Math.hypot(dx, dy) < 4) return;
          d.moving = true;
          view({
            ...d.box,
            x: d.box.x - dx / d.scale,
            y: d.box.y - dy / d.scale,
          });
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d?.moving && d?.id) pick(d.id);
          drag.current = null;
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (area) view(undefined);
          else focus(selected);
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.stopPropagation();
          const matrix = e.currentTarget.getScreenCTM();
          if (!matrix) return;
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
            matrix.inverse(),
          );
          zoom(
            Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.005))),
            p.x,
            p.y,
          );
        }}
        onKeyDown={(e) => {
          if (e.key === "Home" || e.key === "0") view(undefined);
          else if (e.key === "Enter") focus(selected);
          else if (e.key === "+" || e.key === "=") zoom(0.75);
          else if (e.key === "-") zoom(1.3);
          else if (
            ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
          ) {
            const sign = ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 1;
            const target =
              items[
                (items.findIndex((o) => o.id === selected) +
                  items.length +
                  sign) %
                  items.length
              ];
            if (area) focus(target.id);
            else pick(target.id);
          } else return;
          e.preventDefault();
        }}
      >
        {edges(objects).map((e) => {
          const a = index.get(e.from),
            b = index.get(e.to);
          return a && b ? (
            <line
              key={e.id}
              x1={a.x + a.width / 2}
              y1={a.y + a.height / 2}
              x2={b.x + b.width / 2}
              y2={b.y + b.height / 2}
              stroke="#9ba9bb"
              strokeWidth={1.25}
              vectorEffect="non-scaling-stroke"
            />
          ) : null;
        })}
        {items.map((o) => {
          const picked = selected === o.id,
            dense = o.width * 15 < box.width || o.height * 9 < box.height;
          const size = Math.min(
            o.height * 0.26,
            o.width * 0.072,
            dense ? 36 : 24,
          );
          const caption = summary(o)
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(
              0,
              Math.min(6, Math.max(0, Math.floor(o.height / size) - 3)),
            );
          return (
            <g
              key={o.id}
              data-id={o.id}
              data-picked={picked}
              transform={"translate(" + o.x + " " + o.y + ")"}
            >
              <rect
                x={0}
                y={0}
                width={o.width}
                height={o.height}
                rx={12}
                fill={picked ? "#edf3ff" : "#fff"}
                stroke={picked ? "#2559d6" : "#ccd5df"}
                strokeWidth={picked ? 1.8 : 1}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={size * 0.75}
                y={size * 1.65}
                fill="#202631"
                fontWeight={600}
                fontSize={size}
              >
                {o.title.slice(0, Math.max(3, Math.floor(o.width / size) - 2))}
              </text>
              {!dense &&
                caption.map((line, i) => (
                  <text
                    key={i}
                    x={size * 0.75}
                    y={size * (3 + i)}
                    fill="#445367"
                    fontSize={size * 0.67}
                  >
                    {line.slice(
                      0,
                      Math.floor((o.width - size * 2) / (size * 0.72)),
                    )}
                  </text>
                ))}
              <title>{o.title}</title>
            </g>
          );
        })}
      </svg>
      <button
        title={area ? "전체 보기" : "선택 영역 확대"}
        aria-label={area ? "과거 캔버스 전체 보기" : "과거 캔버스 선택 확대"}
        onClick={() => (area ? view(undefined) : focus(selected))}
      >
        {area ? <Scan size={15} /> : <Focus size={15} />}
      </button>
    </div>
  );
}
