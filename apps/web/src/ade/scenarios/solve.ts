import { probability } from "../math/experiments";
import { parameters, type Model } from "./schema";

type Values = Record<string, number | number[]>;
export type Run = {
  model: Model;
  params: Record<string, number>;
  values: Values;
  axis: string;
  curves: string[];
};
function linspace(end: number, segments = 500) {
  return Array.from({ length: segments + 1 }, (_, i) => (end * i) / segments);
}
export function solve(
  model: Model,
  saved: unknown,
  linked: Record<string, number> = {},
): Run {
  const params = parameters(model, saved, linked);
  const base = { model, params, axis: "time" };
  if (model === "rc") {
    const { resistance: r, capacity: c, voltage: v, initial: v0, end } = params;
    const constant = (r * c) / 1000,
      cutoff = 1000 / (2 * Math.PI * constant);
    const time = linspace(end);
    const samples = time.map((t) => v0 + (v0 - v) * Math.expm1(-t / constant));
    const current = time.map(
      (t) => ((1000 * (v - v0)) / r) * Math.exp(-t / constant),
    );
    return {
      ...base,
      curves: ["samples", "current"],
      values: {
        time,
        samples,
        current,
        constant,
        cutoff,
        final: samples.at(-1)!,
      },
    };
  }
  if (model === "fall") {
    const { height: h, gravity: g } = params;
    const duration = Math.sqrt((2 * h) / g),
      time = linspace(duration);
    const speed = time.map((t) => t * g);
    const samples = time.map((t) => Math.max(0, h - g * t * t * 0.5));
    samples[samples.length - 1] = 0;
    return {
      ...base,
      curves: ["samples", "speed"],
      values: { samples, speed, time, duration, final: duration * g },
    };
  }
  if (model === "flow") {
    const { months, deposit, rate, monthly } = params;
    const time = linspace(months, months);
    const principal = time.map((t) => deposit + monthly * t);
    const samples = [deposit];
    for (let i = 1; i <= months; i++)
      samples.push(samples[i - 1] * (1 + rate / 1200) + monthly);
    const final = samples.at(-1)!;
    return {
      ...base,
      curves: ["samples", "principal"],
      values: {
        samples,
        principal,
        time,
        final,
        interest: final - principal.at(-1)!,
      },
    };
  }
  const { chance, trials, count, target, seed } = params;
  if (target > trials) throw Error("최소 성공 수가 시행 수를 초과합니다.");
  const result = probability({ chance, trials, count, target, seed });
  return {
    ...base,
    axis: "successes",
    curves: ["samples", "theory"],
    values: {
      samples: result.buckets.map((y) => y / count),
      theory: result.exact,
      successes: linspace(trials, trials),
      observed: result.estimate,
      expected: result.expected,
    },
  };
}
export function asCsv(run: Run) {
  const keys = [run.axis, ...run.curves];
  const columns = keys.map((k) => run.values[k] as number[]);
  return [
    keys.join(","),
    ...columns[0].map((_, i) => columns.map((c) => c[i]).join(",")),
  ].join("\r\n");
}
// A fixed passive netlist. Only range-checked numbers are interpolated.
export function netlist(raw: unknown) {
  const {
    resistance: r,
    capacity: c,
    voltage: v,
    initial: v0,
    end,
  } = parameters("rc", raw);
  const step = Math.min(end / 500, (r * c) / 100000);
  return [
    "WorkAnything RC step",
    "Vinput in 0 DC " + v,
    "R1 in out " + r,
    "C1 out 0 " + c + "u IC=" + v0,
    ".options reltol=1e-7 abstol=1e-11",
    ".tran " +
      end / 500000 +
      " " +
      end / 1000 +
      " 0 " +
      Math.max(step, end / 100000) / 1000 +
      " uic",
    ".print tran v(out) i(Vinput)",
    ".end",
    "",
  ].join("\n");
}
