import { z } from "zod";
import { canonical } from "../model";
import type { Balance } from "./garden";
import type { TrialPlan } from "./trialPlan";
import { variants, variantSchema, type Variant } from "./experiment";
export const comparisonLabels = {
  domain: "직접 조정",
  agent: "에이전트 결과",
  stress: "극단 조건",
};
const brief = z.strictObject({
  seed: z.int().min(1).max(4294967295),
  count: z.int().min(1).max(100000),
  hp: z.int().min(10).max(5000),
  atk: z.int().min(1).max(500),
  def: z.int().min(0).max(400),
  reason: z.string().trim().min(1).max(800).optional(),
});
const full = z.array(variantSchema).length(3);
export function readPlan(text: string) {
  if (text.length > 32768) return;
  try {
    const parsed = JSON.parse(text);
    return brief.safeParse(parsed).data ?? full.safeParse(parsed).data;
  } catch {
    return;
  }
}
export type Plan = NonNullable<ReturnType<typeof readPlan>>;
export function proposals(plan: Plan, base: Balance, seed: unknown): Variant[] {
  if (!Array.isArray(plan) && plan.seed !== seed)
    throw Error("제안한 시드와 프로젝트 시드가 다릅니다.");
  const rows = Array.isArray(plan)
    ? plan
    : (["hp", "atk", "def"] as const).map((field, index) => ({
        label: "ABC"[index] + " · " + field.toUpperCase(),
        balance: { ...base, keeper: { ...base.keeper, [field]: plan[field] } },
      }));
  if (
    new Set(rows.map((row) => row.label)).size !== 3 ||
    new Set([base, ...rows.map((row) => row.balance)].map(canonical)).size !== 4
  )
    throw Error("기준과 서로 다른 세 가지 조건이 필요합니다.");
  return rows;
}
export function propose(
  mode: Exclude<keyof typeof comparisonLabels, "agent">,
  base: Balance,
  plan?: TrialPlan,
) {
  if (mode === "domain") return variants(base, plan);
  return [
    {
      label: "A · 한계 체력",
      balance: { ...base, keeper: { ...base.keeper, hp: 10 } },
    },
    {
      label: "B · 방어 없음",
      balance: { ...base, keeper: { ...base.keeper, def: 0 } },
    },
    {
      label: "C · 최대 속도",
      balance: { ...base, keeper: { ...base.keeper, speed: 8 } },
    },
  ];
}
