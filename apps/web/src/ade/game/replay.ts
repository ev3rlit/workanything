import { z } from "zod";
import {
  autoInput,
  initial,
  HZ,
  MAX_TICKS,
  step,
  rebind,
  rulesSchema,
  balanceSchema,
  settingsSchema,
  type Settings,
  type State,
  type Outcome,
} from "./garden";

export const rulesVersion = "moon-garden/1";
const event = z.strictObject({
  tick: z.number().int().min(0).max(MAX_TICKS),
  keys: z.number().int().min(0).max(127).optional(),
  balance: balanceSchema.optional(),
  rules: rulesSchema.optional(),
});
export type InputEvent = z.infer<typeof event>;
export type Snapshot = ReturnType<typeof frame>;
const replaySchema = z.strictObject({
  version: z.literal(rulesVersion),
  settings: settingsSchema,
  events: z.array(event).max(MAX_TICKS + 1),
  end: z.number().int().min(0).max(MAX_TICKS),
  samples: z.array(z.array(z.number()).length(12)).max(MAX_TICKS / HZ + 1),
  outcome: z.enum(["won", "lost", "timeout", "running"]),
});
export type Replay = z.infer<typeof replaySchema>;
function frame(s: State) {
  const position = (n: number) => Math.round(n * 1e6);
  return [
    s.tick,
    s.rng,
    s.keeper.hp,
    s.echo.hp,
    position(s.keeper.x),
    position(s.keeper.z),
    position(s.echo.x),
    position(s.echo.z),
    s.collected,
    s.choice,
    s.damage,
    s.flare,
  ];
}
export function createTape(settings: Settings): Replay {
  return {
    version: rulesVersion,
    settings: structuredClone(settings),
    events: [],
    samples: [],
    end: 0,
    outcome: "running",
  };
}

function apply(s: State, input: Settings, ev: InputEvent) {
  const updated = {
    ...input,
    balance: ev.balance ?? input.balance,
    rules: ev.rules ?? input.rules,
  };
  if (ev.balance) rebind(s, input, updated);
  return updated;
}
export class Play {
  state: State;
  settings: Settings;
  keys = 0;
  tape: Replay;
  private prior?: {
    tick: number;
    keeper: number;
    echo: number;
    input: Settings;
  };
  constructor(settings: Settings) {
    this.settings = settings;
    this.state = initial(settings, true);
    this.tape = createTape(settings);
  }
  private append(ev: InputEvent) {
    if (this.state.outcome !== "running")
      throw Error("종료된 플레이는 재시작하세요.");
    const last = this.tape.events.at(-1);
    if (last?.tick === ev.tick) Object.assign(last, ev);
    else this.tape.events.push(ev);
  }
  change(next: Pick<InputEvent, "balance" | "rules">) {
    const ev = event.parse({ tick: this.state.tick, ...next });
    if (this.prior?.tick !== this.state.tick)
      this.prior = {
        tick: this.state.tick,
        keeper: this.state.keeper.hp,
        echo: this.state.echo.hp,
        input: this.settings,
      };
    this.append(ev);
    this.state.keeper.hp = this.prior.keeper;
    this.state.echo.hp = this.prior.echo;
    this.settings = apply(
      this.state,
      this.prior.input,
      this.tape.events.at(-1)!,
    );
  }
  advance(keys: number) {
    if (this.state.outcome !== "running") return;
    if (keys !== this.keys) {
      this.keys = keys;
      this.append({ tick: this.state.tick, keys });
    }
    step(this.state, this.settings, keys);
    this.tape.end = this.state.tick;
    this.tape.outcome = this.state.outcome;
    if (this.state.tick % HZ === 0) this.tape.samples.push(frame(this.state));
  }
  save() {
    const tape = structuredClone(this.tape);
    // Keep an end sample separate from the per-second samples. A last probe
    // edit may have happened on the same tick as the final second boundary.
    tape.samples.push(frame(this.state));
    return tape;
  }
}
export function playback(raw: unknown) {
  const tape = replaySchema.parse(raw);
  let last = -1;
  for (const ev of tape.events) {
    if (ev.tick <= last || ev.tick > tape.end)
      throw Error("리플레이 입력 순서 오류");
    last = ev.tick;
  }
  const frames: { state: State; settings: Settings; keys: number }[] = [];
  const state = initial(tape.settings, true);
  let input = tape.settings,
    keys = 0,
    index = 0,
    sample = 0;
  const check = () => {
    const expected = tape.samples[sample++];
    if (!expected || frame(state).some((value, i) => value !== expected[i]))
      throw Error("리플레이 불일치 · " + state.tick);
  };
  for (let tick = 0; tick <= tape.end; tick++) {
    const ev = tape.events[index];
    if (ev && tick === ev.tick) {
      if (state.outcome !== "running") throw Error("종료 이후의 입력입니다.");
      input = apply(state, input, ev);
      keys = ev.keys ?? keys;
      index++;
    }
    frames.push({
      state: { ...state, keeper: { ...state.keeper }, echo: { ...state.echo } },
      settings: input,
      keys,
    });
    if (tick === tape.end) break;
    if (state.outcome !== "running") throw Error("종료 시점 불일치");
    step(state, input, keys);
    if (state.tick % HZ === 0) check();
  }
  check();
  if (sample !== tape.samples.length || state.outcome !== tape.outcome)
    throw Error("종료 상태 불일치");
  return { tape, frames };
}
export type Playback = ReturnType<typeof playback>;

export function botReplay(settings: Settings): Replay {
  const play = new Play(settings);
  while (play.state.outcome === "running")
    play.advance(autoInput(play.state, settings));
  return play.save();
}
export function outcomeText(value: Outcome) {
  return {
    running: "진행 중",
    won: "정원 회복",
    lost: "빛이 꺼졌어요",
    timeout: "시간 초과",
  }[value];
}
