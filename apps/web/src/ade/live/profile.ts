import type { FrameBatch, FrameReading } from "@workanything/ade-sdk";
export const counters = {
  ms: "프레임",
  cpu: "CPU",
  gpu: "GPU",
  memory: "JS 힙",
} as const;
export const seriesKeys = {
  ms: "frameTimes",
  cpu: "cpuTimes",
  gpu: "gpuTimes",
  memory: "heap",
} as const;
export type Counter = keyof typeof counters;
export const metrics = Object.keys(counters) as Counter[];
export type Trace = {
  stream: string;
  run: string;
  first: number;
  frames: FrameReading[];
};
export const historyLimit = 900;
export function appendSamples(
  old: Trace | undefined,
  stream: string,
  batch: FrameBatch,
): Trace {
  const { run, first, frames } = batch;
  const offset = old ? old.first + old.frames.length : 0;
  // Avoid mixing runs or drawing a line through gaps in delivery.
  if (!old || old.stream !== stream || old.run !== run || first > offset)
    return { stream, run, first, frames };
  const skip = offset - first;
  if (skip >= frames.length) return old;
  const next = [...old.frames, ...frames.slice(skip)].slice(-historyLimit);
  return {
    stream,
    run,
    first: first + frames.length - next.length,
    frames: next,
  };
}
export function summarize(frames: FrameReading[], counter: Counter) {
  const readings = frames.flatMap((o) => {
    const n = o[counter];
    return typeof n === "number" && Number.isFinite(n) && n >= 0 ? [n] : [];
  });
  const sorted = readings.slice().sort((a, b) => a - b);
  if (!sorted.length) return;
  return {
    readings,
    p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
    median: sorted[Math.ceil(0.5 * sorted.length) - 1],
    max: sorted[sorted.length - 1],
  };
}
export function diagnose(frames: FrameReading[], target: number) {
  const ms = summarize(frames, "ms");
  if (!ms || !Number.isFinite(target) || target <= 0) return;
  const cpu = summarize(frames, "cpu"),
    gpu = summarize(frames, "gpu");
  const budget = 1000 / target,
    slow = frames.filter((o) => o.ms > budget + 0.1).length;
  const p95 = ms.p95;
  const detail =
    p95 <= budget + 0.1
      ? "목표 시간 이내"
      : cpu && gpu && cpu.p95 > budget && gpu.p95 > budget
        ? "CPU·GPU 모두 한도 초과"
        : cpu && cpu.p95 > budget
          ? "CPU 구간 확인"
          : gpu && gpu.p95 > budget
            ? "GPU 구간 확인"
            : !cpu || !gpu
              ? "추가 측정 필요"
              : "프레임 간 대기 확인";
  return { p95, budget, slow, detail };
}
