import { useEffect, useMemo, useState } from "react";
import { Monitor, Square } from "lucide-react";
import type { SurfaceProps } from "../types";
import { revealObject } from "../../objectSearch";
import { ade } from "../model";
import { Workspace } from "../workbench";
import { Guard } from "../widgets";
import { devicePorts } from "../channels/contracts";
import { reading, usePorts } from "../channels/usePorts";
import { useDevices } from "./client";
import { tasksFor, ongoing, useQueue, status } from "./queue";
import { Hosts } from "./Pair";
import { Planner, usePlanner, type InputSignals } from "./Planner";
import { Results, Frame, blobOf, statsOf, elapsed, mark } from "./Results";
import type { Assignment } from "./plan";
import "./devices.css";

const modes = {
  machines: "실행 기기",
  render: "Blender",
  simulation: "낙하 실험",
  queue: "대기열",
};
export default function Devices(props: SurfaceProps) {
  const { session, object, editing, active, readOnly, focusButton, report } =
    props;
  const devices = useDevices(session);
  const simulation = usePlanner();
  const render = usePlanner();
  const { queue, jobs } = useQueue(session, object.id);
  const [mode, change] = useState<keyof typeof modes>("machines");
  const [group, choose] = useState("");
  const [picked, select] = useState("");
  const groups = useMemo(
    () => Array.from(new Set(jobs.map((t) => t.batch.group))),
    [jobs],
  );
  const current = groups.includes(group) ? group : groups[0];
  const tasks = useMemo(() => tasksFor(jobs, current), [jobs, current]);
  const running = tasks.some(ongoing);
  const selected = tasks.find((t) => t.id === picked) ?? tasks[0];
  const file = blobOf(selected);
  const stats = useMemo(() => statsOf(tasks), [tasks]);
  const saved = props.objects.filter(
    (t) => ade(t)?.sourceId === object.id && !!ade(t)?.computation,
  );
  const [signals, set] = useState<InputSignals>({});
  const ports = usePorts(props, devicePorts, (port) => {
    const off1 = port.subscribe("frame", (frame) =>
      set((previous) => ({ ...previous, frame })),
    );
    const off2 = port.subscribe("gravity", (gravity) =>
      set((previous) => ({ ...previous, gravity })),
    );
    return () => {
      off1();
      off2();
    };
  });
  const connected =
    !!selected && devices.some((d) => d.info.device === selected.device);
  const complete = tasks.filter((t) => t.result).length;
  const requestedFrame = reading(signals.frame);
  const requestedGravity = reading(signals.gravity);
  useEffect(() => {
    const port = ports.current;
    if (!port) return;
    const activeValue = connected && selected.result;
    if (
      activeValue &&
      selected.result?.kind === "render" &&
      (!signals.frame ||
        signals.frame.status === "unlinked" ||
        requestedFrame === selected.result.frame)
    )
      port.publish("rendered", selected.result.frame);
    else port.clear("rendered");
    if (
      stats &&
      connected &&
      tasks.every((t) => devices.some((d) => d.info.device === t.device)) &&
      selected.input.kind === "simulation" &&
      (!signals.gravity ||
        signals.gravity.status === "unlinked" ||
        requestedGravity === selected.input.gravity)
    )
      port.publish("mean", stats.mean);
    else port.clear("mean");
    if (activeValue) port.publish("duration", elapsed(selected));
    else port.clear("duration");
    if (connected) port.publish("completed", complete);
    else port.clear("completed");
  }, [
    active,
    session,
    object.id,
    selected,
    stats,
    devices,
    connected,
    complete,
    signals,
  ]);
  function go(next: keyof typeof modes) {
    change(next);
    report("");
  }
  const send = async (plan: Assignment[]) => {
    if (!active || readOnly) return;
    const id = await queue.start(plan);
    choose(id);
    select("");
    go("queue");
  };
  if (!editing)
    return (
      <div className="ade-device-preview">
        {file && active ? (
          <Frame file={file} label={mark(selected)} />
        ) : stats ? (
          <output>{stats.mean.toFixed(4)} s</output>
        ) : (
          <>
            <Monitor size={32} strokeWidth={1.3} />
            <strong>{object.title}</strong>
          </>
        )}
        {selected ? (
          <small>
            {selected.name} · {status(selected)} · {complete}/
            {selected.batch.size}
          </small>
        ) : devices.length ? (
          <small>{devices.map((d) => d.info.name).join(" · ")}</small>
        ) : null}
      </div>
    );
  return (
    <div className="ade-devices">
      <Workspace name="기기 작업" choices={modes} mode={mode} onChange={go}>
        {mode === "queue" && groups.length > 1 ? (
          <select
            aria-label="작업 묶음"
            value={current}
            onChange={(e) => {
              choose(e.target.value);
              select("");
            }}
          >
            {groups.map((id, i) => {
              const task = jobs.find((t) => t.batch.group === id)!;
              return (
                <option key={id} value={id}>
                  {(task.input.kind === "render" ? task.input.scene : "낙하") +
                    " · " +
                    (groups.length - i)}
                </option>
              );
            })}
          </select>
        ) : null}
        {mode === "queue" && running ? (
          <Guard
            title="묶음 중단"
            report={report}
            run={() => queue.cancel(current)}
            disabled={readOnly}
          >
            <Square size={13} />
          </Guard>
        ) : null}
        {mode === "queue" &&
        tasks.some((t) => t.phase === "lost" && t.row?.status === "done") ? (
          <Guard
            report={report}
            run={() => queue.receive(current)}
            disabled={readOnly}
          >
            결과 받기
          </Guard>
        ) : null}
        {mode !== "queue" && running ? (
          <button onClick={() => go("queue")}>
            {complete}/{tasks.length}
          </button>
        ) : null}
        {mode === "machines" && saved.length ? (
          <select
            aria-label="저장한 결과"
            value=""
            onChange={(e) => revealObject(e.target.value, true)}
          >
            <option value="" disabled>
              저장한 결과
            </option>
            {saved.map((o) => (
              <option value={o.id} key={o.id}>
                {o.title}
              </option>
            ))}
          </select>
        ) : null}
        {focusButton}
      </Workspace>
      {mode === "machines" ? (
        <Hosts
          props={props}
          recover={async (device) => {
            await queue.recover(device);
            choose("");
            select("");
            go("queue");
          }}
        />
      ) : mode === "queue" ? (
        <Results {...{ props, queue, jobs, tasks, selected, select }} />
      ) : (
        <Planner
          key={mode}
          draft={mode === "simulation" ? simulation : render}
          devices={devices}
          signals={signals}
          mode={mode}
          disabled={readOnly || running}
          send={send}
          report={report}
        />
      )}
    </div>
  );
}
