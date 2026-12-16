import { z } from "zod";
import { checkGraph } from "../graphLayout";
import { canonical } from "../model";

export const lanes = {
  queue: "예정",
  working: "진행",
  review: "검토",
  done: "완료",
};
export const priorities = { high: "높음", medium: "보통", low: "낮음" };
const id = z.string().min(1).max(160);
const refs = z
  .array(id)
  .max(48)
  .refine((ids) => new Set(ids).size === ids.length);
export const entry = z.object({
  id,
  title: z.string().trim().min(1).max(160),
  story: z.string().max(4000).default(""),
  criteria: z.string().max(4000).default(""),
  checks: z.string().max(4000).default(""),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
  lane: z.enum(["queue", "working", "review", "done"]).default("queue"),
  owner: z.string().max(100).default(""),
  effort: z.number().int().min(1).max(3650).default(2),
  depends: refs.default([]),
  screens: refs.default([]),
  code: refs.default([]),
  tests: refs.default([]),
  history: refs.default([]),
});
export type Requirement = z.infer<typeof entry>;
export const backlog = z.array(entry).max(120).default([]);
export const arrows = (rows: Requirement[]) =>
  rows.flatMap((row) => row.depends.map((from) => ({ from, to: row.id })));
export function requirements(value: unknown) {
  const parsed = backlog.safeParse(value);
  if (!parsed.success)
    throw Error("제목·소요 일수·연결을 확인하세요. 최대 120개 항목입니다.");
  checkGraph(parsed.data, arrows(parsed.data));
  return parsed.data;
}
export const capacity = z.object({
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((d) => {
      const stamp = Date.parse(d);
      return (
        Number.isFinite(stamp) &&
        new Date(stamp).toISOString().slice(0, 10) === d
      );
    })
    .default("2026-01-01"),
  people: z.number().int().min(1).max(100).default(2),
  rate: z.number().min(0).max(1e9).default(300000),
  buffer: z.number().min(0).max(300).default(0),
  fixed: z.number().min(0).max(1e12).default(0),
});
export type Capacity = z.infer<typeof capacity>;
export function conditions(raw: unknown, inputs: Record<string, number> = {}) {
  const data = capacity.parse(raw ?? {});
  const value = capacity.safeParse({ ...data, ...inputs });
  if (!value.success)
    throw Error(
      "인원 1~100명(정수), 예비 일수 0~300%, 일 단가 0~10억 원 범위에서 조절하세요.",
    );
  return value.data;
}
export function workday(start: string, offset: number) {
  const date = new Date(start + "T00:00:00Z");
  let d = date.getUTCDay();
  if (d === 6 || !d) date.setUTCDate(date.getUTCDate() + (d === 6 ? 2 : 1));
  d = date.getUTCDay();
  date.setUTCDate(
    date.getUTCDate() + offset + 2 * Math.floor((d - 1 + offset) / 5),
  );
  return date.toISOString().slice(0, 10);
}
export type Slot = {
  id: string;
  title: string;
  start: number;
  end: number;
  duration: number;
  worker: number;
  cost: number;
  from: string;
  to: string;
};
export function schedule(tasks: Requirement[], raw: Capacity) {
  const config = capacity.parse(raw),
    { people, rate, buffer, fixed } = config;
  const done = new Map<string, Slot>();
  const free = Array.from({ length: people }, () => 0);
  const priority = { high: 0, medium: 1, low: 2 };
  // Each work package is indivisible. Always allocate the first free lane.
  // Ties use priority then the author's order. Named owners cannot overlap.
  const owners = new Map<string, number>();
  let duration = 0,
    effort = 0;
  while (done.size < tasks.length) {
    const day = Math.min(...free),
      worker = free.indexOf(day);
    const eligible = tasks
      .filter((r) => !done.has(r.id) && r.depends.every((id) => done.has(id)))
      .map((row) => ({
        row,
        at: Math.max(
          day,
          ...row.depends.map((id) => done.get(id)!.end),
          row.owner ? (owners.get(row.owner) ?? 0) : 0,
        ),
      }))
      .sort(
        (a, b) =>
          a.at - b.at || priority[a.row.priority] - priority[b.row.priority],
      );
    if (!eligible.length)
      throw Error("담당·선행 조건에 누락 또는 순환이 있습니다.");
    const { row, at: start } = eligible[0];
    const days = Math.ceil((row.effort * (100 + buffer)) / 100);
    const end = start + days;
    done.set(row.id, {
      id: row.id,
      title: row.title,
      start,
      end,
      duration: days,
      worker: worker + 1,
      cost: days * rate,
      from: workday(config.start, start),
      to: workday(config.start, end - 1),
    });
    if (row.owner) owners.set(row.owner, end);
    free[worker] = end;
    effort += days;
    duration = Math.max(duration, end);
  }
  const slots = [...done.values()];
  return {
    config,
    slots,
    days: duration,
    effort,
    cost: effort * rate + fixed,
    finish: workday(config.start, Math.max(0, duration - 1)),
    complete: tasks.filter((r) => r.lane === "done").length,
  };
}
export type Estimate = ReturnType<typeof schedule>;
export function forecast(
  data: { requirements?: unknown; capacity?: unknown },
  inputs: Record<string, number> = {},
) {
  const rows = requirements(data.requirements);
  const config = conditions(data.capacity, inputs);
  return schedule(rows, config);
}
export function taskFingerprint(item: Requirement) {
  return canonical({
    title: item.title,
    story: item.story,
    criteria: item.criteria,
    checks: item.checks,
    code: item.code,
    screens: item.screens,
  });
}
