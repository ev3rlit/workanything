import { useMemo, useState } from "react";
import { Activity, BookmarkPlus, MoveUpRight } from "lucide-react";
import { frameBatch, type FrameReading } from "@workanything/ade-sdk";
import {
  ade,
  assertExecution,
  commit,
  configure,
  errorText,
  record,
} from "../model";
import { pairs, profilerPorts } from "../channels/contracts";
import { channels } from "../channels/session";
import { useInput } from "../channels/signals";
import { statusLabel } from "../channels/local";
import { fingerprint, referenceIndex, versions } from "../versions";
import { revealObject } from "../../objectSearch";
import type { SurfaceProps } from "../types";
import {
  counters,
  diagnose,
  metrics,
  summarize,
  type Counter,
  type Trace,
} from "./profile";
import "./profile.css";

const number = (v: number) =>
  v.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
const fps = (raw: unknown) =>
  typeof raw === "number" && [24, 30, 60, 90, 120, 144].includes(raw)
    ? raw
    : 60;
const unit = (key: Counter) => (key === "memory" ? "MiB" : "ms");

function Series({
  frames,
  metric,
  target,
  interactive,
  index,
}: {
  frames: FrameReading[];
  metric: Counter;
  target: number;
  interactive: boolean;
  index?: number;
}) {
  const values = summarize(frames, metric);
  if (!values)
    return (
      <div className="ade-frame-line" data-counter={metric}>
        <span>{counters[metric]}</span>
        <span />
        <small>측정 불가</small>
      </div>
    );
  const { readings, p95, median, max } = values;
  const budget = metric === "memory" ? 0 : 1000 / target;
  const ceiling = Math.max(0.0001, max, budget) * 1.08;
  const y = (n: number) => 41 - (39 * n) / ceiling;
  const last = Math.max(1, frames.length - 1);
  const points = frames
    .flatMap((f, i) =>
      f[metric] === undefined
        ? []
        : [((i / last) * 300).toFixed(2) + "," + y(f[metric]!).toFixed(2)],
    )
    .join(" ");
  const sample = index === undefined ? p95 : frames[index]?.[metric];
  const detail =
    readings.length +
    "개 · 중앙값 " +
    number(median) +
    " · 최대 " +
    number(max) +
    " " +
    unit(metric);
  return (
    <div
      className="ade-frame-line"
      data-counter={metric}
      data-count={readings.length}
      data-p95={p95}
      data-over={budget > 0 && p95 > budget + 0.1}
      title={detail}
    >
      <div>
        <span>{counters[metric]}</span>
        {interactive ? <small>{number(readings.length)}개</small> : null}
      </div>
      <svg
        viewBox="0 0 300 44"
        preserveAspectRatio="none"
        aria-label={counters[metric] + " · " + detail}
        role="img"
      >
        {budget ? (
          <line
            x1="0"
            x2="300"
            y1={y(budget)}
            y2={y(budget)}
            stroke="#b4c5dc"
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {index !== undefined ? (
          <line
            x1={(index / last) * 300}
            x2={(index / last) * 300}
            y1="0"
            y2="44"
            stroke="#66758a"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
      <div>
        <output>
          {sample === undefined ? (
            "—"
          ) : (
            <>
              {number(sample)} <small>{unit(metric)}</small>
            </>
          )}
        </output>
        {interactive ? <small>최대 {number(max)}</small> : null}
      </div>
    </div>
  );
}
function Summary({
  frames,
  target,
  interactive,
  first = 0,
}: {
  frames: FrameReading[];
  target: number;
  interactive: boolean;
  first?: number;
}) {
  const [cursor, point] = useState<number>();
  const index =
    cursor === undefined || cursor < first || cursor >= first + frames.length
      ? undefined
      : cursor - first;
  const selected = index ?? frames.length - 1;
  const result = diagnose(frames, target);
  if (!result) return null;
  return (
    <div className="ade-frame-summary">
      <div className="ade-frame-info">
        <span>{result.detail}</span>
        <small>
          {number(result.slow)} / {number(frames.length)} 지연
        </small>
        <small>{index === undefined ? "p95" : "#" + (first + index + 1)}</small>
      </div>
      {metrics.map((metric) => (
        <Series
          key={metric}
          {...{ frames, target, metric, interactive, index }}
        />
      ))}
      {interactive ? (
        <input
          className="ade-frame-cursor"
          type="range"
          min={0}
          max={frames.length - 1}
          step={1}
          value={selected}
          aria-label="프레임 탐색"
          aria-valuetext={
            first +
            selected +
            1 +
            "번째 프레임 · " +
            number(frames[selected].ms) +
            " ms"
          }
          onChange={(e) => point(first + e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            if (e.pointerType === "touch" && !e.buttons) return;
            const box = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(
              1,
              Math.max(0, (e.clientX - box.left) / Math.max(1, box.width)),
            );
            point(first + Math.round(ratio * (frames.length - 1)));
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") point(undefined);
          }}
          onFocus={() => point(first + selected)}
          onBlur={() => point(undefined)}
        />
      ) : null}
    </div>
  );
}

export function SavedProfile({ data }: Pick<SurfaceProps, "data">) {
  const raw = data.profile;
  if (!Array.isArray(raw) || !raw.length || raw.length > 900)
    return <p role="alert">표본을 확인할 수 없습니다.</p>;
  try {
    for (let i = 0; i < raw.length; i += 120)
      frameBatch.parse({
        run: "saved",
        first: i,
        frames: raw.slice(i, i + 120),
      });
  } catch {
    return <p role="alert">손상된 표본입니다.</p>;
  }
  return (
    <div className="ade-frame-saved">
      <Summary
        frames={raw}
        first={
          Number((data.environment as { first?: number } | undefined)?.first) ||
          0
        }
        target={fps(data.targetFps)}
        interactive
      />
      <details>
        <summary>측정 조건</summary>
        <pre>{JSON.stringify(data.environment, null, 2)}</pre>
      </details>
    </div>
  );
}

export default function Profiler(props: SurfaceProps) {
  const {
    session,
    objects,
    object,
    data,
    readOnly,
    editing,
    compact,
    full,
    report,
  } = props;
  const graph = channels(session);
  const { inputs, trace } = useInput(props);
  const [busy, lock] = useState(false);
  const target = fps(data.targetFps);
  const wire = graph
    .list()
    .find((w) => w.target === object.id && w.input === "profile");
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const source = wire && index.get(wire.source);
  const choices = editing
    ? [...index.values()]
        .filter((o) => o.id !== object.id)
        .flatMap((o) => {
          const sources = pairs(graph.ports(o.id), profilerPorts);
          return sources.map((pair) => ({
            key: JSON.stringify([o.id, pair.output]),
            id: o.id,
            pair,
            label:
              o.title +
              (sources.length > 1
                ? " · " + (pair.port.title ?? pair.output)
                : ""),
          }));
        })
    : [];
  const selected = wire ? JSON.stringify([wire.source, wire.output]) : "";
  function link(key: string) {
    try {
      const choice = choices.find((v) => v.key === key);
      if (choice) graph.connect(choice.id, object.id, choice.pair, wire);
      else if (!key && wire) graph.remove(wire.id);
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  const status = inputs.profile?.status ?? "unlinked";
  async function save(sample: Trace) {
    if (!source || !wire || busy || readOnly) return;
    lock(true);
    try {
      const config = ade(source);
      const dependencies = [source];
      if (config?.tool === "game") {
        for (const id of [config.sourceId, config.entryId]) {
          if (!id) continue;
          const ref = index.get(String(id));
          if (!ref) throw Error("원본을 열 수 없습니다.");
          dependencies.push(ref);
        }
      }
      const versionsNow = await versions(dependencies);
      const original = assertExecution(session, object.id);
      if (
        fingerprint(original) !== fingerprint(object) ||
        dependencies.some(
          (o) => fingerprint(assertExecution(session, o.id)) !== fingerprint(o),
        ) ||
        graph.read(object.id).trace?.stream !== sample.stream ||
        graph.read(object.id).trace?.run !== sample.run ||
        !graph
          .list()
          .some(
            (w) =>
              w.id === wire.id &&
              w.target === object.id &&
              w.source === source.id,
          )
      )
        throw Error("실행 또는 연결이 바뀌었습니다.");
      const summary = diagnose(sample.frames, target)!;
      const fields = Object.fromEntries(
        metrics.flatMap((k) => {
          const stats = summarize(sample.frames, k);
          return stats ? [[k + "P95", stats.p95]] : [];
        }),
      );
      const environment = {
        client: navigator.userAgent,
        source: source.title,
        port: wire.output,
        first: sample.first,
        run: sample.run,
        target,
        engine: config?.tool === "game" ? (config.engine ?? "three") : null,
        viewport: [innerWidth, innerHeight],
        pixelRatio: devicePixelRatio,
        units: "ms / MiB",
        statistic: "nearest rank p95",
        samples: sample.frames.length,
      };
      const results = record(
        session,
        original,
        source.title + " · 성능",
        summary.detail + " · " + sample.frames.length + "프레임",
        {
          kind: "profile",
          targetFps: target,
          actor: session.auth.user.id,
          sourceVersions: versionsNow,
          profile: sample.frames,
          environment,
          measurements: {
            ...fields,
            count: sample.frames.length,
            slow: summary.slow,
          },
        },
        dependencies,
      );
      results[0].width = 506;
      results[0].height = 476;
      commit(session, results);
      report("");
      revealObject(results[0].id, true, true);
    } catch (e) {
      report(errorText(e));
    } finally {
      lock(false);
    }
  }
  const frames = trace?.frames;
  return (
    <div className="ade-profiler" data-state={status}>
      <div className="ade-frame-caption">
        {editing ? (
          <>
            <select
              aria-label="측정 대상"
              className="ade-source-choice"
              disabled={readOnly}
              value={selected}
              onChange={(e) => link(e.currentTarget.value)}
            >
              <option value="">{wire ? "연결 해제" : "측정 대상"}</option>
              {wire && !choices.some((c) => c.key === selected) ? (
                <option disabled value={selected}>
                  {source?.title ?? "원본 없음"}
                </option>
              ) : null}
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
            {source ? (
              <button
                aria-label="측정 원본"
                title="측정 원본"
                disabled={!source}
                onClick={() => {
                  if (source) revealObject(source.id, false, true);
                }}
              >
                <MoveUpRight size={15} />
              </button>
            ) : null}
            <select
              aria-label="목표 프레임 속도"
              disabled={readOnly}
              value={target}
              onChange={(e) => {
                try {
                  commit(session, [], () =>
                    configure(session, object.id, {
                      targetFps: Number(e.currentTarget.value),
                    }),
                  );
                } catch (error) {
                  report(errorText(error));
                }
              }}
            >
              {[24, 30, 60, 90, 120, 144].map((n) => (
                <option key={n} value={n}>
                  {n} fps
                </option>
              ))}
            </select>
          </>
        ) : (
          <strong>{source?.title ?? object.title}</strong>
        )}
        <small>
          {status !== "connected"
            ? statusLabel[status]
            : number(1000 / target) + " ms"}
        </small>
        {editing ? (
          <button
            aria-label="측정 기록"
            title="측정 기록"
            disabled={busy || !trace || readOnly}
            onClick={() => {
              if (trace) void save(trace);
            }}
          >
            <BookmarkPlus size={16} />
          </button>
        ) : null}
      </div>
      {frames?.length ? (
        compact ? (
          <Series
            frames={frames}
            metric="ms"
            target={target}
            interactive={false}
          />
        ) : (
          <Summary
            frames={frames}
            first={trace?.first}
            target={target}
            interactive={editing}
          />
        )
      ) : (
        <div className="ade-profile-idle">
          <Activity size={33} />
        </div>
      )}
      {editing && full ? (
        <p>
          CPU는 업데이트와 렌더 제출 구간, GPU는 WebGL 쿼리 완료 표본, JS 힙은
          렌더러 측정치입니다. 최근 900프레임에서 각 항목의 유효 표본으로
          계산합니다.
        </p>
      ) : null}
    </div>
  );
}
