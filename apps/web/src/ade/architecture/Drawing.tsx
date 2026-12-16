import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import {
  area,
  partitions,
  shift,
  walls,
  type Plan,
  type Partition,
  type Wall,
} from "./plan";
import { errorText } from "../model";

type Props = {
  plan: Plan;
  basis?: Plan;
  selected?: string;
  choose?: (id: string) => void;
  compact?: boolean;
  preview?: (next?: Plan) => void;
  save?: (next: Plan) => void;
  report?: (error: string) => void;
};
type Drag = {
  id: number;
  source: Plan;
  part: Partition;
  offset: number;
  inverse: DOMMatrix;
  clear: () => void;
  next?: Plan;
};
const length = (n: number) => (n / 10).toFixed(1);
const meters = (value: number) => Number(value.toFixed(2)) + " m²";
const ink = "#374353";
function Segment({ wall: s }: { wall: Wall }) {
  const t = s.adjacent ? 1.1 : 1.65;
  const half = s.span / 2,
    mid = (s.from + s.to) / 2,
    start = mid - half,
    end = mid + half;
  const transform =
    s.axis === "x"
      ? "translate(" + s.at + " 0) rotate(90)"
      : "translate(0 " + s.at + ")";
  const sign = s.axis === "z" && s.at > 0 && !s.adjacent ? -1 : 1;
  return (
    <g transform={transform} fill="none">
      <path
        d={"M" + s.from + " 0H" + start + " M" + end + " 0H" + s.to}
        stroke={ink}
        strokeWidth={t}
        strokeLinecap="square"
      />
      {s.opening === "door" ? (
        <g
          transform={"translate(" + start + " 0) scale(1 " + sign + ")"}
          stroke="#8490a1"
          strokeWidth=".24"
        >
          <path d={"M0 0V" + s.span} strokeWidth=".52" stroke={ink} />
          <path
            d={
              "M0 " +
              s.span +
              "A" +
              s.span +
              " " +
              s.span +
              " 0 0 0 " +
              s.span +
              " 0"
            }
          />
        </g>
      ) : s.opening === "window" ? (
        <g stroke="#668fac" strokeWidth=".27">
          <path
            d={
              "M" +
              start +
              " -.43H" +
              end +
              "M" +
              start +
              " .43H" +
              end +
              "M" +
              mid +
              " -.65V.65"
            }
          />
        </g>
      ) : null}
    </g>
  );
}
function Dimension({
  extent,
  transform,
  size,
}: {
  extent: number;
  transform?: string;
  size: number;
}) {
  return (
    <g transform={transform} fill="#637389" textAnchor="middle">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth={0.12 * size}
        d={
          "M0 " +
          -2.7 * size +
          "V" +
          -6 * size +
          " M" +
          extent +
          " " +
          -2.7 * size +
          "V" +
          -6 * size +
          " M0 " +
          -4.5 * size +
          "H" +
          extent
        }
      />
      <rect
        x={extent / 2 - 6 * size}
        y={-6.6 * size}
        width={12 * size}
        height={4 * size}
        fill="white"
      />
      <text x={extent / 2} y={-3.7 * size} fontSize={2.45 * size}>
        {length(extent)} m
      </text>
    </g>
  );
}
const cut = (value: string, n: number) =>
  Array.from(value).length > n
    ? Array.from(value)
        .slice(0, n - 1)
        .join("") + "…"
    : value;

export default function Drawing({
  plan,
  selected,
  choose,
  preview,
  save,
  report,
  compact,
  basis = plan,
}: Props) {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const cancel = useRef<() => void>(() => {});
  const [active, show] = useState(false);
  const live = !!preview && !!save;
  function stop(commit = false) {
    const old = drag.current;
    if (!old) return;
    drag.current = undefined;
    show(false);
    if (commit && old.next) save?.(old.next);
    old.clear();
    if (svg.current?.hasPointerCapture(old.id))
      svg.current.releasePointerCapture(old.id);
  }
  cancel.current = () => stop();
  useEffect(() => {
    const abort = () => cancel.current();
    window.addEventListener("blur", abort);
    return () => {
      window.removeEventListener("blur", abort);
      abort();
    };
  }, []);
  useEffect(() => {
    if (!live) cancel.current();
  }, [live]);
  function position(e: PointerEvent, part: Partition, inverse: DOMMatrix) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse);
    return part.axis === "x" ? p.x : p.y;
  }
  function begin(e: PointerEvent<SVGRectElement>, part: Partition) {
    if (!live || !e.isPrimary || e.button !== 0 || drag.current || !svg.current)
      return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.focus({ preventScroll: true });
      // Use one coordinate frame for the entire gesture, including when
      // selection controls or incoming model previews change the layout.
      const inverse = svg.current.getScreenCTM()?.inverse();
      if (!inverse) throw Error("도면 위치를 다시 확인하세요.");
      drag.current = {
        id: e.pointerId,
        source: plan,
        part,
        inverse,
        offset: position(e, part, inverse) - part.at,
        clear: () => preview?.(),
      };
      svg.current.setPointerCapture(e.pointerId);
      report?.("");
      show(true);
    } catch (error) {
      stop();
      report?.(errorText(error));
    }
  }
  function move(e: PointerEvent) {
    const a = drag.current;
    if (!a || a.id !== e.pointerId) return;
    if (!live) {
      stop();
      return;
    }
    try {
      const plan = shift(
        a.source,
        a.part,
        position(e, a.part, a.inverse) - a.offset,
      );
      a.next = plan;
      preview?.(plan);
      report?.("");
    } catch (error) {
      stop();
      report?.(errorText(error));
    }
  }
  const width = Math.max(plan.widthDm, basis.widthDm),
    depth = Math.max(plan.depthDm, basis.depthDm);
  const size = Math.max(width / 96, depth / 72);
  const inset = (compact ? 3 : 9) * size;
  return (
    <svg
      ref={svg}
      className="ade-floor-drawing"
      role={live ? "group" : "img"}
      aria-label="평면도"
      aria-description={
        live
          ? undefined
          : plan.rooms.map((r) => r.name + " " + meters(area(r))).join(", ")
      }
      data-editor-escape={active ? "draft" : undefined}
      viewBox={[-inset, -inset, width + inset * 2, depth + inset * 2].join(" ")}
      xmlns="http://www.w3.org/2000/svg"
      fontFamily="system-ui, sans-serif"
      onKeyDown={(e) => {
        if (e.key === "Escape" && drag.current) {
          e.stopPropagation();
          e.preventDefault();
          stop();
        }
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        if (drag.current?.id === e.pointerId) {
          move(e);
          stop(true);
        }
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId === drag.current?.id) stop();
      }}
      onPointerCancel={() => stop()}
    >
      {!compact ? (
        <>
          <Dimension size={size} extent={plan.widthDm} />
          <Dimension
            size={size}
            extent={plan.depthDm}
            transform={"translate(0 " + plan.depthDm + ") rotate(-90)"}
          />
        </>
      ) : null}
      {plan.rooms.map((r, i) => {
        const w = r.x1 - r.x0,
          d = r.z1 - r.z0,
          x = (r.x0 + r.x1) / 2,
          z = (r.z0 + r.z1) / 2;
        const f = Math.min(size * (compact ? 4.85 : 3.35), d / 4, w / 3.4);
        const label = cut(r.name, Math.max(2, Math.floor((w - 2) / f)));
        return (
          <g key={r.id}>
            <rect
              x={r.x0}
              y={r.z0}
              width={w}
              height={d}
              fill={
                selected === r.id
                  ? "#e6efff"
                  : ["#faf8f3", "#f2f6f8", "#f4f7f4", "#f9f6f2"][i % 4]
              }
              tabIndex={choose ? 0 : undefined}
              role={choose ? "button" : live ? "img" : undefined}
              aria-pressed={choose ? selected === r.id : undefined}
              aria-label={live ? r.name + " " + meters(area(r)) : undefined}
              onClick={() => choose?.(r.id)}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  choose?.(r.id);
                }
              }}
            />
            <clipPath id={id + "-room-" + i}>
              <rect
                x={r.x0 + 0.6}
                y={r.z0 + 0.6}
                width={w - 1.2}
                height={d - 1.2}
              />
            </clipPath>
            <g
              aria-hidden="true"
              pointerEvents="none"
              textAnchor="middle"
              clipPath={"url(#" + id + "-room-" + i + ")"}
            >
              <text
                x={x}
                y={z + (compact ? 0.35 : -0.18) * f}
                fontSize={f}
                fontWeight="550"
                fill={selected === r.id ? "#2559d6" : ink}
              >
                {label}
              </text>
              {!compact ? (
                <text
                  x={x}
                  y={z + f * 1.01}
                  fontSize={Math.min(f * 0.78, w / 5.9)}
                  fill="#5b6c80"
                >
                  {meters(area(r))}
                </text>
              ) : null}
            </g>
          </g>
        );
      })}
      <g pointerEvents="none">
        {walls(plan).map((wall, i) => (
          <Segment key={i} wall={wall} />
        ))}
      </g>
      {live
        ? partitions(plan).map((part, i) => {
            const vertical = part.axis === "x";
            const a = vertical ? "세로" : "가로";
            const hit = 5 * size;
            return (
              <rect
                data-floor-handle=""
                data-ade-inline
                key={i}
                tabIndex={choose ? 0 : -1}
                role="slider"
                data-axis={part.axis}
                x={vertical ? part.at - hit / 2 : part.from}
                y={vertical ? part.from : part.at - hit / 2}
                width={vertical ? hit : part.to - part.from}
                height={vertical ? part.to - part.from : hit}
                rx={0.7 * size}
                fill="transparent"
                aria-label={a + " 벽 " + (i + 1)}
                aria-orientation={vertical ? "horizontal" : "vertical"}
                aria-valuemin={part.min / 10}
                aria-valuemax={part.max / 10}
                aria-valuenow={part.at / 10}
                aria-valuetext={length(part.at) + " m"}
                onPointerDown={(e) => begin(e, part)}
                onKeyDown={(e) => {
                  if (e.ctrlKey || e.metaKey || e.altKey || drag.current)
                    return;
                  const step = e.shiftKey ? 5 : 1;
                  const next: Record<string, number> = {
                    Home: part.min,
                    End: part.max,
                    ArrowUp: part.at - step,
                    ArrowLeft: part.at - step,
                    ArrowDown: part.at + step,
                    ArrowRight: part.at + step,
                  };
                  if (!Object.hasOwn(next, e.key)) return;
                  e.preventDefault();
                  try {
                    save(shift(plan, part, next[e.key]));
                  } catch (error) {
                    report?.(errorText(error));
                  }
                }}
              />
            );
          })
        : null}
    </svg>
  );
}
