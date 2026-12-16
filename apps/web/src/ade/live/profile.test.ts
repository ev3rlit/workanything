import { describe, it, expect } from "vitest";
import {
  frameBatch,
  standard,
  type FrameBatch,
  type FrameReading,
} from "@workanything/ade-sdk";
import {
  appendSamples,
  diagnose,
  historyLimit,
  summarize,
  type Trace,
} from "./profile";
import { performanceCheck, rules } from "../verification/checks";

function sample(first = 0, count = 1, run = "r1"): FrameBatch {
  return {
    first,
    run,
    frames: Array.from({ length: count }, (_, i) => ({ ms: first + i })),
  };
}
describe("frame batch input", () => {
  it("only admits finite, bounded measurements with explicit sequence positions", () => {
    expect(
      frameBatch.parse({ ...sample(), frames: [{ ms: 2, cpu: 0, memory: 0 }] }),
    ).toHaveProperty("frames.0.cpu", 0);
    expect(standard.profile.ttlMs).toBe(1500);
    for (const value of [
      null,
      {},
      sample(0, 0),
      sample(0, 121),
      sample(-1),
      sample(0.5),
      sample(Number.MAX_SAFE_INTEGER),
      sample(0, 1, ""),
      { ...sample(), arbitrary: "text" },
      ...[
        null,
        {},
        [],
        { ms: NaN },
        { ms: "0" },
        { ms: 1, gpu: Infinity },
        { ms: 0, cpu: -2 },
        { ms: 1.2, other: 0 },
        { ms: 0, memory: 1e10 },
      ].map((f) => ({ ...sample(), frames: [f] })),
    ]) {
      expect(() => frameBatch.parse(value)).toThrow();
    }
  });
  it("deduplicates packet overlap and keeps the bounded suffix of one contiguous run", () => {
    const trace = appendSamples(undefined, "a", sample(20, 3));
    expect(appendSamples(trace, "a", sample(20, 3))).toBe(trace);
    expect(appendSamples(trace, "a", sample(17, 4))).toBe(trace);
    expect(appendSamples(trace, "a", sample(21, 5)).frames).toEqual(
      sample(20, 6).frames,
    );
    expect(appendSamples(trace, "a", sample(24)).first).toBe(24);
    expect(appendSamples(trace, "b", sample(23)).frames).toEqual([{ ms: 23 }]);
    expect(appendSamples(trace, "a", sample(0, 2, "r2")).frames).toEqual(
      sample(0, 2).frames,
    );
    let whole: Trace | undefined;
    for (let at = 0; at < 1200; at += 120)
      whole = appendSamples(whole, "a", sample(at, 120));
    expect(whole?.first).toBe(1200 - historyLimit);
    expect(whole?.frames).toEqual(
      sample(1200 - historyLimit, historyLimit).frames,
    );
  });
});
describe("measured performance", () => {
  it("uses nearest rank over the actual samples for each counter", () => {
    const frames: FrameReading[] = Array.from({ length: 20 }, (_, i) => ({
      ms: i + 1,
      cpu: 0,
    }));
    frames[2].gpu = 5;
    frames[4].gpu = 18;
    expect(summarize(frames, "ms")).toMatchObject({
      p95: 19,
      median: 10,
      max: 20,
    });
    expect(summarize(frames, "gpu")).toMatchObject({
      p95: 18,
      readings: [5, 18],
    });
    expect(summarize(frames, "memory")).toBeUndefined();
    expect(diagnose(frames, 60)).toMatchObject({
      detail: "GPU 구간 확인",
      slow: 4,
    });
    expect(
      performanceCheck(frames, rules.parse({ metric: "memory" })).status,
    ).toBe("skipped");
    expect(
      performanceCheck(frames, rules.parse({ metric: "gpu", p95: 17 })).status,
    ).toBe("failed");
  });
  it("distinguishes missing data, idle time, CPU, GPU and noise", () => {
    const detect = (cpu?: number, gpu?: number, ms = 23) =>
      diagnose([{ ms, cpu, gpu }], 60)?.detail;
    expect(detect(1, 1, 16.7)).toBe("목표 시간 이내");
    expect(detect(21, 21)).toBe("CPU·GPU 모두 한도 초과");
    expect(detect(21)).toBe("CPU 구간 확인");
    expect(detect(2)).toBe("추가 측정 필요");
    expect(detect(2, 2)).toBe("프레임 간 대기 확인");
    expect(diagnose([], 30)).toBeUndefined();
  });
});
