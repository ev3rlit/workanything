import { useRef, useState, type ReactNode } from "react";
import { errorText } from "./model";
export function Slider({
  label,
  value,
  min,
  max,
  step,
  onCommit,
  onPreview,
  disabled,
  report,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (n: number) => void;
  onPreview?: (n: number | undefined) => void;
  disabled?: boolean;
  report: (message: string) => void;
}) {
  const [draft, setDraft] = useState<number>();
  const start = useRef<
    { value: number; commit: (n: number) => void } | undefined
  >(undefined);
  function apply(n: number) {
    try {
      if (!Number.isFinite(n) || n < min || n > max)
        throw Error(label + " · 허용 범위 " + min + " ~ " + max);
      if (start.current && start.current.value !== value)
        throw Error("조절 중 원본 값이 바뀌었습니다.");
      if (!disabled && n !== value) (start.current?.commit ?? onCommit)(n);
    } catch (error) {
      report(errorText(error));
    } finally {
      start.current = undefined;
      setDraft(undefined);
      onPreview?.(undefined);
    }
  }
  return (
    <label className="ade-slider">
      <span>
        {label}
        <output>{draft ?? value}</output>
      </span>
      <input
        aria-label={label}
        type="range"
        data-editor-escape={draft !== undefined ? "draft" : undefined}
        {...{ min, max, step, disabled }}
        value={draft ?? value}
        onPointerDown={(e) => {
          start.current = { value, commit: onCommit };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          if (start.current) apply(e.currentTarget.valueAsNumber);
        }}
        onPointerCancel={() => {
          start.current = undefined;
          setDraft(undefined);
          onPreview?.(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && start.current) {
            start.current = undefined;
            setDraft(undefined);
            onPreview?.(undefined);
          }
        }}
        onBlur={() => {
          if (start.current) onPreview?.(undefined);
          start.current = undefined;
          setDraft(undefined);
        }}
        onChange={(e) => {
          if (start.current) {
            setDraft(e.currentTarget.valueAsNumber);
            onPreview?.(e.currentTarget.valueAsNumber);
          } else apply(e.currentTarget.valueAsNumber);
        }}
      />
    </label>
  );
}
export function Sparkline({
  values,
  label,
  height = 54,
  base = 0,
  color = "var(--ade-accent)",
}: {
  values: number[];
  label: string;
  height?: number;
  base?: number;
  color?: string;
}) {
  const filtered = values.filter(Number.isFinite);
  if (!filtered.length) return null;
  const max = Math.max(...filtered, base),
    min = Math.min(...filtered, base);
  const points = values.map((v, i) => [
    (i * 240) / Math.max(1, values.length - 1),
    height - 4 - ((height - 8) * (v - min)) / (max - min || 1),
  ]);
  return (
    <svg
      className="ade-line"
      role="img"
      aria-label={label}
      viewBox={"0 0 240 " + height}
      preserveAspectRatio="none"
      width="100%"
      height={height}
    >
      <path
        d={"M0," + (height - 3) + "H240"}
        stroke="var(--ade-line)"
        fill="none"
      />
      <path
        d={points
          .map(([x, y], i) =>
            Number.isFinite(y)
              ? (i && Number.isFinite(points[i - 1][1]) ? "L" : "M") +
                x +
                "," +
                y
              : "",
          )
          .join("")}
        stroke={color}
        strokeWidth={1.8}
        vectorEffect="non-scaling-stroke"
        fill="none"
        strokeLinejoin="round"
      />
    </svg>
  );
}
export function Bars({
  values,
  labels,
  title,
}: {
  values: number[];
  labels: string[];
  title: string;
}) {
  const max = Math.max(1, ...values);
  return (
    <figure className="ade-bars">
      <figcaption>{title}</figcaption>
      <div>
        {values.map((v, i) => (
          <div key={i} title={labels[i] + " · " + v}>
            <small>{v}</small>
            <i style={{ height: (v / max) * 76 + "px" }} />
            <span>{labels[i]}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}
export function Tabs<T extends string>({
  labels,
  current,
  select,
  children,
}: {
  labels: Record<T, string>;
  current: T;
  select: (value: T) => void;
  children?: ReactNode;
}) {
  return (
    <nav className="ade-tabs">
      {(Object.keys(labels) as T[]).map((k) => (
        <button key={k} aria-pressed={current === k} onClick={() => select(k)}>
          {labels[k]}
        </button>
      ))}
      {children}
    </nav>
  );
}
export function Select<T extends string>({
  name,
  value,
  choices,
  change,
  disabled,
}: {
  name: string;
  value: T;
  choices: Record<T, string>;
  change: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={name}
      disabled={disabled}
      value={value}
      onChange={(e) => change(e.target.value as T)}
    >
      {(Object.keys(choices) as T[]).map((k) => (
        <option key={k} value={k}>
          {choices[k]}
        </option>
      ))}
    </select>
  );
}
export function Guard({
  run,
  report,
  children,
  disabled,
  title,
  primary = false,
}: {
  run: () => unknown;
  report: (s: string) => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
  primary?: boolean;
}) {
  const [busy, set] = useState(false);
  return (
    <button
      title={title}
      disabled={busy || disabled}
      className={primary ? "ade-primary" : ""}
      onClick={async () => {
        set(true);
        report("");
        try {
          await run();
        } catch (e) {
          report(errorText(e));
        } finally {
          set(false);
        }
      }}
    >
      {busy ? <progress aria-label="실행 중" /> : children}
    </button>
  );
}
