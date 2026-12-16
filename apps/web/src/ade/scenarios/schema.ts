import {
  definePorts,
  numericInput,
  state,
  numbers,
  finite,
  type Definition,
  type NumericControl,
} from "@workanything/ade-sdk";
import { z } from "zod";

const scalar = (title: string, unit?: string) =>
  state("wa.number/v1", finite, { title, unit });
const samples = (title: string, unit?: string) =>
  state("wa.series/v1", numbers, { title, unit });
const input = (
  title: string,
  min: number,
  max: number,
  step: number,
  value: number,
  unit?: string,
) => numericInput({ title, min, max, step, value, unit });

export const names = {
  rc: "RC 회로",
  fall: "자유 낙하",
  flow: "월별 현금 흐름",
  chance: "확률 분포",
};
export type Model = keyof typeof names;
export const mode = (raw: unknown): Model =>
  typeof raw === "string" && Object.hasOwn(names, raw) ? (raw as Model) : "rc";
export const definitions: Record<Model, Definition> = {
  rc: definePorts({
    inputs: {
      resistance: input("저항", 10, 100000, 10, 1000, "Ω"),
      capacity: input("정전 용량", 0.1, 1000, 0.1, 10, "µF"),
      voltage: input("전원 전압", 0, 24, 0.1, 5, "V"),
      initial: input("초기 전압", 0, 24, 0.1, 0, "V"),
      end: input("측정 시간", 0.01, 10000, 0.01, 50, "ms"),
    },
    outputs: {
      samples: samples("출력 전압", "V"),
      current: samples("전류", "mA"),
      time: samples("시간", "ms"),
      constant: scalar("시정수", "ms"),
      cutoff: scalar("차단 주파수", "Hz"),
      final: scalar("마지막 전압", "V"),
    },
  }),
  fall: definePorts({
    inputs: {
      height: input("시작 높이", 0.1, 500, 0.1, 20, "m"),
      gravity: input("중력 가속도", 0.1, 40, 0.01, 9.81, "m/s²"),
    },
    outputs: {
      samples: samples("높이", "m"),
      speed: samples("속력", "m/s"),
      time: samples("시간", "s"),
      duration: scalar("낙하 시간", "s"),
      final: scalar("마지막 속력", "m/s"),
    },
  }),
  flow: definePorts({
    inputs: {
      deposit: input("시작 잔액", 0, 1000000, 1, 1000),
      monthly: input("월말 순유입", -50000, 50000, 1, 100),
      rate: input("연이율", -50, 50, 0.01, 6, "%"),
      months: input("기간", 1, 600, 1, 24, "개월"),
    },
    outputs: {
      samples: samples("월별 잔액"),
      principal: samples("누적 순입금"),
      time: samples("경과 기간", "개월"),
      final: scalar("최종 잔액"),
      interest: scalar("누적 이자"),
    },
  }),
  chance: definePorts({
    inputs: {
      chance: input("성공 확률", 0, 1, 0.01, 0.3),
      trials: input("시행 수", 1, 50, 1, 12),
      target: input("최소 성공 수", 0, 50, 1, 5),
      count: input("반복 수", 10, 10000, 1, 1000),
      seed: input("시드", 1, 1000000, 1, 7621),
    },
    outputs: {
      samples: samples("관측 분포"),
      theory: samples("이론 분포"),
      successes: samples("성공 수"),
      observed: scalar("관측 확률"),
      expected: scalar("이론 확률"),
    },
  }),
};
export const integral = new Set([
  "months",
  "trials",
  "target",
  "count",
  "seed",
]);
export const fields = (model: Model) =>
  Object.entries(definitions[model].inputs).map(([key, p]) => ({
    key,
    ...(p.control as NumericControl),
  }));
export function parameters(
  model: Model,
  saved: unknown,
  linked: Record<string, number> = {},
) {
  const old = z.record(z.string(), z.number()).parse(saved ?? {});
  const result: Record<string, number> = {};
  for (const { key, title, min, max, value } of fields(model)) {
    const n = linked[key] ?? old[key] ?? value;
    if (
      !Number.isFinite(n) ||
      n < min ||
      n > max ||
      (integral.has(key) && !Number.isInteger(n))
    )
      throw Error(
        title + " · " + min + " ~ " + max + (integral.has(key) ? " 정수" : ""),
      );
    result[key] = n;
  }
  return result;
}
