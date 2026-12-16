import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import { Guard } from "../widgets";
import { ade, assertExecution, commit, record } from "../model";
import { versions } from "../versions";
import { derived } from "../art/store";
import type { SurfaceProps } from "../types";
import { useDevices, type Device } from "./client";
import {
  complete,
  ongoing,
  retryable,
  status,
  type Work,
  type useQueue,
} from "./queue";
import { accepts, summary } from "./plan";

export function blobOf(task?: Work) {
  return task?.result?.kind === "render" ? task.result.file : undefined;
}
export function Frame({ file, label }: { file: Blob; label: string }) {
  const [url, change] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(file);
    change(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url ? <img src={url} alt={label} draggable={false} /> : null;
}
export function statsOf(tasks: Work[]) {
  if (!complete(tasks)) return;
  return summary(
    tasks.flatMap((t) =>
      t.input.kind === "simulation" && t.result?.kind === "simulation"
        ? [{ input: t.input, result: t.result }]
        : [],
    ),
  );
}
export function mark(task: Work) {
  const input = task.input;
  return input.kind === "render"
    ? input.frame + " f"
    : (input.offset + 1).toLocaleString() +
        "–" +
        (input.offset + input.samples).toLocaleString();
}
function Compare({ task, tasks }: { task: Work; tasks: Work[] }) {
  const [ref, pick] = useState("");
  const [split, move] = useState(50);
  const file = blobOf(task),
    other = blobOf(tasks.find((t) => t.id === ref));
  const list = tasks.filter((t) => t !== task && blobOf(t));
  if (!file) return null;
  return (
    <>
      <div className="ade-render-stage">
        <Frame file={file} label={"렌더 " + mark(task)} />
        {other && ref !== task.id ? (
          <>
            <div style={{ clipPath: "inset(0 " + (100 - split) + "% 0 0)" }}>
              <Frame file={other} label="비교 프레임" />
            </div>
            <i style={{ left: split + "%" }} />
            <input
              type="range"
              aria-label="프레임 비교 위치"
              min={0}
              max={100}
              value={split}
              onChange={(e) => move(e.target.valueAsNumber)}
            />
          </>
        ) : null}
      </div>
      {list.length ? (
        <select
          aria-label="비교 프레임"
          value={task.id === ref ? "" : ref}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">단일 프레임</option>
          {list.map((w) => (
            <option key={w.id} value={w.id}>
              {mark(w) + " 비교"}
            </option>
          ))}
        </select>
      ) : null}
    </>
  );
}
function failedChoices(devices: Device[], current: Work) {
  return devices.filter((d) => accepts(d.info, current.input));
}

type Queue = ReturnType<typeof useQueue>["queue"];
export function Results({
  props,
  queue,
  jobs,
  tasks,
  selected,
  select,
}: {
  props: SurfaceProps;
  queue: Queue;
  jobs: Work[];
  tasks: Work[];
  selected?: Work;
  select: (id: string) => void;
}) {
  const [playing, play] = useState(false);
  const [alternative, choose] = useState("");
  const devices = useDevices(props.session);
  const stats = statsOf(tasks);
  const ready = complete(tasks);
  const show = selected ?? tasks[0];
  const switchTo = (id: string) => {
    play(false);
    select(id);
  };
  const frame = show?.input.kind === "render";
  const animation = ready && frame && tasks.length > 1;
  useEffect(() => {
    if (!animation || !props.active || !props.editing) {
      play(false);
      return;
    }
    if (!playing) return;
    const timer = setTimeout(
      () => select(tasks[(tasks.indexOf(show) + 1) % tasks.length].id),
      180,
    );
    return () => clearTimeout(timer);
  }, [tasks, show, playing, props.active, props.editing, animation]);
  if (!show)
    return <div className="ade-device-empty">대기열이 비어 있습니다.</div>;
  const host = devices.find((d) => d.info.device === show.device);
  const group = show.batch.group;
  const destinations = failedChoices(devices, show);
  const target =
    destinations.find((d) => d.info.device === alternative) ?? destinations[0];
  const key = frame ? show.row?.digest : group;
  const saved = props.objects.find(
    (o) =>
      key &&
      ade(o)?.sourceId === props.object.id &&
      ade(o)?.computation === key,
  );
  const check = () => {
    assertExecution(props.session, props.object.id);
    if (
      queue.read().find((w) => w.id === show.id) !== show ||
      props.session
        .snapshot()
        .objects.some(
          (o) =>
            ade(o)?.sourceId === props.object.id && ade(o)?.computation === key,
        )
    )
      throw Error("작업이 바뀌었거나 이미 저장되었습니다.");
  };
  async function save() {
    check();
    if (show.input.kind === "render" && show.result?.kind === "render") {
      if (!host || !accepts(await host.refresh(), show.input))
        throw Error("장면 원본과 연결을 확인하세요.");
      const { file, sha256, version } = show.result;
      const input = show.input;
      const item = await derived(props, file, {
        kind: "render-frame",
        title: input.scene + " · " + input.frame + " f",
        validate: () => {
          check();
          host.signal.throwIfAborted();
        },
        fields: {
          computation: key,
          conditions: { ...input, version, sha256, elapsedMs: elapsed(show) },
        },
      });
      revealObject(item.id, true);
    } else if (stats) {
      const sourceVersions = await versions([props.object]);
      check();
      const conditions = tasks.map((t) => ({
        input: t.input,
        elapsedMs: elapsed(t),
        digest: t.row?.digest,
        result: t.result,
      }));
      const text = [
        "평균 " + stats.mean.toFixed(6) + " s",
        "이론 " + stats.expected.toFixed(6) + " s",
        "표준편차 " + stats.stdev.toFixed(6) + " s",
        stats.count.toLocaleString() + "개",
      ].join("\n");
      const records = record(props.session, props.object, "자유 낙하", text, {
        kind: "compute-result",
        stats,
        conditions,
        computation: key,
        sourceVersions,
      });
      commit(props.session, records);
      revealObject(records[0].id, true);
    }
  }
  return (
    <div className="ade-machines-review">
      <div className="ade-machines-jobs" role="group" aria-label="배정된 작업">
        {tasks.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={show.id === t.id}
            onClick={() => switchTo(t.id)}
            data-phase={t.phase}
          >
            <span>
              {mark(t)}
              <small>{t.name}</small>
            </span>
            <small>{status(t)}</small>
          </button>
        ))}
      </div>
      <section>
        {frame && show.result ? (
          <Compare task={show} tasks={tasks} />
        ) : stats ? (
          <div className="ade-simulation-result">
            <output aria-label="평균 낙하 시간">
              {stats.mean.toFixed(6)} s
            </output>
            <small>
              이론 {stats.expected.toFixed(6)} s · σ {stats.stdev.toFixed(6)} s
            </small>
            <small>
              {stats.count.toLocaleString()}개 · {tasks.length}분할
            </small>
          </div>
        ) : (
          <div className="ade-device-empty" role="status">
            {ongoing(show) ? (
              <progress
                max={show.batch.size}
                value={tasks.filter((w) => w.result).length}
              />
            ) : null}
            <span>{status(show)}</span>
            {tasks.length !== show.batch.size ? (
              <small>
                기기 이력 {tasks.length}/{show.batch.size}
              </small>
            ) : null}
          </div>
        )}
        <footer>
          {animation ? (
            <button
              type="button"
              title={playing ? "일시 정지" : "재생"}
              aria-label={playing ? "일시 정지" : "재생"}
              onClick={() => play(!playing)}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
          ) : null}
          {show.result ? <small>{elapsed(show)} ms</small> : null}
          {retryable(show) ? (
            <>
              <select
                aria-label="재시도 기기"
                disabled={!target}
                value={target?.info.device ?? ""}
                onChange={(e) => choose(e.target.value)}
              >
                {destinations.map((d) => (
                  <option key={d.info.device} value={d.info.device}>
                    {d.info.name}
                  </option>
                ))}
              </select>
              <Guard
                report={props.report}
                disabled={!target || props.readOnly}
                run={() => {
                  queue.retry(show, target!.info.device);
                  select("");
                }}
              >
                <RotateCcw size={13} />
                재시도
              </Guard>
            </>
          ) : show.phase === "lost" && show.row?.status !== "done" ? (
            <Guard
              report={props.report}
              run={() => queue.resume(show)}
              disabled={!host || props.readOnly}
            >
              다시 연결
            </Guard>
          ) : null}
          {saved ? (
            <button onClick={() => revealObject(saved.id, true)}>
              저장본
              <ArrowUpRight size={14} />
            </button>
          ) : !playing && ((frame && show.result) || stats) ? (
            <Guard
              primary
              disabled={props.readOnly || (frame && !host)}
              run={save}
              report={props.report}
            >
              {frame ? "프레임 저장" : "결과 저장"}
            </Guard>
          ) : null}
        </footer>
        <details>
          <summary>
            작업 조건
            <ChevronDown size={12} />
          </summary>
          <pre>{JSON.stringify(show.input, null, 2)}</pre>
          {jobs
            .filter(
              (w) =>
                w.batch.group === group &&
                w.batch.index === show.batch.index &&
                w !== show,
            )
            .map((t) => (
              <p key={t.id}>
                {t.name} · {status(t)}
              </p>
            ))}
        </details>
      </section>
    </div>
  );
}
export function elapsed(w: Work) {
  return w.row?.ended && w.row.started
    ? Math.max(0, w.row.ended - w.row.started)
    : 0;
}
