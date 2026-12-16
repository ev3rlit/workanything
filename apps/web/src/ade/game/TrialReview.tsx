import "./simulation.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasObject } from "../../document";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  current,
  download,
  errorText,
  record,
  sha256,
} from "../model";
import type { SurfaceProps } from "../types";
import { Bars, Guard, Select } from "../widgets";
import {
  adopt,
  changes,
  experiment,
  failureTape,
  restoreStats,
  runTrial,
  type Experiment,
} from "./experiment";
import { compareToTarget } from "./trials";
import { engineNames, HZ, type EngineId } from "./garden";
import { playback } from "./replay";
import { ReplayStage } from "./Stage";

const fmt = (rate: number) => (rate * 100).toFixed(2) + "%";
export default function TrialReview(props: SurfaceProps) {
  const { object, data, session, report, readOnly, editing } = props;
  const parsed = useMemo(() => {
    if (data.kind !== "trials") return {};
    try {
      return { exp: experiment(data.experiment) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [data.kind, JSON.stringify(data.experiment)]);
  if (data.kind === "adoption") {
    const measurement = data.measured as
      { outcomes?: { won: number }; n: number; rate: number } | undefined;
    return (
      <>
        {measurement?.outcomes ? (
          <output>
            채택 수치 재측정 · {measurement.outcomes.won}/{measurement.n} ·{" "}
            {fmt(measurement.rate)}
          </output>
        ) : null}
        <Guard
          report={report}
          run={() => restoreStats(session, object)}
          disabled={readOnly || data.actor !== session.auth.user.id}
        >
          채택한 값 복원
        </Guard>
      </>
    );
  }
  if (!parsed.exp) return <p role="alert">{parsed.error}</p>;
  if (!editing) return <TrialGraph exp={parsed.exp} index={-1} />;
  return (
    <Review key={object.id} props={props} item={object} exp={parsed.exp} />
  );
}
export function TrialGraph({
  exp,
  index,
  select,
}: {
  exp: Experiment;
  index: number;
  select?: (value: number) => void;
}) {
  return (
    <div className="ade-trial-summary">
      <div className="ade-row">
        <b>{exp.arms[0].result.n.toLocaleString()}회</b>
        <small>
          시드 {exp.arms[0].result.settings.seed} · 목표 {fmt(exp.lower)}–
          {fmt(exp.upper)}
        </small>
      </div>
      {exp.arms.map(({ label, result: r }, i) => (
        <button
          key={i}
          aria-pressed={index === i}
          onClick={() => select?.(i)}
          aria-label={label + " 결과"}
          data-signature={r.signature}
        >
          <span>{label}</span>
          <span className="ade-rate">
            <i style={{ width: 100 * r.rate + "%" }} />
            <em
              style={{
                left: 100 * exp.lower + "%",
                width: (exp.upper - exp.lower) * 100 + "%",
              }}
            />
          </span>
          <b>{fmt(r.rate)}</b>
          <span>
            {compareToTarget(r, exp.lower, exp.upper) ? "범위 안" : "범위 밖"}
          </span>
        </button>
      ))}
    </div>
  );
}
export function Review({
  props,
  item,
  exp,
}: {
  props: SurfaceProps;
  item: CanvasObject;
  exp: Experiment;
}) {
  const { session, report, readOnly, editing, active } = props;
  const [index, setIndex] = useState(0),
    [fields, pick] = useState<string[]>([]),
    [reason, explain] = useState("");
  const [failure, setFailure] = useState(-1),
    [engine, changeEngine] = useState<EngineId>("three");
  const [checked, verify] = useState("");
  const [mode, set] = useState<"hp" | "seconds">("hp");
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (readOnly) job.current?.abort();
  }, [readOnly]);
  const arm = exp.arms[index] ?? exp.arms[0],
    r = arm.result;
  const differences = changes(exp.binding.balance, r.settings.balance);
  const replay = useMemo(() => {
    if (failure < 0) return;
    try {
      return { source: playback(failureTape(r, failure)) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [failure, canonical(r)]);
  function select(next: number) {
    setIndex(next);
    pick(
      changes(exp.binding.balance, exp.arms[next].result.settings.balance).map(
        (c) => c.side + "." + c.field,
      ),
    );
    setFailure(-1);
    explain("");
    verify("");
  }
  async function check() {
    const abort = new AbortController();
    job.current = abort;
    try {
      assertExecution(session, item.id);
      const actual = await runTrial(
        { n: r.n, settings: r.settings },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      const ok = canonical(actual) === canonical(r);
      const digest = await sha256(canonical(actual));
      const live = assertExecution(session, item.id);
      if (canonical(ade(live)?.experiment) !== canonical(ade(item)?.experiment))
        throw Error("검증 중 실험이 변경되었습니다.");
      const status = ok ? "passed" : "failed";
      commit(
        session,
        record(
          session,
          item,
          "재실행 · " + arm.label,
          actual.outcomes.won + "/" + actual.n + " · " + digest,
          {
            kind: "verification",
            status,
            method: "moon-garden/1 nearest-light/1",
            actor: session.auth.user.id,
            arm: index,
            expected: r.signature,
            actual: actual.signature,
            hash: digest,
          },
          [],
        ),
      );
      verify(ok ? "재실행 일치" : "재실행 불일치");
    } finally {
      job.current = null;
    }
  }
  function saveFailure() {
    if (!replay?.source) throw Error("재생 입력을 선택하세요.");
    const tape = replay.source.tape;
    const source = assertExecution(session, item.id);
    const items = record(
      session,
      source,
      "자동 플레이 · " + tape.outcome,
      "seed " + tape.settings.seed + " · " + tape.end + " ticks",
      {
        kind: "replay",
        engine,
        tape,
        actor: session.auth.user.id,
        status: tape.outcome,
        arm: index,
        playtest: true,
        artifact: exp.compiler,
      },
    );
    items[0].width = 630;
    items[0].height = 570;
    commit(session, items);
  }
  return (
    <div className="ade-trial-review">
      <TrialGraph {...{ exp, index, select }} />
      <div className="ade-row">
        <b>
          {r.outcomes.won}승 · {r.outcomes.lost}패 · 초과 {r.outcomes.timeout}
        </b>
        <small>
          Wilson 95% {fmt(r.low)}–{fmt(r.high)}
        </small>
      </div>
      <div className="ade-row">
        <span>평균 {r.meanSeconds.toFixed(2)} s</span>
        <span>p95 {r.p95Seconds.toFixed(2)} s</span>
        <span>평균 HP {r.meanHp.toFixed(1)}</span>
        <small>{Math.round(arm.ms)} ms</small>
        <Select
          name="분포"
          value={mode}
          choices={{ hp: "남은 HP (%)", seconds: "소요 시간 (s)" }}
          change={set}
        />
      </div>
      <Bars
        values={r[mode]}
        title={mode === "hp" ? "남은 HP 비율별 횟수" : "구간별 소요 시간"}
        labels={r[mode].map(
          (_, i) => String(i * (mode === "hp" ? 10 : 5)) + "+",
        )}
      />
      {differences.length ? (
        <fieldset disabled={readOnly}>
          <div className="ade-row">
            {differences.map((c) => {
              const k = c.side + "." + c.field;
              return (
                <label className="ade-check" key={k}>
                  <input
                    type="checkbox"
                    checked={fields.includes(k)}
                    onChange={(e) =>
                      pick(
                        e.target.checked
                          ? [...fields, k]
                          : fields.filter((x) => x !== k),
                      )
                    }
                  />
                  {k} {exp.binding.balance[c.side][c.field]} → {c.value}
                </label>
              );
            })}
          </div>
          <div className="ade-row">
            <input
              aria-label="채택 이유"
              value={reason}
              maxLength={1000}
              onChange={(e) => explain(e.target.value)}
              placeholder="채택 이유"
            />
            <Guard
              primary
              disabled={!fields.length || !reason.trim()}
              report={report}
              run={async () => {
                const controller = new AbortController();
                job.current = controller;
                try {
                  await adopt(
                    session,
                    item,
                    index,
                    fields,
                    reason,
                    controller.signal,
                  );
                  explain("");
                } finally {
                  job.current = null;
                }
              }}
            >
              선택한 값 채택
            </Guard>
          </div>
        </fieldset>
      ) : null}
      <div className="ade-row">
        {r.failures.length ? (
          <select
            aria-label="실패 입력"
            value={failure}
            onChange={(e) => setFailure(Number(e.target.value))}
          >
            <option value={-1}>실패 리플레이</option>
            {r.failures.map((f, i) => (
              <option key={f.index} value={i}>
                #{f.index + 1} · {f.seed} · {(f.tick / HZ).toFixed(1)} s
              </option>
            ))}
          </select>
        ) : (
          <small>실패 없음</small>
        )}
        {failure >= 0 ? (
          <>
            <Select
              name="재생 엔진"
              value={engine}
              choices={engineNames}
              change={changeEngine}
            />
            <Guard disabled={readOnly} report={report} run={saveFailure}>
              실패 기록
            </Guard>
          </>
        ) : null}
      </div>
      {replay?.source && editing ? (
        <ReplayStage
          source={replay.source}
          engine={engine}
          active={active}
          interactive={editing}
        />
      ) : null}
      {replay?.error ? <p role="alert">{replay.error}</p> : null}
      <div className="ade-row">
        <Guard report={report} run={check} disabled={readOnly}>
          같은 조건 재실행
        </Guard>
        {checked ? <output>{checked}</output> : null}
        <button
          onClick={() =>
            download("garden-trials.json", JSON.stringify(exp, null, 2))
          }
        >
          JSON
        </button>
        <details>
          <summary>조건 · 해시</summary>
          <pre>
            {JSON.stringify(
              {
                version: r.version,
                compiler: exp.compiler,
                agent: exp.mode,
                signature: r.signature,
                settings: r.settings,
              },
              null,
              2,
            )}
          </pre>
        </details>
      </div>
    </div>
  );
}
