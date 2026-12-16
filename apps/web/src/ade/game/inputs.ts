import { rulesSchema, type Balance, type Rules } from "./garden";
import type { gamePorts } from "../channels/contracts";
import type { Change } from "@workanything/ade-sdk";

export type GameInput = keyof typeof gamePorts.inputs;
export type Signals = Partial<Record<GameInput, Change<number>>>;
export type Tuned = Partial<Record<GameInput, number>>;
export function tune(balance: Balance, base: Rules, input: Tuned) {
  const { speed, ...other } = input;
  const rules = rulesSchema.parse({ ...base, ...other });
  return {
    rules,
    balance:
      speed === undefined
        ? balance
        : { ...balance, keeper: { ...balance.keeper, speed } },
  };
}
