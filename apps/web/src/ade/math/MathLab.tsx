import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { History, Link2 } from "lucide-react";
import type { CanvasObject } from "../../document";
import { ade, canonical, errorText } from "../model";
import { referenceIndex } from "../access";
import type { SurfaceProps } from "../types";
import { useInput } from "../channels/signals";
import { statusLabel } from "../channels/local";
import { calculatorSettings } from "../channels/contracts";
import { Select, Slider } from "../widgets";
import {
  RunButton,
  setFields,
  TextEntry,
  updateFields,
  Workspace,
} from "../workbench";
import { Lean } from "./Lean";
import { Equation } from "./Equation";
import { expression } from "./expression";
import { Geometry, Plot } from "./Plot";
import { MatrixEditor, Notebook } from "./Editors";
import { StudyHistory } from "./History";
import {
  codeSchema,
  coefficients,
  counterSchema,
  fmt,
  gridSchema,
  mode,
  modes,
  plot,
  probabilitySchema,
  samples,
  sweep,
  sweepSchema,
  triangle,
  type Mode,
} from "./experiments";
import {
  experiment,
  readExperiment,
  recipe,
  type Experiment,
  type Statement,
  type Study,
} from "./study";
import type { algebra } from "./algebra";
import "./math.css";
const Reader = lazy(() => import("./Reader"));
const ProofGraph = lazy(() => import("./ProofGraph"));
const HeightField = lazy(() => import("./HeightField"));
const choices = modes;
const defaultTex = String.raw`\int_0^1 x^2\,dx = \frac{1}{3}`;
const scalar = (v: unknown, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? v : d;

export default function MathLab(props: SurfaceProps) {
  const {
    editing,
    readOnly,
    data,
    object,
    objects,
    session,
    report,
    active,
    projectId,
    compact,
  } = props;
  const [temporary, show] = useState<Mode>(),
    [preview, draft] = useState<{ key: string; n: number }>();
  const view = mode(temporary ?? data.mathView);
  const [selection, set] = useState<{
    statement: Statement;
    details: Experiment;
    matched?: boolean;
  }>();
  const [busy, pending] = useState(false),
    [progress, advance] = useState(0);
  const job = useRef<AbortController | undefined>(undefined);
  const container = useRef<HTMLDivElement>(null);
  const state = useInput(props),
    input = state.inputs;
  const records = useMemo(
    () =>
      [...referenceIndex(objects).values()]
        .filter(
          (o) =>
            ade(o)?.kind === "research-experiment" &&
            ade(o)?.sourceId === object.id,
        )
        .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at)),
    [objects, object.id],
  );
  useEffect(() => {
    if (!editing) {
      show(undefined);
      draft(undefined);
    }
  }, [editing]);
  useEffect(() => {
    if (!active || readOnly) job.current?.abort();
  }, [active, readOnly]);
  useEffect(() => () => job.current?.abort(), [object.id, session]);
  useEffect(() => {
    container.current?.scrollTo({ top: 0 });
  }, [view]);
  const p =
    calculatorSettings.safeParse(data).data ?? calculatorSettings.parse({});
  for (const k of coefficients) p[k] = scalar(input[k]?.packet?.value, p[k]);
  if (preview) Object.assign(p, { [preview.key]: preview.n });
  const points =
    triangle.safeParse(data.points).data ?? triangle.parse(undefined);
  const rows =
    gridSchema.safeParse(data.matrix).data ?? gridSchema.parse(undefined);
  const cells =
    codeSchema.safeParse(data.cells).data ?? codeSchema.parse(undefined);
  const at = scalar(data.atX, 2);
  const config =
    sweepSchema.safeParse(data.sweep ?? {}).data ?? sweepSchema.parse({});
  const distribution =
    probabilitySchema.safeParse(data.distribution ?? {}).data ??
    probabilitySchema.parse({});
  const comparison =
    counterSchema.safeParse(data.counter ?? {}).data ?? counterSchema.parse({});
  const surface = String(data.surfaceFormula ?? "a*x^2 + b*x + c - y^2");
  const tex = String(data.tex ?? defaultTex);
  const x = input.x?.packet?.value as number[] | undefined;
  const unavailable = Object.values(input).find(
    (s) => !["connected", "unlinked"].includes(s.status),
  );
  const action: Study | undefined =
    view === "plot"
      ? { method: "plot", ...(x ? { x } : {}) }
      : view === "algebra"
        ? { method: view }
        : view === "sweep"
          ? { method: view, options: config }
          : view === "probability"
            ? { method: view, options: distribution }
            : view === "counter"
              ? { method: view, options: comparison }
              : view === "matrix"
                ? { method: view, rows }
                : view === "geometry"
                  ? { method: view, points }
                  : view === "notebook"
                    ? { method: view, cells, at }
                    : undefined;
  const statement = action ? { schema: 1 as const, action, p } : undefined;
  const showing =
    statement &&
    selection &&
    canonical(statement) === canonical(selection.statement)
      ? selection.details.result
      : undefined;
  function change(next: Mode) {
    report("");
    if (readOnly || next === "history") show(next);
    else if (setFields(props, { mathView: next })) show(undefined);
  }
  async function run(statement: Statement, origin?: CanvasObject) {
    if (job.current || !active || readOnly) return;
    if (
      container.current?.querySelector(
        ".ade-inline-write>button,[data-draft=yes]",
      )
    ) {
      report("편집 중인 값을 적용하거나 Esc로 취소하세요.");
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    advance(0);
    pending(true);
    report("");
    try {
      const { details, matched } = await experiment(
        session,
        object,
        projectId,
        recipe.parse(statement),
        controller.signal,
        advance,
        origin,
      );
      if (!controller.signal.aborted)
        set({ statement: details.statement, details, matched });
    } catch (e) {
      if (!controller.signal.aborted) report(errorText(e));
    } finally {
      if (job.current === controller) {
        job.current = undefined;
        pending(false);
      }
    }
  }
  const readonly = readOnly || busy;
  const equation = <Equation className="math-katex" source={p.formula} />;
  const controls = (
    <div className="math-sliders">
      {coefficients.map((k) => (
        <Slider
          key={k}
          label={k}
          min={Math.min(-10, p[k])}
          max={Math.max(10, p[k])}
          step={0.05}
          report={report}
          disabled={readonly || (!!input[k] && input[k]?.status !== "unlinked")}
          value={preview?.key === k ? scalar(data[k], k === "a" ? 1 : 0) : p[k]}
          onPreview={(n) => draft(n === undefined ? undefined : { key: k, n })}
          onCommit={(n) => updateFields(props, { [k]: n })}
        />
      ))}
    </div>
  );
  const editFormula = (
    <TextEntry
      value={p.formula}
      label="계산식"
      report={report}
      disabled={readonly}
      save={(formula) => {
        expression(formula);
        updateFields(props, { formula });
      }}
    />
  );
  function field(
    label: string,
    value: number,
    save: (n: number) => void,
    disabled = false,
  ) {
    return (
      <label key={label}>
        {label}
        <input
          type="number"
          key={label + value}
          aria-label={label}
          step="any"
          required
          defaultValue={value}
          disabled={readonly || disabled}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") e.currentTarget.value = String(value);
          }}
          onBlur={(e) => {
            try {
              const n = e.currentTarget.valueAsNumber;
              if (!Number.isFinite(n)) throw Error("값을 확인하세요.");
              if (n !== value) save(n);
            } catch {
              e.currentTarget.value = String(value);
              report(label + "의 값과 범위를 확인하세요.");
            }
          }}
        />
      </label>
    );
  }
  const range = (linked: boolean) => (
    <div className="ade-row">
      {(
        [
          ["from", "시작 x"],
          ["to", "끝 x"],
          ["count", "표본 수"],
        ] as const
      ).map(([k, label]) =>
        field(
          label,
          p[k],
          (n) => {
            const config = calculatorSettings.parse({ ...p, [k]: n });
            updateFields(props, { [k]: config[k] });
          },
          linked,
        ),
      )}
    </div>
  );
  const chart = useMemo(() => {
    if (!["plot", "counter", "algebra"].includes(view)) return;
    try {
      return { curve: plot(p, view === "plot" ? x : undefined) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [view, canonical(p), x]);
  const arms = useMemo(() => {
    if (view !== "sweep") return;
    try {
      return { data: sweep(p, config) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [view, canonical(config), canonical(p)]);
  const plotView =
    chart?.curve && !unavailable ? (
      <Plot
        series={[chart.curve]}
        x={chart.curve.x}
        interactive={editing}
        marks={!compact}
      />
    ) : (
      <small role="alert">
        {unavailable ? statusLabel[unavailable.status] : chart?.error}
      </small>
    );
  const math = showing?.output as ReturnType<typeof algebra> | undefined;
  const probabilityResult = showing?.output as
    | {
        buckets: number[];
        exact: number[];
        estimate: number;
        expected: number;
        mean: number;
        variance: number;
      }
    | undefined;
  const latest = records.find((o) => ade(o)?.method === view);
  useEffect(() => {
    if (
      !active ||
      !latest ||
      view !== "notebook" ||
      (ade(latest)?.resultHash === selection?.details.hash &&
        canonical(statement) === canonical(selection?.statement))
    )
      return;
    const controller = new AbortController();
    void readExperiment(session, latest, controller.signal)
      .then((details) => {
        if (
          controller.signal.aborted ||
          details.statement.action.method !== "notebook" ||
          canonical(details.statement) !== canonical(statement)
        )
          return;
        const rows = (
          details.result?.output as {
            values?: { id: string; value: number }[];
          } | null
        )?.values;
        if (
          !Array.isArray(rows) ||
          !rows.every(
            (v) => typeof v?.id === "string" && Number.isFinite(v?.value),
          ) ||
          typeof details.result.summary !== "string"
        )
          return;
        set({ statement: details.statement, details });
      })
      .catch((e) => {
        if (!controller.signal.aborted && editing) report(errorText(e));
      });
    return () => controller.abort();
  }, [
    session,
    active,
    view,
    latest?.id,
    ade(latest)?.resultHash,
    canonical(statement),
    editing,
  ]);
  const selectedResult = showing ? (
    <output className="math-result" data-verdict={showing.status}>
      {showing.summary}
    </output>
  ) : null;
  const graph = () => {
    switch (view) {
      case "plot":
        return (
          <div className="ade-study-layout">
            <div>
              {equation}
              {plotView}
            </div>
            {editing ? (
              <div>
                {editFormula}
                {controls}
                {x ? (
                  <small>
                    <Link2 size={12} /> 입력 {x.length}개
                  </small>
                ) : (
                  range(false)
                )}
              </div>
            ) : null}
          </div>
        );
      case "surface":
        return (
          <div className="ade-study-layout">
            <div>
              <Equation className="math-katex" prefix="z=" source={surface} />
              <Suspense fallback={<progress aria-label="3D 그래프 로딩" />}>
                <HeightField
                  p={p}
                  formula={surface}
                  interactive={editing}
                  active={active && !compact}
                />
              </Suspense>
            </div>
            {editing ? (
              <div>
                <TextEntry
                  label="표면 식"
                  value={surface}
                  disabled={readonly}
                  report={report}
                  save={(surfaceFormula) => {
                    expression(surfaceFormula);
                    updateFields(props, { surfaceFormula });
                  }}
                />
                {controls}
                {range(false)}
              </div>
            ) : null}
          </div>
        );
      case "equation":
        return (
          <>
            <Equation
              className="math-display"
              tex
              prefix=""
              source={tex}
              onError={editing ? report : undefined}
            />
            {editing ? (
              <TextEntry
                label="LaTeX"
                value={tex}
                disabled={readonly}
                limit={5000}
                lines={5}
                report={report}
                save={(tex) => updateFields(props, { tex })}
              />
            ) : null}
          </>
        );
      case "geometry":
        return (
          <Geometry
            value={points}
            disabled={readonly || !editing}
            preview={!editing}
            save={(points) => setFields(props, { points })}
          />
        );
      case "matrix":
        return <MatrixEditor props={props} value={rows} />;
      case "notebook":
        return (
          <>
            {editing ? (
              <div className="ade-row">
                {field("입력 x", at, (n) => updateFields(props, { atX: n }))}
                <small>
                  {coefficients.map((k) => k + " = " + fmt(p[k])).join(" · ")}
                </small>
              </div>
            ) : null}
            <Notebook
              props={{ ...props, readOnly: readonly }}
              cells={cells}
              output={showing?.output}
            />
            {selectedResult}
          </>
        );
      case "algebra":
        return (
          <>
            {equation}
            {editing ? editFormula : null}
            {math?.tex ? (
              <div className="math-algebra">
                <Equation
                  source={math.tex}
                  prefix="f'(x)="
                  tex
                  className="math-katex"
                />
                {math.integralTex ? (
                  <Equation
                    tex
                    prefix={"\\int f(x)\\,dx="}
                    source={math.integralTex + "+C"}
                    className="math-katex"
                  />
                ) : null}
                {selectedResult}
                <details>
                  <summary>중앙 차분 검산</summary>
                  <table>
                    <thead>
                      <tr>
                        <th>x</th>
                        <th>도함수</th>
                        <th>수치 미분</th>
                        <th>상대 오차</th>
                      </tr>
                    </thead>
                    <tbody>
                      {math.probes.map((v) => (
                        <tr key={v.x}>
                          {[v.x, v.symbolic, v.sampled, v.error].map((x, i) => (
                            <td key={i}>{fmt(x)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </div>
            ) : (
              <>
                {selectedResult}
                {plotView}
              </>
            )}
            {editing ? (
              <>
                {controls}
                {range(false)}
              </>
            ) : null}
          </>
        );
      case "counter":
        return (
          <>
            {equation}
            {editing ? (
              <>
                {editFormula}
                <div className="ade-row">
                  <Select
                    name="반례 조건"
                    choices={{ ge: "≥", eq: "=", le: "≤" }}
                    value={comparison.relation}
                    disabled={readonly}
                    change={(relation) =>
                      setFields(props, { counter: { ...comparison, relation } })
                    }
                  />
                  <TextEntry
                    label="비교식"
                    value={comparison.compare}
                    disabled={readonly}
                    report={report}
                    save={(compare) => {
                      expression(compare);
                      updateFields(props, {
                        counter: { ...comparison, compare },
                      });
                    }}
                  />
                  {field("허용 오차", comparison.tolerance, (tolerance) =>
                    updateFields(props, {
                      counter: counterSchema.parse({
                        ...comparison,
                        tolerance,
                      }),
                    }),
                  )}
                </div>
                {range(false)}
              </>
            ) : null}
            {selectedResult}
            {plotView}
          </>
        );
      case "sweep":
        return (
          <>
            {equation}
            {arms?.data ? (
              <Plot series={arms.data} x={samples(p)} interactive={editing} />
            ) : (
              <span role="alert">{arms?.error}</span>
            )}
            {editing ? (
              <>
                {editFormula}
                <div className="ade-row">
                  <Select
                    name="변경 계수"
                    choices={{ a: "a", b: "b", c: "c" }}
                    value={config.key}
                    disabled={readonly}
                    change={(key) =>
                      setFields(props, { sweep: { ...config, key } })
                    }
                  />
                  {(
                    [
                      ["first", "최소 계수"],
                      ["last", "최대 계수"],
                      ["steps", "조건 수"],
                      ["at", "관찰 x"],
                    ] as const
                  ).map(([key, label]) =>
                    field(label, config[key], (n) =>
                      updateFields(props, {
                        sweep: sweepSchema.parse({ ...config, [key]: n }),
                      }),
                    ),
                  )}
                </div>
                <table aria-label="조건별 관찰">
                  <thead>
                    <tr>
                      <th>{config.key}</th>
                      <th>f({config.at})</th>
                      <th>최소</th>
                      <th>최대</th>
                    </tr>
                  </thead>
                  <tbody>
                    {arms?.data?.map((row) => (
                      <tr key={row.value}>
                        {[row.value, row.observed, row.min, row.max].map(
                          (n, i) => (
                            <td key={i}>{fmt(n)}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {selectedResult}
              </>
            ) : null}
          </>
        );
      case "probability":
        return (
          <>
            {probabilityResult ? (
              <>
                <Plot
                  series={[
                    {
                      y: probabilityResult.buckets.map(
                        (n) => n / distribution.count,
                      ),
                    },
                    { y: probabilityResult.exact },
                  ]}
                  x={probabilityResult.exact.map((_, i) => i)}
                  interactive={editing}
                />
                <dl className="ade-measures">
                  {(
                    [
                      ["관측 확률", probabilityResult.estimate],
                      ["이론 확률", probabilityResult.expected],
                      ["평균", probabilityResult.mean],
                      ["분산", probabilityResult.variance],
                    ] as const
                  ).map(([label, n]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{fmt(n)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : (
              <strong>
                Binomial ({distribution.trials}, {distribution.chance})
              </strong>
            )}
            {editing ? (
              <div className="ade-row">
                {(
                  [
                    ["seed", "시드"],
                    ["chance", "성공 확률"],
                    ["trials", "시행 수"],
                    ["target", "최소 성공 수"],
                    ["count", "반복 횟수"],
                  ] as const
                ).map(([key, label]) =>
                  field(label, distribution[key], (n) =>
                    updateFields(props, {
                      distribution: probabilitySchema.parse({
                        ...distribution,
                        [key]: n,
                      }),
                    }),
                  ),
                )}
              </div>
            ) : null}
            {selectedResult}
          </>
        );
      case "paper":
        return (
          <Suspense fallback={<progress aria-label="논문 열기" />}>
            <Reader {...props} />
          </Suspense>
        );
      case "proof":
        return (
          <Suspense fallback={<progress aria-label="관계도 로딩" />}>
            <ProofGraph props={props} p={p} />
          </Suspense>
        );
      case "lean":
        return <Lean props={props} p={p} blocked={!!unavailable} />;
      case "history":
        return (
          <StudyHistory
            props={props}
            items={records}
            busy={busy}
            again={(item, exp) => void run(exp.statement, item)}
          />
        );
    }
  };
  if (!editing)
    return (
      <article className="ade-work-preview math-lab">
        {!compact && view !== "equation" ? (
          <strong>{object.title}</strong>
        ) : null}
        {compact && view === "surface" ? (
          <Equation className="math-katex" prefix="z=" source={surface} />
        ) : (
          graph()
        )}
        {!showing && latest && !compact ? <small>{latest.text}</small> : null}
      </article>
    );
  return (
    <>
      <Workspace
        name="수학 작업"
        choices={choices}
        mode={view}
        onChange={change}
        disabled={busy}
      >
        {records.length && view !== "history" ? (
          <button
            title="실험 기록"
            aria-label="실험 기록"
            onClick={() => change("history")}
            disabled={busy}
          >
            <History size={15} />
            {records.length}
          </button>
        ) : null}
        {statement ? (
          <RunButton
            label={
              view === "algebra"
                ? "계산 · 검산"
                : view === "notebook"
                  ? "전체 셀 실행"
                  : view === "counter"
                    ? "반례 찾기"
                    : ["sweep", "probability"].includes(view)
                      ? "실험 실행"
                      : "실험 기록 저장"
            }
            running={busy}
            disabled={readOnly || !!unavailable}
            run={() => void run(statement)}
            cancel={() => job.current?.abort()}
          />
        ) : null}
        {busy && !statement ? (
          <button onClick={() => job.current?.abort()}>중단</button>
        ) : null}
        {props.focusButton}
      </Workspace>
      <div
        className="ade-body math-lab"
        data-view={view}
        ref={container}
        key={view}
      >
        {busy ? (
          <progress
            aria-label="계산 중"
            value={progress || undefined}
            max="1"
          />
        ) : null}
        {unavailable ? (
          <small role="status">{statusLabel[unavailable.status]}</small>
        ) : null}
        {graph()}
        {showing?.status === "failed" &&
        ["geometry", "matrix", "plot"].includes(view)
          ? selectedResult
          : null}
      </div>
    </>
  );
}
