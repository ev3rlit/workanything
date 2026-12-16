import { it, expect } from "vitest";
import { block } from "../model";
import { literal, exclusion } from "./context";
import { append, sequence } from "../timeline/score";

it("sends the saved scenario, floor and decision without linked values or private state", () => {
  const scenario = block("scenario", 0, 0, 0, {
    scenario: "rc",
    settings_rc: { voltage: 9, privateValue: 17 },
    settings_flow: { months: 100 },
    device: "never",
  });
  const text = literal(scenario);
  expect(JSON.parse(text).parameters.voltage).toBe(9);
  expect(text).not.toMatch(/never|privateValue|months/);
  const floor = JSON.parse(literal(block("architecture", 0, 0, 0)));
  expect(floor.areaM2).toBe(57.6);
  expect(floor.rooms[0]).not.toHaveProperty("id");
  expect(
    exclusion(block("architecture", 0, 0, 0, { viewer: true })),
  ).toBeTruthy();
  const table = JSON.parse(
    literal(
      block("decision", 0, 0, 0, { values: { neutral: 17, private: "never" } }),
    ),
  );
  expect(table.values).toEqual({ high: 1, neutral: 17, low: -1 });
  expect(table.rules[0]).not.toHaveProperty("id");
});
it("timeline scope includes editorial notes, excluding original media and source identities", () => {
  const score = append(
    sequence(null),
    {
      id: "device-id",
      title: "private.mp4",
      kind: "video",
      duration: 2500,
      asset: {
        digest: "a".repeat(64),
        bytes: 5000,
        mime: "video/mp4",
        url: "personal-asset:secret-source",
        name: "private.mp4",
      },
    },
    0,
  ).data;
  score.shots[0].note = "흐려지며 전환";
  const text = literal(block("timeline", 0, 0, 0, { score }));
  expect(JSON.parse(text)).toMatchObject({
    durationMs: 2500,
    shots: [{ note: "흐려지며 전환", start: 0, end: 2500 }],
  });
  expect(text).not.toMatch(
    /private|mp4|personal-asset|secret-source|device-id|[a-f0-9]{64}/,
  );
});
