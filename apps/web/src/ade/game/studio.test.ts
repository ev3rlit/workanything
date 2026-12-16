import { describe, it, expect } from "vitest";
import { gameProject } from "../template";
import { bindTable } from "./binding";
import {
  defaultDesign,
  defaults,
  settingsSchema,
  initial,
  step,
  type Settings,
} from "./garden";
import { Play, playback } from "./replay";
import { checkStory, intro, follow } from "./story";

const input: Settings = {
  design: defaultDesign,
  rules: defaults,
  balance: bindTable(gameProject()[1]).balance,
  seed: 7341,
};
describe("authored decisions", () => {
  it("takes one transition per tick even when the resulting state has a matching exit", () => {
    const settings = settingsSchema.parse({
      ...input,
      design: {
        ...defaultDesign,
        behavior: "guard",
        machines: {
          animation: {
            rules: [
              {
                id: "enter",
                from: "idle",
                all: [{ field: "seconds", op: "lt", value: 1 }],
                then: "weak",
              },
              {
                id: "exit",
                from: "weak",
                all: [{ field: "hp", op: "gt", value: 10 }],
                then: "walk",
              },
            ],
            otherwise: "idle",
          },
          quest: {
            rules: [
              {
                id: "skip",
                all: [{ field: "choice", op: "eq", value: 2 }],
                then: "home",
              },
            ],
            otherwise: "collect",
          },
        },
      },
    });
    const play = new Play(settings);
    play.advance(0);
    expect(play.state.observations?.animation).toMatchObject({
      previous: "idle",
      choice: { action: "weak", index: 0 },
    });
    expect(play.state.behavior).toBe("orbit");
    expect(play.state.echo.x).toBeGreaterThan(defaultDesign.enemy.x);
    play.advance(64);
    expect(play.state.animation).toBe("walk");
    expect(play.state.outcome).toBe("won");
    const { frames } = playback(JSON.parse(JSON.stringify(play.save())));
    expect(frames.map((f) => f.state.animation)).toEqual([
      "idle",
      "weak",
      "walk",
    ]);
    expect(frames[1].state.observations?.animation?.previous).toBe("idle");
    expect(frames[2].state.observations?.quest?.choice.action).toBe("home");
    expect(frames[2].state).toEqual(play.state);
  });
  it("does not attach transient observations to a batch run and accepts earlier v1 designs", () => {
    const regular = initial(input),
      traced = initial(input, true);
    for (let k = 0; k < 120; k++) {
      step(regular, input, k % 14 ? 0 : 16);
      step(traced, input, k % 14 ? 0 : 16);
    }
    expect(regular).not.toHaveProperty("observations");
    expect({ ...traced, observations: undefined }).toEqual(regular);
    expect(settingsSchema.parse(input)).toEqual(input);
  });
  it("rejects unsupported transitions before playback", () => {
    const tape = new Play(input).save();
    tape.settings.design.machines = {
      quest: {
        rules: [
          {
            id: "skip",
            from: "idle",
            all: [{ field: "notReal", op: "lt", value: 1 }],
            then: "home",
          },
        ],
        otherwise: "unknown",
      },
    };
    expect(() => playback(tape)).toThrow();
  });
});

describe("dialogue links", () => {
  const lines = checkStory([
    {
      id: "a",
      body: "길",
      choices: [
        { caption: "샛길", to: "b" },
        { caption: "돌아가기", to: "$1" },
      ],
    },
    { id: "b", body: "샛길", choices: [{ caption: "집", to: "$2" }] },
  ]);
  it("retains the two legacy endpoints and replays each branch", () => {
    expect(follow(intro(defaultDesign), [0]).choice).toBe(1);
    expect(follow(lines, [0]).line?.body).toBe("샛길");
    expect(follow(lines, [0, 0]).choice).toBe(2);
    expect(follow(lines, [1]).choice).toBe(1);
    expect(() => follow(lines, [1, 0])).toThrow();
  });
  it("rejects cycles, dangling links, duplicate identities, blank options and excessive graphs", () => {
    const last = (to: string) => ({
      ...lines[1],
      choices: [{ caption: "돌아가기", to }],
    });
    expect(() => checkStory([lines[0], last("a")])).toThrow(/순환/);
    expect(() => checkStory([lines[0]])).toThrow(/없습니다/);
    expect(() => checkStory([...lines, lines[1]])).toThrow(/중복/);
    expect(() =>
      checkStory([{ ...lines[1], choices: [{ caption: " ", to: "$2" }] }]),
    ).toThrow();
    expect(() =>
      checkStory(
        Array.from({ length: 25 }, (_, i) => ({ ...lines[1], id: "i" + i })),
      ),
    ).toThrow();
  });
});
