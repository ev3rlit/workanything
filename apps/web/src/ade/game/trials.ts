import { z } from "zod";
import {
  initial,
  settingsSchema,
  autoInput,
  step,
  MAX_TICKS,
  HZ,
  type Settings,
} from "./garden";
import { rulesVersion } from "./replay";

export const trialSchema = z.strictObject({
  settings: settingsSchema,
  n: z.number().int().min(1).max(100000),
});
export type Trial = z.infer<typeof trialSchema>;
// An additive permutation over 1..2^32-1. All arms use identical, nonzero seeds.
// The fixed stride avoids adjacent low-order seeds for the first xorshift draw.
export function trialSeed(base: number, index: number) {
  return ((base - 1 + index * 2654435761) % 4294967295) + 1;
}
export function battle(settings: Settings) {
  const s = initial(settings);
  while (s.outcome === "running") step(s, settings, autoInput(s, settings));
  return s;
}
export function trials(raw: Trial, report?: (completed: number) => void) {
  const { settings, n } = trialSchema.parse(raw);
  const outcomes = { won: 0, lost: 0, timeout: 0 };
  const hp: number[] = Array(10).fill(0),
    seconds: number[] = Array(MAX_TICKS / HZ / 5).fill(0);
  let total = 0,
    totalHp = 0,
    minHp = Infinity,
    maxHp = 0,
    signature = 2166136261;
  const failures: {
    index: number;
    seed: number;
    tick: number;
    reason: string;
    hp: number;
    remaining: number;
  }[] = [];
  const durations: number[] = [];
  for (let i = 0; i < n; i++) {
    const seed = trialSeed(settings.seed, i);
    const state = battle({ ...settings, seed });
    const life = state.keeper.hp;
    if (state.outcome === "running") throw Error("미완료 전투입니다.");
    outcomes[state.outcome]++;
    total += state.tick;
    totalHp += life;
    durations.push(state.tick);
    minHp = Math.min(minHp, life);
    maxHp = Math.max(maxHp, life);
    hp[Math.min(9, Math.floor((life / settings.balance.keeper.hp) * 10))]++;
    seconds[Math.min(seconds.length - 1, Math.floor(state.tick / HZ / 5))]++;
    if (state.outcome !== "won" && failures.length < 16)
      failures.push({
        index: i,
        seed,
        tick: state.tick,
        reason: state.outcome,
        hp: life,
        remaining: state.echo.hp,
      });
    for (const k of [
      seed,
      state.tick,
      life,
      state.echo.hp,
      state.collected,
      state.rng,
    ])
      signature = Math.imul(signature ^ k, 16777619) >>> 0;
    if (report && (i % Math.max(1, Math.floor(n / 100)) === 0 || i === n - 1))
      report(i + 1);
  }
  durations.sort((a, b) => a - b);
  const p = outcomes.won / n,
    z = 1.95996398454;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n),
    radius =
      (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) /
      (1 + (z * z) / n);
  return {
    version: rulesVersion,
    settings,
    n,
    outcomes,
    hp,
    seconds,
    failures,
    signature,
    meanSeconds: total / n / HZ,
    meanHp: totalHp / n,
    minHp,
    maxHp,
    medianSeconds: durations[Math.ceil(n * 0.5) - 1] / HZ,
    p95Seconds: durations[Math.ceil(n * 0.95) - 1] / HZ,
    rate: p,
    low: Math.max(0, mid - radius),
    high: Math.min(1, mid + radius),
  };
}
export type Result = ReturnType<typeof trials>;
export function compareToTarget(result: Result, lower = 0.65, upper = 0.8) {
  if (
    result.outcomes.won + result.outcomes.lost + result.outcomes.timeout !==
      result.n ||
    [result.hp, result.seconds].some(
      (h) => h.reduce((sum, n) => sum + n, 0) !== result.n,
    ) ||
    result.outcomes.won / result.n !== result.rate
  )
    throw Error("실험 통계 불일치");
  return result.rate >= lower && result.rate <= upper;
}
