import { expect, it } from "vitest";
import { edgeVelocity } from "./edgePan";

it("leaves a quiet center, ignores outside releases and respects small panes", () => {
  for (const p of [
    { x: 400, y: 300 },
    { x: 48, y: 80 },
    { x: 801, y: 2 },
    { x: -1, y: 12 },
    { x: 24, y: 601 },
    { x: 120, y: -5 },
  ])
    expect(edgeVelocity(p, 800, 600)).toBeUndefined();
  expect(edgeVelocity({ x: 25, y: 18 }, 100, 100)).toBeUndefined();
  expect(edgeVelocity({ x: 1, y: 70 }, 100, 100)?.x).toBeGreaterThan(0);
});
it("accelerates smoothly near each edge and caps diagonal travel", () => {
  const at = (x: number, y: number) => edgeVelocity({ x, y }, 800, 600)!;
  expect(at(4, 200).x).toBeGreaterThan(at(21, 200).x);
  expect(at(0, 200).x).toEqual(-at(800, 200).x);
  expect(at(200, 0).y).toEqual(-at(200, 600).y);
  expect(at(42, 200).x).toBeLessThan(15);
  expect(Math.hypot(at(0, 600).x, at(0, 600).y)).toBeCloseTo(at(0, 200).x);
  expect(at(0, 600).y).toBeLessThan(0);
});
