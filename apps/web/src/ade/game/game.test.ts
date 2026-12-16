import { describe, expect, it } from "vitest";
import { ideLanguageLibraries } from "../../../ideLanguageAssets";
import { tableFromCsv } from "../../dataObjects";
import { gameProject, initialBalance } from "../template";
import { compile } from "../compiler";
import { bindTable, sourceFor } from "./binding";
import { exampleSource } from "./entry";
import {
  autoInput,
  initial,
  step,
  defaults,
  defaultDesign,
  commands,
  settingsSchema,
  HZ,
  type Settings,
} from "./garden";
import { Play, botReplay, playback } from "./replay";
import { compareToTarget, trialSeed, trials } from "./trials";
const objects = gameProject(),
  table = objects[1],
  game = objects[3];
const settings: Settings = {
  seed: 7341,
  balance: bindTable(table).balance,
  rules: defaults,
  design: defaultDesign,
};
describe("moon garden input contract", () => {
  it("reads the same editable code and CSV in different row or column orders", () => {
    expect(sourceFor(objects, game).source).toBe(exampleSource);
    const reversed = tableFromCsv(
      "hp,id,atk,speed,def\n980,echo,162,1.85,72\n1200,keeper,150,3.2,80",
    );
    expect(bindTable({ ...table, data: { table: reversed } }).balance).toEqual(
      settings.balance,
    );
    for (const csv of [
      initialBalance.replace("1200", ""),
      initialBalance.replace("150", "1e309"),
      initialBalance.replace("hp", "atk"),
      initialBalance.replace("echo", "keeper"),
      initialBalance.replace("1200", "5010"),
    ]) {
      expect(() =>
        bindTable({ ...table, data: { table: tableFromCsv(csv) } }),
      ).toThrow();
    }
    expect(() => sourceFor(objects.slice(0, 5), game)).toThrow(/진입점/);
  });
  it("builds a typed entry offline and returns line diagnostics before execution", async () => {
    const libs = ideLanguageLibraries();
    const result = await compile(exampleSource, libs);
    expect(result.js).toContain("function main(input)");
    expect(result.version).toBe("6.0.3");
    await expect(
      compile(
        exampleSource.replace('"interval": 18', '"interval": "bad"'),
        libs,
      ),
    ).rejects.toThrow(/TS2322/);
    await expect(
      compile('import { watch } from "node:fs"; watch("secret");', libs),
    ).rejects.toThrow(/TS2591/);
  }, 20000);
  it("observes selected branch, animation state, light collection and enemy goal", () => {
    const s = initial(settings);
    step(s, settings, commands.up | commands.light);
    expect(s.choice).toBe(1);
    expect(s.keeper.z).toBeLessThan(-3.2 / HZ);
    expect(s.animation).toBe("walk");
    const guard = settingsSchema.parse({
      ...settings,
      design: { ...defaultDesign, behavior: "guard" },
    });
    const ai = initial(guard);
    step(ai, guard, 0);
    expect(ai.behavior).toBe("orbit");
    const collect = settingsSchema.parse({
      ...settings,
      design: {
        ...defaultDesign,
        objective: "light",
        fragments: [{ x: 0, z: 0 }],
      },
    });
    const a = initial(collect);
    step(a, collect, 0);
    expect(a.outcome).toBe("won");
    const evade = settingsSchema.parse({
      ...settings,
      design: { ...defaultDesign, behavior: "evade", enemy: { x: 1, z: 0 } },
    });
    const b = initial(evade);
    b.echo.hp = 1;
    step(b, evade, 0);
    expect(b.behavior).toBe("retreat");
  });
});
describe("record and replay", () => {
  it("seeks to the final frame after several edits on one tick and detects damage to the tape", () => {
    const play = new Play(settings);
    for (let j = 0; j < 90; j++)
      play.advance(j < 30 ? commands.right : commands.pulse);
    const setHp = (hp: number) =>
      play.change({
        balance: {
          ...settings.balance,
          keeper: { ...settings.balance.keeper, hp },
        },
      });
    setHp(10);
    setHp(1840);
    play.change({ rules: { ...settings.rules, gravity: 3 } });
    const tape = play.save();
    const states = playback(JSON.parse(JSON.stringify(tape))).frames;
    expect(states[90].state).toEqual(play.state);
    expect(states[90].settings.rules.gravity).toBe(3);
    expect(states[89].settings.balance.keeper.hp).toBe(1200);
    expect(playback(tape).frames[30].state.keeper.x).toBeCloseTo(3.2);
    tape.events[0].keys = commands.up;
    expect(() => playback(tape)).toThrow(/불일치/);
    expect(() => playback({ ...tape, version: "other" })).toThrow();
  });
  it("runs 10,000 fixed-seed battles and independently counts the histogram and each result", () => {
    const n = 10_000;
    const result = trials({ settings, n });
    const outcomes = { won: 0, lost: 0, timeout: 0 },
      hist = Array(10).fill(0);
    const seeds = new Set<number>();
    let total = 0;
    for (let i = 0; i < n; i++) {
      const seed = Number(
        ((7340n + BigInt(i) * 2654435761n) % 4294967295n) + 1n,
      );
      seeds.add(seed);
      expect(trialSeed(7341, i)).toBe(seed);
      const input = { ...settings, seed };
      const s = initial(input);
      while (s.outcome === "running") step(s, input, autoInput(s, input));
      outcomes[s.outcome]++;
      hist[Math.min(9, Math.trunc(s.keeper.hp / 120))]++;
      total += s.tick;
    }
    expect(seeds.size).toEqual(n);
    expect(result.outcomes).toEqual(outcomes);
    expect(result.hp).toEqual(hist);
    expect(result.meanSeconds).toBeCloseTo(total / n / 30);
    expect(compareToTarget(result)).toBe(true);
    const fail = result.failures[0],
      r = botReplay({ ...settings, seed: fail.seed });
    const last = playback(r).frames.at(-1)!.state;
    expect(last.outcome).toBe(fail.reason);
    expect(last.tick).toBe(fail.tick);
    expect(last.echo.hp).toBe(fail.remaining);
    expect(() => compareToTarget({ ...result, n: 12 })).toThrow();
    console.info(
      JSON.stringify({
        n,
        outcomes,
        hist,
        mean: result.meanSeconds,
        signature: result.signature,
        fail,
      }),
    );
  }, 30000);
});
