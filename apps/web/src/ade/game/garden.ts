// Moon Garden. Positions are in metres, timers in fixed ticks. No renderer, Date,
// DOM, Math.random or knowledge of canvas storage is allowed in the rules.
import {
  resolveBooks,
  machineSchema,
  type Action,
  type ObservationSet,
} from "./decisions";
import { storySchema } from "./story";
import { z } from "zod";
import { shape, finish } from "../modeling/appearance";
export const HZ = 30,
  MAX_TICKS = HZ * 60;
export const engineNames = {
  three: "Three.js",
  excalibur: "Excalibur",
  babylon: "Babylon.js",
};
export type EngineId = keyof typeof engineNames;
export const stats = ["hp", "atk", "def", "speed"] as const;
export type Stat = (typeof stats)[number];
export const bounds = {
  hp: [10, 5000, 10],
  atk: [1, 500, 1],
  def: [0, 400, 1],
  speed: [0.1, 8, 0.05],
} as const;
const unit = z.strictObject({
  hp: z.number().int().min(10).max(5000),
  atk: z.number().int().min(1).max(500),
  def: z.number().int().min(0).max(400),
  speed: z.number().min(0.1).max(8),
});
export const balanceSchema = z.strictObject({ keeper: unit, echo: unit });
export type Balance = z.infer<typeof balanceSchema>;
export type Side = keyof Balance;
export const sides = ["keeper", "echo"] as const;
export const point = z.strictObject({
  x: z.number().min(-4.4).max(4.4),
  z: z.number().min(-3.4).max(3.4),
});
export type Point = z.infer<typeof point>;
export const rulesSchema = z.strictObject({
  interval: z.number().int().min(4).max(90),
  echoInterval: z.number().int().min(4).max(90),
  radius: z.number().min(0.6).max(6),
  power: z.number().min(0.25).max(4),
  critical: z.number().min(0).max(1),
  gravity: z.number().min(0).max(30),
  spawnRate: z.number().min(0.1).max(2),
});
export type Rules = z.infer<typeof rulesSchema>;
export const defaults: Rules = {
  interval: 18,
  echoInterval: 14,
  radius: 2.25,
  power: 1,
  critical: 0.18,
  gravity: 9.81,
  spawnRate: 0.75,
};
export const designSchema = z.strictObject({
  fragments: z.array(point).min(1).max(12),
  start: point,
  enemy: point,
  behavior: z.enum(["hunt", "guard", "evade"]),
  fleeAt: z.number().min(0).max(1),
  returnAt: z.number().min(0).max(1),
  objective: z.enum(["both", "light", "echo"]),
  dialogue: z.string().max(300),
  choiceA: z.string().max(80),
  choiceB: z.string().max(80),
  shift: z.number().min(0).max(1),
  palette: z.tuple([
    z.string().regex(/^#[0-9a-f]{6}$/i),
    z.string().regex(/^#[0-9a-f]{6}$/i),
    z.string().regex(/^#[0-9a-f]{6}$/i),
  ]),
  concept: z.number().int().min(0).max(2),
  shape: shape.optional(),
  finish: finish.optional(),
  machines: machineSchema.nullish(),
  story: storySchema.nullish(),
});
export type Design = z.infer<typeof designSchema>;
export const defaultDesign: Design = {
  fragments: [
    { x: -3, z: -2 },
    { x: 3.25, z: 0.45 },
    { x: -1.1, z: 2.6 },
  ],
  start: { x: 0, z: 0 },
  enemy: { x: 2.8, z: -2.4 },
  behavior: "hunt",
  fleeAt: 0.22,
  returnAt: 0.28,
  objective: "both",
  dialogue: "정원이 잠들기 전에 무엇을 지킬까요?",
  choiceA: "별의 빛",
  choiceB: "정원의 메아리",
  shift: 0.15,
  palette: ["#62e3bb", "#ffbf64", "#d8c3ff"],
  concept: 0,
};
export const settingsSchema = z.strictObject({
  balance: balanceSchema,
  rules: rulesSchema,
  design: designSchema,
  seed: z.number().int().min(1).max(0xffffffff),
});
export type Settings = z.infer<typeof settingsSchema>;
export const commands = {
  left: 1,
  right: 2,
  up: 4,
  down: 8,
  pulse: 16,
  light: 32,
  echo: 64,
};
export const keyMap: Record<string, number> = {
  ArrowLeft: 1,
  KeyA: 1,
  ArrowRight: 2,
  KeyD: 2,
  ArrowUp: 4,
  KeyW: 4,
  ArrowDown: 8,
  KeyS: 8,
  Space: 16,
  Digit1: 32,
  Digit2: 64,
};
export type Outcome = "running" | "won" | "lost" | "timeout";
export type State = {
  observations?: ObservationSet;
  tick: number;
  rng: number;
  keeper: Point & { hp: number; cooldown: number; facing: number };
  echo: Point & { hp: number; cooldown: number; facing: number };
  collected: number;
  animation: "idle" | "walk" | "pulse" | "weak" | "clear" | "fade";
  behavior: "seek" | "orbit" | "retreat" | "drain" | "gone";
  quest: "collect" | "cleanse" | "home";
  choice: 0 | 1 | 2;
  damage: number;
  flare: number;
  hurt: number;
  outcome: Outcome;
};
export function initial(s: Settings, observe = false): State {
  const { balance, design } = s;
  return {
    ...(observe ? { observations: {} } : {}),
    tick: 0,
    rng: s.seed,
    keeper: { ...design.start, hp: balance.keeper.hp, cooldown: 0, facing: 0 },
    echo: {
      ...design.enemy,
      hp: balance.echo.hp,
      cooldown: 0,
      facing: Math.PI,
    },
    collected: 0,
    animation: "idle",
    behavior: "seek",
    quest: design.objective === "echo" ? "cleanse" : "collect",
    choice: 0,
    damage: 0,
    flare: 0,
    hurt: 0,
    outcome: "running",
  };
}
export function rand(s: State) {
  let x = s.rng;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s.rng = x >>> 0;
  return s.rng / 4294967296;
}
export function count(state: State) {
  let n = state.collected,
    c = 0;
  while (n) {
    n &= n - 1;
    c++;
  }
  return c;
}
export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}
function walk(p: State["keeper"], x: number, z: number, d: number) {
  const length = Math.sqrt(x * x + z * z);
  if (length < 0.0001) return;
  p.facing = Math.atan2(x, z);
  p.x = clamp(p.x + (x / length) * d, -4.5, 4.5);
  p.z = clamp(p.z + (z / length) * d, -3.5, 3.5);
}
function squared(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
}
function hit(state: State, atk: number, def: number, crit: number) {
  return Math.max(
    1,
    Math.round(
      ((atk * 100) / (100 + def)) *
        (0.7 + 0.6 * rand(state)) *
        (rand(state) < crit ? 1.7 : 1),
    ),
  );
}
export function rebind(state: State, before: Settings, next: Settings) {
  for (const side of sides) {
    const unit = state[side];
    unit.hp = clamp(
      unit.hp + next.balance[side].hp - before.balance[side].hp,
      unit.hp > 0 ? 1 : 0,
      unit.hp > 0 ? next.balance[side].hp : 0,
    );
  }
}
export function step(state: State, settings: Settings, keys: number) {
  if (state.outcome !== "running") return;
  const { keeper: p, echo: e } = state,
    { balance: b, design: d, rules: r } = settings;
  state.tick++;
  if (!state.choice && keys & 96) state.choice = keys & 32 ? 1 : 2;
  const dx = Number(!!(keys & 2)) - Number(!!(keys & 1)),
    dz = Number(!!(keys & 8)) - Number(!!(keys & 4));
  walk(
    p,
    dx,
    dz,
    (b.keeper.speed / HZ) * (state.choice === 1 ? 1 + d.shift : 1),
  );
  if (state.flare) state.flare--;
  if (state.hurt) state.hurt--;
  if (p.cooldown) p.cooldown--;
  if (e.cooldown) e.cooldown--;
  for (let j = 0; j < d.fragments.length; j++) {
    if (
      !(state.collected & (1 << j)) &&
      squared(p, d.fragments[j]) < 0.52 ** 2
    ) {
      state.collected |= 1 << j;
      p.hp = Math.min(b.keeper.hp, p.hp + Math.round(b.keeper.hp * 0.025));
    }
  }
  const books = resolveBooks(d),
    stars = count(state);
  const inputs = {
    stars,
    left: d.fragments.length - stars,
    hp: (p.hp / b.keeper.hp) * 100,
    echo: (e.hp / b.echo.hp) * 100,
    choice: state.choice,
    seconds: state.tick / HZ,
  };
  const observations: ObservationSet | undefined = state.observations
    ? {}
    : undefined;
  if (e.hp > 0) {
    const dist = squared(e, p);
    const values = { ...inputs, distance: Math.sqrt(dist) };
    const choice = books.behavior.decide(values, state.behavior);
    if (observations)
      observations.behavior = { values, choice, previous: state.behavior };
    state.behavior = choice.action as Action<"behavior">;
    if (state.behavior === "retreat") {
      walk(e, e.x - p.x, e.z - p.z, b.echo.speed / HZ);
    } else if (state.behavior === "orbit") {
      const a = state.tick / HZ;
      walk(
        e,
        Math.cos(a) * 1.4 + d.enemy.x - e.x,
        Math.sin(a) * 1.4 + d.enemy.z - e.z,
        b.echo.speed / HZ,
      );
    } else if (state.behavior === "seek") {
      walk(
        e,
        p.x - e.x,
        p.z - e.z,
        Math.max(0, Math.min(b.echo.speed / HZ, Math.sqrt(dist) - 0.8)),
      );
    }
    if (!p.cooldown && keys & 16) {
      p.cooldown = r.interval;
      state.flare = 9;
      const distance = squared(p, e);
      if (distance < r.radius * r.radius) {
        const power = r.power * (state.choice === 2 ? 1 + d.shift : 1);
        const damage = Math.min(
          e.hp,
          hit(state, b.keeper.atk * power, b.echo.def, r.critical),
        );
        e.hp -= damage;
        state.damage += damage;
      }
    }
    if (e.hp > 0 && !e.cooldown && squared(e, p) < 1.15 ** 2) {
      e.cooldown = Math.max(
        2,
        Math.round((r.echoInterval * 0.75) / r.spawnRate),
      );
      state.hurt = 7;
      p.hp = Math.max(
        0,
        p.hp - hit(state, b.echo.atk, b.keeper.def, r.critical),
      );
    }
  }
  if (e.hp <= 0) state.behavior = "gone";
  inputs.hp = (p.hp / b.keeper.hp) * 100;
  inputs.echo = (e.hp / b.echo.hp) * 100;
  const progress = { ...inputs, done: Number(e.hp <= 0) };
  const next = books.quest.decide(progress, state.quest);
  if (observations)
    observations.quest = {
      choice: next,
      previous: state.quest,
      values: progress,
    };
  state.quest = next.action as Action<"quest">;
  if (!p.hp) state.outcome = "lost";
  else if (state.quest === "home") state.outcome = "won";
  else if (state.tick >= MAX_TICKS) state.outcome = "timeout";
  const motion = {
    ...inputs,
    won: Number(state.outcome === "won"),
    ended: Number(state.outcome !== "running"),
    pulse: Number(!!state.flare),
    hurt: Number(!!state.hurt),
    moving: Number(!!(dx || dz)),
  };
  const transition = books.animation.decide(motion, state.animation);
  if (observations) {
    observations.animation = {
      choice: transition,
      previous: state.animation,
      values: motion,
    };
    state.observations = observations;
  }
  state.animation = transition.action as Action<"animation">;
}
export function autoInput(state: State, settings: Settings) {
  let target: Point = state.echo,
    best = Infinity;
  if (state.quest === "collect") {
    for (let i = 0; i < settings.design.fragments.length; i++) {
      const next = settings.design.fragments[i];
      const d = squared(state.keeper, next);
      if (!(state.collected & (1 << i)) && d < best) {
        target = next;
        best = d;
      }
    }
  }
  const x = target.x - state.keeper.x,
    z = target.z - state.keeper.z;
  const pulse =
    state.echo.hp &&
    squared(state.keeper, state.echo) < settings.rules.radius ** 2
      ? commands.pulse
      : 0;
  if (target === state.echo && squared(state.keeper, target) < 0.95 ** 2)
    return pulse;
  return (
    pulse |
    (Math.abs(x) < 0.11 ? 0 : x > 0 ? 2 : 1) |
    (Math.abs(z) < 0.11 ? 0 : z > 0 ? 8 : 4)
  );
}
