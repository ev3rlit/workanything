import type { Capability, Render, Simulation, Result } from "./client";
import { request } from "../../../../compute-host/protocol";

export type Part = Render | Simulation;
export type Assignment = { device: string; input: Part };
export function accepts(c: Capability, input: Part) {
  if (input.kind === "simulation")
    return !!c.simulation && c.simulation.maxSamples >= input.samples;
  return (
    c.render?.engine === input.engine &&
    c.render.scenes.some(
      (s) =>
        s.name === input.scene &&
        s.revision === input.revision &&
        input.frame >= s.first &&
        input.frame <= s.last,
    )
  );
}
export function plan(inputs: Part[], machines: Capability[]): Assignment[] {
  if (!inputs.length || inputs.length > 64)
    throw Error("한 묶음에 1~64개 작업을 보낼 수 있습니다.");
  const planned = new Map<string, number>();
  const load = (m: Capability) =>
    (m.busy + m.pending + (planned.get(m.device) ?? 0)) / m.slots;
  return inputs.map((input) => {
    if (!request.safeParse(input).success)
      throw Error("작업 범위를 확인하세요.");
    const available = machines
      .filter((c) => accepts(c, input))
      .sort((a, b) => load(a) - load(b));
    if (!available.length)
      throw Error(
        input.kind === "render"
          ? "같은 장면 버전과 프레임을 허용한 기기가 없습니다."
          : "표본 수를 줄이거나 기기 한도를 확인하세요.",
      );
    const device = available[0].device;
    planned.set(device, 1 + (planned.get(device) ?? 0));
    return { device, input };
  });
}
export function partition(
  input: Omit<Simulation, "offset">,
  count: number,
): Simulation[] {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 64 ||
    count > input.samples
  )
    throw Error("분할 수를 확인하세요.");
  const at = (i: number) => Math.floor((i * input.samples) / count);
  return Array.from({ length: count }, (_, i) => ({
    ...input,
    offset: at(i),
    samples: at(i + 1) - at(i),
  }));
}

export type Sample = {
  input: Simulation;
  result: Extract<Result, { kind: "simulation" }>;
};
export function summary(input: Sample[]) {
  const sorted = input.slice().sort((a, b) => a.input.offset - b.input.offset);
  let count = 0,
    sum = 0,
    sumSquares = 0,
    min = Infinity,
    max = -Infinity;
  const config = sorted[0]?.input;
  if (!config) return;
  for (const { input, result } of sorted) {
    if (
      input.offset !== count ||
      input.samples !== result.samples ||
      input.seed !== config.seed ||
      input.height !== config.height ||
      input.gravity !== config.gravity ||
      input.variation !== config.variation
    )
      return;
    count += result.samples;
    sum += result.sum;
    sumSquares += result.sumSquares;
    min = Math.min(min, result.min);
    max = Math.max(max, result.max);
  }
  const mean = sum / count;
  const { height, gravity, variation: v } = config;
  const expected =
    Math.sqrt((2 * height) / gravity) *
    (!v ? 1 : ((1 + v) ** 1.5 - (1 - v) ** 1.5) / (3 * v));
  return {
    count,
    min,
    max,
    mean,
    stdev: Math.sqrt(Math.max(0, sumSquares / count - mean ** 2)),
    expected,
  };
}
