import { wireKey } from "@workanything/ade-sdk/host";
import EditorMenu from "../../EditorMenu";
import { DataReview } from "./ChannelGrant";
import { useReducedMotion } from "../../preferences";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ParameterSettings } from "./ParameterSettings";
import { Cable, Equal, Settings2, Check } from "lucide-react";
import type { SurfaceProps } from "../types";
import {
  ade,
  canonical,
  commit,
  configure,
  current,
  errorText,
} from "../model";
import { channels } from "./session";
import { Equation } from "../math/Equation";
import { Freshness } from "../freshness";
import { empty, statusLabel } from "./local";
import { calculatorSettings, formulaSettings, parameters } from "./contracts";
import "./signals.css";

const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 4 });
const fmt = (n: number) => number.format(n);
const noSubscription = () => () => {};
export function useInput({ session, object, active }: SurfaceProps) {
  const graph = channels(session),
    id = object.id;
  const subscribe = useCallback(
    (fn: () => void) => (active ? graph.watch(id, fn) : () => {}),
    [graph, id, active],
  );
  return useSyncExternalStore(subscribe, () =>
    active ? graph.read(id) : empty,
  );
}
export function Parameter(props: SurfaceProps) {
  const { data, editing, readOnly, session, object, report } = props;
  const graph = channels(session),
    id = object.id;
  const parsed = parameters.safeParse(data),
    p = parsed.success ? parsed.data : parameters.parse({});
  const [draft, set] = useState<number>(),
    [setting, open] = useState(false);
  const start = useRef<string | undefined>(undefined);
  const dragNumber = useRef<{
    pointer: number;
    x: number;
    value: number;
  } | null>(null);
  const abandoned = useRef(false);
  const value = draft ?? p.value;
  const cancel = useCallback(() => {
    dragNumber.current = null;
    if (start.current !== undefined) {
      start.current = undefined;
      graph.restorePreview(id);
    }
    set(undefined);
  }, [graph, id]);
  useEffect(() => {
    if (!editing) {
      cancel();
      open(false);
    }
    return () => {
      if (start.current !== undefined) {
        start.current = undefined;
        graph.restorePreview(id);
      }
    };
  }, [editing, cancel, graph, id]);
  useEffect(() => {
    const reset = () => {
      if (start.current !== undefined) {
        abandoned.current = true;
        cancel();
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && start.current !== undefined) {
        e.stopImmediatePropagation();
        e.preventDefault();
        reset();
      }
    };
    if (!props.active || readOnly || props.compact) reset();
    window.addEventListener("blur", reset);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("blur", reset);
      window.removeEventListener("keydown", escape, true);
    };
  }, [cancel, props.active, readOnly, props.compact]);
  function apply(n: number, preview = false) {
    if (abandoned.current) return;
    try {
      if (
        start.current !== undefined &&
        start.current !== canonical(ade(current(session, id)))
      )
        throw Error("조절 중 값이 변경되었습니다.");
      graph.parameter(id, n, preview);
      if (preview) set(n);
      else {
        start.current = undefined;
        set(undefined);
      }
      report("");
    } catch (e) {
      abandoned.current = start.current !== undefined;
      cancel();
      report(errorText(e));
    }
  }
  if (setting && editing && !readOnly)
    return (
      <ParameterSettings
        {...{ session, object, report }}
        close={() => open(false)}
      />
    );
  if (data.display === "number" && !editing && parsed.success) {
    const disabled = readOnly || !props.active || props.compact;
    const adjust = (base: number, steps: number) => {
      const tick = Math.max(
        0,
        Math.min(
          Math.floor((p.max - p.min) / p.step + 1e-7),
          Math.round((base - p.min) / p.step) + steps,
        ),
      );
      return Math.max(
        p.min,
        Math.min(p.max, Number((p.min + tick * p.step).toPrecision(14))),
      );
    };
    return (
      <div className="signal-number">
        <span
          role="slider"
          aria-valuemin={p.min}
          aria-valuemax={p.max}
          aria-valuenow={value}
          aria-label={object.title}
          aria-disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          data-ade-inline
          onKeyDown={(e) => {
            if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
            const steps: Record<string, number> = {
              ArrowUp: 1,
              ArrowRight: 1,
              ArrowLeft: -1,
              ArrowDown: -1,
              PageUp: 10,
              PageDown: -10,
              Home: -Infinity,
              End: Infinity,
            };
            if (!Object.hasOwn(steps, e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            if (start.current === undefined)
              apply(adjust(p.value, steps[e.key] * (e.shiftKey ? 10 : 1)));
          }}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0 || !e.isPrimary || e.shiftKey)
              return;
            e.stopPropagation();
            abandoned.current = false;
            dragNumber.current = {
              pointer: e.pointerId,
              x: e.clientX,
              value: p.value,
            };
            start.current = canonical(data);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = dragNumber.current;
            if (!d || d.pointer !== e.pointerId || start.current === undefined)
              return;
            e.stopPropagation();
            const next = adjust(d.value, Math.round((e.clientX - d.x) / 4));
            if (next !== value) apply(next, true);
          }}
          onPointerUp={(e) => {
            const d = dragNumber.current;
            if (!d || d.pointer !== e.pointerId || start.current === undefined)
              return;
            const next = adjust(d.value, Math.round((e.clientX - d.x) / 4));
            if (next === d.value) cancel();
            else apply(next);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={() => {
            abandoned.current = false;
            cancel();
          }}
        >
          {new Intl.NumberFormat("ko-KR", {
            maximumSignificantDigits: 14,
          }).format(value)}
          {p.unit && <small>{p.unit}</small>}
        </span>
      </div>
    );
  }
  const fraction = (value - p.min) / (p.max - p.min);
  return (
    <div className="signal-parameter">
      <div className="signal-title">
        <span>
          {["슬라이더", "매개변수"].includes(object.title) ? "" : object.title}
        </span>
        {editing && !readOnly ? (
          <button
            title="범위와 단위"
            aria-label="범위와 단위"
            onClick={() => open(true)}
          >
            <Settings2 size={16} />
          </button>
        ) : null}
        {editing && !readOnly ? (
          <input
            aria-label="직접 입력"
            type="number"
            key={draft ?? p.value}
            min={p.min}
            max={p.max}
            step={p.step}
            defaultValue={value}
            onBlur={(e) => {
              if (
                e.currentTarget.validity.valid &&
                Number.isFinite(e.currentTarget.valueAsNumber)
              ) {
                if (e.currentTarget.valueAsNumber !== p.value)
                  apply(e.currentTarget.valueAsNumber);
              } else {
                e.currentTarget.value = String(p.value);
                report("값의 범위와 간격을 확인하세요.");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = String(p.value);
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <output>{fmt(value)}</output>
        )}
        {p.unit ? <small>{p.unit}</small> : null}
      </div>
      {parsed.success ? (
        <div
          className="signal-control"
          style={{ "--progress": fraction * 100 + "%" } as React.CSSProperties}
        >
          {props.compact ? (
            <div className="signal-fraction" aria-hidden="true" />
          ) : (
            <input
              type="range"
              data-ade-autofocus
              data-ade-inline
              tabIndex={editing ? 0 : -1}
              aria-label={object.title}
              aria-valuetext={fmt(value) + " " + p.unit}
              min={p.min}
              max={p.max}
              step={p.step}
              value={value}
              disabled={readOnly || !props.active}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key !== "Escape") e.stopPropagation();
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || e.shiftKey) return;
                e.stopPropagation();
                abandoned.current = false;
                start.current = canonical(data);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerUp={(e) => {
                if (start.current !== undefined)
                  apply(e.currentTarget.valueAsNumber);
              }}
              onPointerCancel={cancel}
              onLostPointerCapture={() => {
                abandoned.current = false;
                cancel();
              }}
              onChange={(e) =>
                apply(
                  e.currentTarget.valueAsNumber,
                  start.current !== undefined,
                )
              }
            />
          )}

          <div className="signal-scale">
            <span>{fmt(p.min)}</span>
            <span>{fmt(p.max)}</span>
          </div>
        </div>
      ) : (
        <p role="alert">범위 설정을 확인하세요.</p>
      )}
    </div>
  );
}

export function Formula(props: SurfaceProps) {
  const { data, editing, readOnly, session, object, report } = props;
  const state = useInput(props);
  const offline =
    !session.personal && session.snapshot().connection !== "online";
  const p = formulaSettings.safeParse(data).data ?? formulaSettings.parse({});
  const [draft, change] = useState(p.formula);
  useEffect(() => change(p.formula), [p.formula, editing]);
  return (
    <div
      className="signal-function"
      data-plot={data.plot === true || undefined}
    >
      {(!["함수", "그래프"].includes(object.title) ||
        state.inputs.a?.packet ||
        state.inputs.b?.packet) && (
        <div className="signal-title">
          <span>
            {["함수", "그래프"].includes(object.title) ? "" : object.title}
          </span>
          {(["a", "b"] as const)
            .filter((k) => state.inputs[k]?.packet)
            .map((k) => (
              <span className="signal-arg" key={k}>
                {k} <Equal size={12} />
                {fmt(Number(state.inputs[k].packet!.value))}
              </span>
            ))}
        </div>
      )}
      {!editing || readOnly ? (
        <Equation source={p.formula} />
      ) : (
        <form
          className="signal-equation-form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const form = new FormData(e.currentTarget);
              const next = formulaSettings.parse({
                ...p,
                formula: draft,
                from: Number(form.get("from")),
                to: Number(form.get("to")),
              });
              (await import("../math/expression")).expression(draft);
              if (
                canonical(ade(current(session, object.id))) !== canonical(data)
              )
                throw Error("식이 바뀌었습니다. 다시 확인하세요.");
              commit(session, [], () => configure(session, object.id, next));
              report("");
            } catch (e) {
              report(errorText(e));
            }
          }}
        >
          <input
            aria-label="함수 식"
            value={draft}
            onChange={(e) => change(e.target.value)}
            maxLength={500}
          />
          <div>
            <span>x</span>
            {(["from", "to"] as const).map((k, i) => (
              <input
                type="number"
                step="any"
                key={k + p[k]}
                name={k}
                aria-label={i ? "구간 끝" : "구간 시작"}
                defaultValue={p[k]}
                required
              />
            ))}
            <button type="submit" title="적용" aria-label="함수 적용">
              <Check size={16} />
            </button>
          </div>
        </form>
      )}
      {data.plot === true && state.series?.length && !state.issue ? (
        <Chart
          values={state.series}
          label={object.title}
          start={state.inputs.x?.packet ? 0 : p.from}
          end={state.inputs.x?.packet ? state.series.length - 1 : p.to}
          unit=""
          editing={editing}
        />
      ) : null}
      {state.issue === statusLabel.denied && offline ? (
        <small role="status">재연결 대기</small>
      ) : state.issue ? (
        <p role="alert">{state.issue}</p>
      ) : null}
    </div>
  );
}

export function Chart({
  values,
  label,
  start,
  end,
  editing,
  unit,
  axis = "",
}: {
  values: number[];
  label: string;
  start: number;
  end: number;
  editing: boolean;
  unit: string;
  axis?: string;
}) {
  const path = useRef<SVGPathElement>(null);
  const [cursor, hover] = useState<number>();
  const min = Math.min(...values),
    max = Math.max(...values),
    n = values.length;
  const low = min === max ? min - 1 : min,
    high = min === max ? max + 1 : max;
  const px = (i: number) => (n === 1 ? 200 : (i / (n - 1)) * 400);
  const py = (v: number) => 8 + ((high - v) / (high - low)) * 144;
  const points = values.map(py);
  const index =
    cursor === undefined ? undefined : Math.min(n - 1, Math.max(0, cursor));
  const x = (i: number) => start + (i * (end - start)) / Math.max(1, n - 1);
  function makePath(points: number[]) {
    return points
      .map((v, i) => (i ? "L" : "M") + px(i).toFixed(2) + " " + v.toFixed(2))
      .join("");
  }
  const reduced = useReducedMotion();
  // The line is always measured data. Interpolating individual y coordinates
  // would briefly display a function or a measurement that never occurred.
  useEffect(() => {
    if (reduced || document.hidden || !path.current?.animate) return;
    const pulse = path.current.animate(
      [{ strokeWidth: "2.65px" }, { strokeWidth: "2.1px" }],
      { duration: 180, easing: "ease-out" },
    );
    return () => pulse.cancel();
  }, [values, reduced]);
  return (
    <div className="signal-chart" role="group" aria-label={label}>
      <div className="signal-y">
        <span>{fmt(high)}</span>
        <span>{fmt(low)}</span>
      </div>
      <div className="signal-plot">
        <svg
          viewBox="0 0 400 160"
          preserveAspectRatio="none"
          role="img"
          aria-label={label + " · " + n + "개 값"}
          data-ade-inline
          onPointerDown={(e) => {
            if (e.button === 0 && !e.shiftKey) e.stopPropagation();
          }}
          onPointerMove={(e) => {
            if (editing || e.pointerType !== "touch" || e.buttons) {
              const box = e.currentTarget.getBoundingClientRect();
              hover(Math.round(((e.clientX - box.left) / box.width) * (n - 1)));
            }
          }}
          onPointerLeave={() => hover(undefined)}
        >
          {[8, 80, 152].map((y) => (
            <path
              key={y}
              d={"M0 " + y + "H400"}
              stroke="var(--ade-line)"
              vectorEffect="non-scaling-stroke"
              strokeDasharray={y === 80 ? "4 5" : undefined}
            />
          ))}
          <path
            ref={path}
            d={makePath(points)}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          {index !== undefined ? (
            <path
              d={"M" + px(index) + " 0V160"}
              stroke="currentColor"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        {index !== undefined || n === 1 ? (
          <i
            style={{
              left: px(index ?? 0) / 4 + "%",
              top: py(values[index ?? 0]) / 1.6 + "%",
            }}
          />
        ) : null}
        {index !== undefined ? (
          <output
            className="signal-tip"
            style={{ left: Math.min(86, Math.max(14, px(index) / 4)) + "%" }}
          >
            {fmt(x(index))}
            {axis} · {fmt(values[index])} {unit}
          </output>
        ) : null}
        {editing ? (
          <input
            type="range"
            data-ade-autofocus
            aria-label="그래프 탐색"
            aria-valuetext={fmt(values[index ?? 0]) + " " + unit}
            min="0"
            max={n - 1}
            value={index ?? 0}
            onFocus={() => hover(index ?? 0)}
            onBlur={() => hover(undefined)}
            onChange={(e) => hover(e.target.valueAsNumber)}
          />
        ) : null}
      </div>
      <div className="signal-x">
        <span>{fmt(start)}</span>
        {n > 2 ? <span>{fmt((start + end) / 2)}</span> : null}
        {n > 1 ? (
          <span>
            {fmt(end)}
            {axis}
          </span>
        ) : null}
      </div>
    </div>
  );
}
export function Metric(props: SurfaceProps) {
  const { session, object, objects, editing } = props;
  const graph = channels(session);
  const state = useInput(props);
  const wire = graph.list().find((w) => w.target === object.id);
  const source = objects.find((o) => o.id === wire?.source);
  const port = wire && graph.ports(wire.source)?.outputs[wire.output];
  const signal = wire ? state.inputs[wire.input] : undefined;
  const values = state.series;
  const [reviewing, review] = useState<string>();
  const trigger = useRef<HTMLDivElement>(null);
  const offline =
    !session.personal && session.snapshot().connection !== "online";
  const reviewKey =
    wire &&
    wire.mode !== "command" &&
    graph.involvesExtension(wire) &&
    !offline &&
    !props.readOnly &&
    props.active &&
    !props.compact &&
    !object.data.locked &&
    source &&
    !source.data.locked &&
    !objects.find((o) => o.id === wire.id)?.data.locked
      ? wireKey(wire)
      : undefined;
  // Output permission can be granted first. Keep the same way back into
  // review while its producer is waiting for direct input permission.
  const waitingFor =
    reviewKey && signal?.status === "waiting" ? wire?.source : undefined;
  const inputDenied = useSyncExternalStore(
    waitingFor ? graph.host.subscribe : noSubscription,
    () =>
      !!waitingFor &&
      graph
        .reviewInputs(waitingFor)
        .some(
          (link) =>
            !graph.isGranted(link) && graph.host.status(link.id) === "denied",
        ),
  );
  const needsReview = signal?.status === "denied" || inputDenied;
  const showReview = !!reviewKey && (needsReview || reviewing === reviewKey);
  useEffect(() => {
    if (reviewing && reviewing !== reviewKey) review(undefined);
  }, [reviewKey, reviewing]);
  const data = ade(source);
  const p =
    (data?.tool === "formula" || data?.tool === "math") &&
    wire?.input === "series" &&
    source &&
    !graph.list().some((w) => w.target === source.id && w.input === "x")
      ? (data.tool === "math" ? calculatorSettings : formulaSettings).safeParse(
          data,
        ).data
      : undefined;
  const generated =
    wire?.input === "series" &&
    wire?.output === "series" &&
    source &&
    ade(source)?.tool === "generator"
      ? graph.read(source.id).generated
      : undefined;
  const domain =
    generated && ["formula", "experience"].includes(generated.spec.kind)
      ? generated.output.sheet.rows
      : undefined;
  const simulation =
    wire?.input === "series" && data?.tool === "scenario" && source
      ? graph.read(source.id).scenario
      : undefined;
  const time =
    simulation && wire && simulation.curves.includes(wire.output)
      ? (simulation.values[simulation.axis] as number[])
      : undefined;
  const axis =
    simulation && time && source
      ? graph.ports(source.id)?.outputs[simulation.axis].unit
      : undefined;
  const unit = port?.unit ?? String(ade(source)?.unit ?? "");
  const title =
    source && object.title === "메트릭"
      ? ade(source)?.tool === "parameter"
        ? source.title
        : (port?.title ?? source.title)
      : object.title;
  const scalar = signal?.packet?.value;
  const freshness =
    source && ade(source)?.sourceVersions ? (
      <Freshness item={source} objects={objects} />
    ) : null;
  if (!showReview && typeof scalar === "number" && values?.length === 1)
    return (
      <div className="signal-metric signal-single" data-status={signal?.status}>
        <div className="signal-title">
          <span>{title}</span>
          {freshness}
        </div>
        <output aria-label="현재 값">
          {fmt(scalar)} {unit}
        </output>
      </div>
    );
  return (
    <div className="signal-metric" data-status={signal?.status ?? "unlinked"}>
      <div className="signal-title">
        <span>{title}</span>
        {freshness}
        {typeof scalar === "number" ? (
          <output aria-label="현재 값">
            {fmt(scalar)} {unit}
          </output>
        ) : null}
      </div>
      {showReview && wire ? (
        <div className="signal-await" key={reviewKey}>
          <div
            ref={trigger}
            data-ade-inline
            className="signal-review"
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            <EditorMenu
              label="권한 검토"
              icon={<Cable size={17} />}
              panelClassName="signal-review-panel"
              onOpenChange={(open) => {
                review(open ? reviewKey : undefined);
                if (open || needsReview) return;
                const el = trigger.current;
                if (
                  el &&
                  (el.contains(document.activeElement) ||
                    document.activeElement === document.body)
                ) {
                  el.closest<HTMLElement>(
                    editing ? ".ade" : ".canvas-surface",
                  )?.focus({ preventScroll: true });
                }
              }}
            >
              {(close) =>
                reviewing === reviewKey ? (
                  <DataReview
                    graph={graph}
                    objects={objects}
                    wire={wire}
                    close={close}
                  />
                ) : null
              }
            </EditorMenu>
          </div>
        </div>
      ) : signal?.status === "connected" && values?.length ? (
        <Chart
          values={values}
          label={title}
          start={time?.[0] ?? p?.from ?? Number(domain?.[0]?.[0] ?? 0)}
          end={
            time?.at(-1) ??
            p?.to ??
            Number(domain?.at(-1)?.[0] ?? values.length - 1)
          }
          axis={axis ? " " + axis : undefined}
          editing={editing}
          unit={unit}
        />
      ) : (
        <div className="signal-await">
          <Cable size={22} />
          <span>
            {!wire
              ? "연결 없음"
              : signal?.status === "denied" && offline
                ? "재연결 대기"
                : signal?.status === "connected"
                  ? "이벤트 대기"
                  : statusLabel[signal?.status ?? "waiting"]}
          </span>
        </div>
      )}
    </div>
  );
}
