import { useRef, useState, type PointerEvent } from "react";
import { Plus, Minus } from "lucide-react";
import type { EditorState } from "../channels/contracts";
import { Slider } from "../widgets";
import { canonical, errorText } from "../model";
import { clamp, type Design, type Point } from "./garden";

function point(x: number, z: number): Point {
  return {
    x: clamp(Math.round(x * 20) / 20, -4.4, 4.4),
    z: clamp(Math.round(z * 20) / 20, -3.4, 3.4),
  };
}
function position(e: PointerEvent<SVGSVGElement>) {
  const p = e.currentTarget.createSVGPoint();
  p.x = e.clientX;
  p.y = e.clientY;
  const matrix = e.currentTarget.getScreenCTM();
  if (!matrix) throw Error("좌표를 읽을 수 없습니다.");
  const out = p.matrixTransform(matrix.inverse());
  return { x: out.x, z: out.y };
}
export function LevelEditor({
  design: d,
  scene,
  disabled,
  save,
  report,
}: {
  design: Design;
  scene?: EditorState;
  disabled: boolean;
  save: (patch: Partial<Design>) => void;
  report: (s: string) => void;
}) {
  const [picked, select] = useState(0);
  const [pending, preview] = useState<Point>();
  const gesture = useRef<
    { id: number; index: number; offset: Point; original: string } | undefined
  >(undefined);
  const points = [d.start, d.enemy, ...d.fragments];
  const index = points[picked] ? picked : 0,
    selected = points[index];
  const names = [
    "루미",
    "메아리",
    ...d.fragments.map((_, i) => "별빛 " + (i + 1)),
  ];
  function run(fn: () => void) {
    try {
      if (!disabled) fn();
    } catch (error) {
      report(errorText(error));
    }
  }
  function move(i: number, next: Point) {
    if (canonical(points[i]) === canonical(next)) return;
    save(
      i === 0
        ? { start: next }
        : i === 1
          ? { enemy: next }
          : { fragments: d.fragments.map((p, n) => (n === i - 2 ? next : p)) },
    );
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (disabled || gesture.current || e.button !== 0) return;
    const where = position(e);
    const hit = points.findIndex(
      (p) => Math.hypot(p.x - where.x, p.z - where.z) < 0.43,
    );
    const i = hit < 0 ? index : hit;
    select(i);
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      index: i,
      id: e.pointerId,
      original: canonical(points),
      offset:
        hit < 0
          ? { x: 0, z: 0 }
          : { x: points[i].x - where.x, z: points[i].z - where.z },
    };
    if (hit < 0) preview(point(where.x, where.z));
  }
  const cancel = () => {
    gesture.current = undefined;
    preview(undefined);
  };
  function drag(e: PointerEvent<SVGSVGElement>, end = false) {
    const current = gesture.current;
    if (!current || current.id !== e.pointerId) return;
    if (disabled || current.original !== canonical(points)) {
      cancel();
      report("배치 중 원본이 변경되었습니다.");
      return;
    }
    const where = position(e);
    const next = point(where.x + current.offset.x, where.z + current.offset.z);
    if (!end) {
      preview(next);
      return;
    }
    cancel();
    run(() => move(current.index, next));
  }
  const keys = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const live =
    scene && ["playing", "paused", "ended"].includes(scene.state)
      ? scene
      : undefined;
  return (
    <fieldset className="garden-level" disabled={disabled}>
      <svg
        viewBox="-5 -4 10 8"
        className="garden-map"
        role="application"
        tabIndex={disabled ? -1 : 0}
        aria-label="레벨 배치"
        aria-description="점을 끌거나 선택 후 방향키로 이동, Shift로 넓게, Escape로 취소"
        data-editor-escape={pending ? "draft" : undefined}
        data-drag={!!pending}
        onPointerDown={begin}
        onPointerMove={(e) => drag(e)}
        onPointerUp={(e) => drag(e, true)}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(e) => {
          if (e.key === "Escape" && pending) {
            e.stopPropagation();
            cancel();
            return;
          }
          if (!Object.hasOwn(keys, e.key) || gesture.current || disabled)
            return;
          e.preventDefault();
          e.stopPropagation();
          const [x, z] = keys[e.key as keyof typeof keys],
            step = e.shiftKey ? 0.5 : 0.05;
          run(() =>
            move(index, point(selected.x + step * x, selected.z + step * z)),
          );
        }}
      >
        <rect
          x="-4.45"
          y="-3.45"
          width="8.9"
          height="6.9"
          rx=".68"
          stroke="#ddeafc"
          strokeWidth=".035"
          fill="none"
          opacity=".4"
        />
        {points.map((p, i) => {
          const { x, z } = i === index && pending ? pending : p;
          return (
            <g
              key={i}
              transform={"translate(" + x + " " + z + ")"}
              data-slot={i}
              data-x={x}
              data-z={z}
              data-current={i === index}
            >
              <title>{names[i]}</title>
              {i === index ? (
                <circle
                  r=".56"
                  fill="#ffffff1a"
                  stroke="#fff"
                  strokeWidth=".035"
                />
              ) : null}
              {i < 2 ? (
                <>
                  <circle r=".33" fill={i ? "#c89ff8" : "#6de7cb"} />
                  <circle r=".12" cy="-.04" fill="#233a56" />
                </>
              ) : (
                <path
                  d="M0 -.32Q.04 -.04 .27 0Q.04 .03 0 .32Q-.04 .04 -.27 0Q-.04 -.04 0 -.32"
                  fill="#ffde8e"
                  opacity={
                    live?.collected && live.collected & (1 << (i - 2))
                      ? 0.28
                      : 1
                  }
                />
              )}
            </g>
          );
        })}
        {[live?.keeper, live?.echo].map((unit, i) =>
          unit ? (
            <circle
              key={i}
              data-live={i}
              cx={unit.x}
              cy={unit.z}
              r=".21"
              strokeWidth=".055"
              stroke={i ? "#dcadff" : "#80f2d6"}
              fill="#fff"
            />
          ) : null,
        )}
      </svg>
      <div className="ade-row">
        <select
          aria-label="배치 대상"
          value={index}
          onChange={(e) => {
            cancel();
            select(Number(e.currentTarget.value));
          }}
        >
          {names.map((v, i) => (
            <option key={i} value={i}>
              {v}
            </option>
          ))}
        </select>
        <button
          aria-label="지점 추가"
          title="지점 추가"
          disabled={d.fragments.length >= 12}
          onClick={() =>
            run(() => {
              const next = Array.from({ length: 35 }, (_, i) => ({
                x: (i % 7) - 3,
                z: Math.floor(i / 7) - 2,
              })).find((p) =>
                points.every((q) => Math.hypot(p.x - q.x, p.z - q.z) > 0.7),
              )!;
              save({ fragments: [...d.fragments, next] });
              select(points.length);
            })
          }
        >
          <Plus size={15} />
        </button>
        <button
          aria-label="지점 삭제"
          title="지점 삭제"
          disabled={index < 2 || d.fragments.length <= 1}
          onClick={() =>
            run(() => {
              save({
                fragments: d.fragments.filter((_, i) => i !== index - 2),
              });
              select(0);
            })
          }
        >
          <Minus size={15} />
        </button>
      </div>
      {(["x", "z"] as const).map((axis) => (
        <Slider
          key={axis}
          label={axis}
          min={axis === "x" ? -4.4 : -3.4}
          max={axis === "x" ? 4.4 : 3.4}
          step={0.05}
          value={selected[axis]}
          onPreview={(v) =>
            preview(v === undefined ? undefined : { ...selected, [axis]: v })
          }
          onCommit={(v) => move(index, { ...selected, [axis]: v })}
          report={report}
        />
      ))}
    </fieldset>
  );
}
