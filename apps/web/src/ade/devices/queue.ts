import { useSyncExternalStore } from "react";
import type { DocumentSession } from "../../document";
import { assertExecution, errorText, sha256 } from "../model";
import {
  registry,
  inputHash,
  DeviceFailure,
  failure,
  type Device,
  type Batch,
  type Job,
  type Result,
} from "./client";
import { accepts, type Assignment, type Part } from "./plan";

export type Work = {
  id: string;
  device: string;
  name: string;
  input: Part;
  batch: Batch;
  row?: Job;
  result?: Result;
  phase: "sending" | "polling" | "stopping" | "lost" | "refused" | "complete";
  issue?: string;
};
export const ongoing = (task: Work) =>
  ["sending", "polling", "stopping"].includes(task.phase);
export const retryable = (task: Work) =>
  task.phase === "refused" ||
  (task.phase === "complete" && task.row?.status !== "done");
export const tasksFor = (jobs: Work[], group: string) => {
  const map = new Map<number, Work>();
  for (const task of jobs)
    if (task.batch.group === group && !map.has(task.batch.index))
      map.set(task.batch.index, task);
  return [...map.values()].sort((a, b) => a.batch.index - b.batch.index);
};
export const complete = (batch: Work[]) =>
  !!batch.length &&
  batch.length === batch[0].batch.size &&
  batch.every((w) => w.phase === "complete" && w.result);
export function status(item: Work) {
  if (item.issue) return item.issue;
  if (item.phase === "sending") return "보내는 중";
  if (item.phase === "stopping") return "중단 요청 중";
  if (item.phase === "complete")
    return item.result ? "완료" : item.row ? failure(item.row) : "실패";
  if (item.phase === "lost") return "연결 끊김";
  return item.row?.status === "queued"
    ? "대기 중"
    : item.row?.status === "done"
      ? "받는 중"
      : "실행 중";
}
async function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
  });
}
async function limited<T>(items: T[], fn: (item: T) => Promise<void>) {
  let at = 0;
  async function run() {
    while (at < items.length) await fn(items[at++]);
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, run));
}

/** A canvas owns observations, never credentials or executable instructions. */
class WorkQueue {
  private items: Work[] = [];
  private listeners = new Set<() => void>();
  private monitors = new Map<string, AbortController>();
  private disposed = false;
  private scope: Promise<string>;
  private session: DocumentSession;
  private owner: string;
  constructor(session: DocumentSession, owner: string) {
    this.session = session;
    this.owner = owner;
    this.scope = sha256(
      JSON.stringify([session.auth.user.id, session.canvasId, owner]),
    );
    const stop = session.subscribe(() => {
      if (!this.items.length) return;
      try {
        assertExecution(session, owner);
      } catch {
        this.forget();
      }
    });
    session.doc.once("destroy", () => {
      this.disposed = true;
      stop();
      this.forget();
      this.listeners.clear();
    });
  }
  private forget() {
    for (const c of this.monitors.values()) c.abort();
    this.monitors.clear();
    this.items = [];
    this.notify();
  }
  private check() {
    if (this.disposed) throw Error("캔버스가 닫혔습니다.");
    assertExecution(this.session, this.owner);
  }
  private device(id: string) {
    this.check();
    const match = registry(this.session)
      .list()
      .find((d) => d.info.device === id);
    if (!match) throw Error("원래 기기를 다시 연결하세요.");
    return match;
  }
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };
  read = () => this.items;
  private notify() {
    for (const callback of this.listeners) callback();
  }
  private update(id: string, next: Partial<Work>) {
    this.items = this.items.map((t) => (t.id === id ? { ...t, ...next } : t));
    this.notify();
  }
  private create({ device, input }: Assignment, batch: Batch): Work {
    const { info } = this.device(device);
    if (!accepts(info, input))
      throw Error("기기 설정이나 원본이 바뀌었습니다.");
    return {
      id: crypto.randomUUID(),
      device,
      name: info.name,
      input,
      batch,
      phase: "sending",
    };
  }
  async start(plan: Assignment[]) {
    const scope = await this.scope,
      group = crypto.randomUUID();
    this.check();
    if (this.items.some(ongoing))
      throw Error("현재 묶음이 끝난 다음 실행하세요.");
    if (plan.length < 1 || plan.length > 64)
      throw Error("분할 범위를 확인하세요.");
    const tasks = plan.map((item, index) =>
      this.create(item, { scope, group, index, size: plan.length }),
    );
    this.items = [
      ...tasks,
      ...this.items.slice(0, 128).map((work) =>
        work.result?.kind === "render"
          ? {
              ...work,
              result: undefined,
              phase: "lost" as const,
              issue: "기기에 저장됨",
            }
          : work,
      ),
    ];
    this.notify();
    void limited(tasks, (t) => this.track(t, "start"));
    return group;
  }
  retry(task: Work, device: string) {
    if (
      !retryable(task) ||
      this.items.find(
        (w) =>
          w.batch.group === task.batch.group &&
          w.batch.index === task.batch.index,
      ) !== task
    )
      throw Error("작업 상태를 다시 확인하세요.");
    const next = this.create({ device, input: task.input }, task.batch);
    this.items = [next, ...this.items];
    this.notify();
    void this.track(next, "start");
  }
  resume(task: Work) {
    if (task.phase !== "lost") return;
    this.device(task.device);
    void this.track(task, "resume");
  }
  async recover(device: Device) {
    const scope = await this.scope;
    this.device(device.info.device);
    const saved = await device.list(scope);
    if (this.device(device.info.device) !== device) return;
    const fresh: Work[] = [];
    for (const { job: row, batch, input } of saved) {
      if (
        batch.scope !== scope ||
        row.kind !== input.kind ||
        row.digest !== (await inputHash(input))
      )
        throw Error("작업 이력이 일치하지 않습니다.");
      if (this.items.some((t) => t.id === row.id)) continue;
      fresh.push({
        id: row.id,
        row,
        batch,
        input,
        name: device.info.name,
        device: device.info.device,
        phase: "lost",
      });
    }
    if (this.device(device.info.device) !== device) return;
    this.items = [
      ...fresh.filter((f) => !this.items.some((i) => i.id === f.id)),
      ...this.items,
    ].sort(
      (a, b) => (b.row?.created ?? Infinity) - (a.row?.created ?? Infinity),
    );
    this.notify();
    // Results are pulled only on demand. Reading a queue cannot replay a task.
    void limited(
      this.items.filter(
        (t) =>
          t.device === device.info.device &&
          t.phase === "lost" &&
          t.row &&
          t.row.status !== "done",
      ),
      (t) => this.track(t, "read"),
    );
  }
  async receive(group: string) {
    this.check();
    const batch = tasksFor(this.items, group);
    await limited(
      batch.filter((w) => w.phase === "lost"),
      (t) => this.track(t, "read"),
    );
  }
  cancel(group: string) {
    this.check();
    for (const work of tasksFor(this.items, group)) {
      if (!ongoing(work) && work.phase !== "lost") continue;
      if (work.phase === "sending" && !this.monitors.has(work.id)) {
        this.update(work.id, { phase: "refused", issue: "전송 전 취소됨" });
      } else void this.track(work, "stop");
    }
  }
  private async track(
    task: Work,
    action: "start" | "resume" | "stop" | "read",
  ) {
    const { id, input, batch, device } = task;
    if (
      this.disposed ||
      !this.items.some((w) => w.id === id) ||
      (action === "start" &&
        this.items.find((t) => t.id === id)?.phase !== "sending")
    )
      return;
    this.monitors.get(id)?.abort();
    const guard = new AbortController();
    this.monitors.set(id, guard);
    const active = () =>
      !guard.signal.aborted && this.monitors.get(id) === guard;
    this.update(id, {
      phase:
        action === "stop"
          ? "stopping"
          : action === "start"
            ? "sending"
            : "polling",
      issue: undefined,
    });
    let submitted = false;
    try {
      const host = this.device(device);
      const signal = AbortSignal.any([guard.signal, host.signal]);
      const submit = () => host.status(id, input, batch, false, signal);
      const read = () => host.status(id, undefined, undefined, false, signal);
      const digest = await inputHash(input);
      signal.throwIfAborted();
      this.check();
      let row: Job;
      if (action === "start") row = await submit();
      else if (action === "stop")
        row = await host.status(id, undefined, undefined, true, signal);
      else {
        try {
          row = await read();
        } catch (err) {
          if (!(
            err instanceof DeviceFailure &&
            err.status === 404 &&
            action === "resume"
          ))
            throw err;
          this.check();
          row = await submit();
        }
      }
      submitted = true;
      let previous = "";
      for (;;) {
        if (!active()) return;
        signal.throwIfAborted();
        this.check();
        if (row.digest !== digest || row.kind !== input.kind)
          throw Error("다른 조건의 작업입니다.");
        if (previous !== row.status)
          this.update(id, {
            row,
            phase: action === "stop" ? "stopping" : "polling",
          });
        if (row.status === "done") {
          const result = await host.result(row, input, signal);
          if (active()) {
            this.check();
            this.update(id, { row, phase: "complete", result });
          }
          return;
        }
        if (row.status !== "running" && row.status !== "queued") {
          this.update(id, { row, phase: "complete" });
          return;
        }
        previous = row.status;
        await pause(350, signal);
        row = await read();
      }
    } catch (err) {
      if (!active()) return;
      const refused =
        !submitted &&
        action === "start" &&
        err instanceof DeviceFailure &&
        [400, 403, 413, 429, 507].includes(err.status);
      const issue =
        guard.signal.aborted || err instanceof DOMException
          ? "연결 끊김"
          : errorText(err);
      this.update(id, { phase: refused ? "refused" : "lost", issue });
    } finally {
      if (active()) this.monitors.delete(id);
    }
  }
}
const queues = new WeakMap<DocumentSession, Map<string, WorkQueue>>();
export function useQueue(session: DocumentSession, id: string) {
  let all = queues.get(session);
  if (!all) {
    all = new Map();
    queues.set(session, all);
  }
  let queue = all.get(id);
  if (!queue) {
    queue = new WorkQueue(session, id);
    all.set(id, queue);
  }
  const jobs = useSyncExternalStore(queue.subscribe, queue.read);
  return { queue, jobs };
}
