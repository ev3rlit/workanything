import { useId, useState, type PointerEvent } from "react";
import { fmt, type Point, type Triangle, triangleStats } from "./experiments";
const palette = [
  "#2559d6",
  "#008879",
  "#bc6e16",
  "#8f51b6",
  "#da5268",
  "#147c9e",
];
function ticks(min: number, max: number, count: number) {
  const raw = (max - min) / count;
  if (!Number.isFinite(raw) || raw <= 0) return [];
  const step = 10 ** Math.floor(Math.log10(raw));
  const scale = raw / step;
  const spacing = step * (scale < 1.4 ? 1 : scale < 3 ? 2 : scale < 7 ? 5 : 10);
  const start = Math.ceil(min / spacing) * spacing;
  return Array.from(
    { length: count * 2 + 2 },
    (_, i) => start + spacing * i,
  ).filter((n) => n <= max && Number.isFinite(n));
}
const bound = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
const width = 540,
  height = 254;
function coords(node: SVGSVGElement, x: number, y: number) {
  const inverse = node.getScreenCTM()?.inverse();
  if (!inverse) return;
  const p = new DOMPoint(x, y).matrixTransform(inverse);
  return [p.x, p.y] as Point;
}
export function Plot({
  series,
  x,
  interactive = true,
  label = "함수 그래프",
  marks = true,
}: {
  series: { y: number[]; label?: string }[];
  x: number[];
  interactive?: boolean;
  label?: string;
  marks?: boolean;
}) {
  const [cursor, move] = useState<number>();
  const gradient = useId();
  if (
    !series.length ||
    !x.length ||
    series.some((s) => s.y.length !== x.length)
  )
    return null;
  let left = Math.min(...x),
    right = Math.max(...x);
  if (left === right) {
    left--;
    right++;
  }
  const floor = Math.min(...series.map((s) => Math.min(...s.y))),
    ceil = Math.max(...series.map((s) => Math.max(...s.y)));
  const extra = (ceil - floor || Math.abs(ceil) || 1) * 0.12;
  const low = floor - extra,
    high = ceil + extra;
  if (!Number.isFinite(high - low) || !Number.isFinite(right - left))
    return <p role="alert">표시 범위를 줄여 주세요.</p>;
  const px = (v: number) => 43 + ((v - left) / (right - left)) * 482;
  const py = (v: number) => 10 + ((high - v) / (high - low)) * 214;
  const index =
    cursor === undefined ? undefined : Math.min(x.length - 1, cursor);
  return (
    <div className="math-plot">
      <svg
        viewBox={"0 0 " + width + " " + height}
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? "slider" : "img"}
        aria-label={label}
        aria-valuemin={interactive ? 1 : undefined}
        aria-valuemax={interactive ? x.length : undefined}
        aria-valuenow={interactive ? (index ?? 0) + 1 : undefined}
        aria-valuetext={
          interactive
            ? "x " + fmt(x[index ?? 0]) + " · y " + fmt(series[0].y[index ?? 0])
            : undefined
        }
        onPointerMove={(e) => {
          if (!interactive) return;
          const point = coords(e.currentTarget, e.clientX, e.clientY);
          if (!point) return;
          let match = 0;
          for (let i = 1; i < x.length; i++)
            if (
              Math.abs(px(x[i]) - point[0]) < Math.abs(px(x[match]) - point[0])
            )
              match = i;
          move(match);
        }}
        onPointerLeave={() => move(undefined)}
        onFocus={() => interactive && move(cursor ?? Math.floor(x.length / 2))}
        onBlur={() => move(undefined)}
        onKeyDown={(e) => {
          if (!interactive) return;
          const delta = e.shiftKey ? 10 : 1;
          const next = (
            {
              ArrowRight: (cursor ?? 0) + delta,
              ArrowLeft: (cursor ?? 0) - delta,
              Home: 0,
              End: x.length - 1,
            } as Record<string, number>
          )[e.key];
          if (typeof next !== "number") return;
          e.preventDefault();
          move(bound(next, 0, x.length - 1));
        }}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor={palette[0]} stopOpacity=".10" />
            <stop offset="100%" stopColor={palette[0]} stopOpacity=".005" />
          </linearGradient>
        </defs>
        {marks &&
          ticks(left, right, 8).map((v, i) => (
            <g key={i}>
              <path
                className={Math.abs(v) < 1e-12 ? "axis" : "grid"}
                d={"M" + px(v) + " 10V224"}
              />
              <text x={px(v)} y={243} textAnchor="middle">
                {fmt(v)}
              </text>
            </g>
          ))}
        {marks &&
          ticks(low, high, 6).map((v, i) => (
            <g key={i}>
              <path
                className={Math.abs(v) < 1e-12 ? "axis" : "grid"}
                d={"M43 " + py(v) + "H525"}
              />
              <text x={36} y={py(v) + 4} textAnchor="end">
                {fmt(v)}
              </text>
            </g>
          ))}
        {series.map(({ y, label }, i) => {
          const d = y
            .map(
              (v, j) =>
                (j ? "L" : "M") + px(x[j]).toFixed(2) + " " + py(v).toFixed(2),
            )
            .join("");
          return (
            <g key={i}>
              {series.length === 1 ? (
                <path
                  d={d + "L" + px(x.at(-1)!) + " 224L" + px(x[0]) + " 224Z"}
                  fill={"url(#" + gradient + ")"}
                />
              ) : null}
              <path
                className="math-trace"
                d={d}
                stroke={palette[i % palette.length]}
                strokeWidth={series.length === 1 ? 2.4 : 1.7}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                fill="none"
              >
                <title>{label}</title>
              </path>
              {index !== undefined ? (
                <circle
                  r={4}
                  cx={px(x[index])}
                  cy={py(y[index])}
                  stroke="white"
                  strokeWidth={1.6}
                  fill={palette[i % palette.length]}
                />
              ) : null}
            </g>
          );
        })}
        {index !== undefined ? (
          <path
            d={"M" + px(x[index]) + " 12V224"}
            stroke="currentColor"
            opacity=".38"
            strokeDasharray="2 4"
          />
        ) : null}
      </svg>
      {index !== undefined ? (
        <output>
          ({fmt(x[index])}, {fmt(series[0].y[index])})
        </output>
      ) : null}
    </div>
  );
}
export function Geometry({
  value,
  save,
  disabled,
  preview = false,
}: {
  value: Triangle;
  save: (p: Triangle) => void;
  disabled: boolean;
  preview?: boolean;
}) {
  const [scratch, draw] = useState<{
    point: number;
    value: Triangle;
    save: typeof save;
  }>();
  const points = scratch?.value ?? value;
  const stats = triangleStats(points);
  const px = (x: number) => 270 + x * 40,
    py = (y: number) => 150 - y * 40;
  const map = ([x, y]: Point) => px(x) + "," + py(y);
  const replace = (i: number, x: number, y: number) =>
    points.map((p, k) =>
      i === k
        ? [
            bound(Math.round(x * 10) / 10, -6, 6),
            bound(Math.round(y * 10) / 10, -3, 3),
          ]
        : p,
    ) as Triangle;
  function update(e: PointerEvent<SVGCircleElement>, done = false) {
    if (!scratch || disabled) return;
    const p = coords(e.currentTarget.ownerSVGElement!, e.clientX, e.clientY);
    if (!p) return;
    const next = replace(scratch.point, (p[0] - 270) / 40, (150 - p[1]) / 40);
    if (done) {
      draw(undefined);
      scratch.save(next);
    } else draw({ ...scratch, value: next });
  }
  const pattern = useId();
  return (
    <div className="math-geometry">
      <svg viewBox="0 0 540 300" role="group" aria-label="삼각형과 무게중심">
        <defs>
          <pattern
            id={pattern}
            x="30"
            y="30"
            width="40"
            height="40"
            patternUnits="userSpaceOnUse"
          >
            <circle r="1" cx="0" cy="0" fill="#b4c2d8" />
          </pattern>
        </defs>
        <rect width="540" height="300" fill={"url(#" + pattern + ")"} />
        <path d="M270 0V300 M10 150H530" stroke="#d5dde9" />
        <polygon
          points={points.map(map).join(" ")}
          fill="#2559d615"
          stroke="#2559d6"
          strokeWidth="2"
        />
        {points.map((point, k) => {
          const letter = "ABC"[k];
          return (
            <g key={k}>
              <path
                d={"M" + map(point) + "L" + map(stats.center)}
                stroke="#4271d6"
                strokeDasharray="3 5"
              />
              <circle
                fill="#2559d6"
                cx={px(point[0])}
                cy={py(point[1])}
                r="6"
              />
              <text x={px(point[0]) + 10} y={py(point[1]) - 10}>
                {letter}
              </text>
              <circle
                role="button"
                aria-label={letter + "점"}
                aria-description={point.join(", ")}
                tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled}
                r="15"
                cx={px(point[0])}
                cy={py(point[1])}
                className="math-handle"
                fill="transparent"
                onPointerDown={(e) => {
                  if (!disabled && e.button === 0) {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    draw({ point: k, value: points, save });
                  }
                }}
                onPointerMove={(e) => update(e)}
                onPointerUp={(e) => update(e, true)}
                onPointerCancel={() => draw(undefined)}
                onLostPointerCapture={() => draw(undefined)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") draw(undefined);
                  if (
                    disabled ||
                    ![
                      "ArrowLeft",
                      "ArrowRight",
                      "ArrowDown",
                      "ArrowUp",
                    ].includes(e.key)
                  )
                    return;
                  const d = e.shiftKey ? 1 : 0.1;
                  e.preventDefault();
                  save(
                    replace(
                      k,
                      point[0] +
                        (e.key === "ArrowLeft"
                          ? -d
                          : e.key === "ArrowRight"
                            ? d
                            : 0),
                      point[1] +
                        (e.key === "ArrowDown"
                          ? -d
                          : e.key === "ArrowUp"
                            ? d
                            : 0),
                    ),
                  );
                }}
              />
            </g>
          );
        })}
        <circle
          cx={px(stats.center[0])}
          cy={py(stats.center[1])}
          r="4.5"
          fill="#ed8841"
          stroke="white"
        />
      </svg>
      {!preview ? (
        <dl className="ade-measures">
          <div>
            <dt>넓이</dt>
            <dd>{fmt(stats.area)}</dd>
          </div>
          <div>
            <dt>둘레</dt>
            <dd>{fmt(stats.perimeter)}</dd>
          </div>
          <div>
            <dt>무게중심</dt>
            <dd>{stats.center.map(fmt).join(", ")}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}
