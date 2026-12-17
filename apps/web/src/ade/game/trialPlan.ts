import { z } from "zod";
import { balanceSchema, bounds, stats, type Balance } from "./garden";

const changes = z.strictObject({
  hp: z.int().optional(),
  atk: z.int().optional(),
  def: z.int().optional(),
  speed: z.number().optional(),
});
const schema = z
  .strictObject({
    count: z.int().min(1).max(100000),
    lower: z.number().min(0).max(100),
    upper: z.number().min(0).max(100),
    arms: z
      .array(
        z.strictObject({
          label: z.string().trim().min(1).max(80),
          delta: changes,
        }),
      )
      .length(3),
  })
  .refine(
    (p) => p.lower <= p.upper && new Set(p.arms.map((a) => a.label)).size === 3,
  );
export type TrialPlan = z.infer<typeof schema>;
export function initialTrialPlan(): TrialPlan {
  return {
    count: 10000,
    lower: 65,
    upper: 80,
    arms: [
      { label: "A · 여유 체력", delta: { hp: 30 } },
      { label: "B · 방어", delta: { def: 5 } },
      { label: "C · 빠른 돌파", delta: { atk: 4, speed: 0.2 } },
    ],
  };
}
export function trialPlan(value: unknown) {
  if (value === undefined) return initialTrialPlan();
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw Error("실험 횟수, 목표 승률과 세 가지 비교 조건을 확인하세요.");
  return parsed.data;
}
export function variants(base: Balance, plan = initialTrialPlan()) {
  return plan.arms.map(({ label, delta }) => {
    const keeper = { ...base.keeper };
    for (const key of stats) {
      const amount = delta[key];
      if (amount === undefined) continue;
      const [min, max] = bounds[key];
      const value = keeper[key] + amount;
      // The sample reverses the step at a stat boundary.
      keeper[key] = Number(
        (value < min || value > max ? keeper[key] - amount : value).toFixed(3),
      );
    }
    const result = balanceSchema.safeParse({ ...base, keeper });
    if (!result.success)
      throw Error(label + " · 능력치 조정 범위를 확인하세요.");
    return { label, balance: result.data };
  });
}
