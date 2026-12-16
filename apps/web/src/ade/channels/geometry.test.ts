import { it, expect } from "vitest";
import { block, link as relation } from "../model";
import { connectorGeometry } from "../../figjamDrawing";
import { cable, patchProject } from "./contracts";
import { hitObject, portPosition } from "./editLink";
import { beside, openSpace, separateWires, wireOffsets } from "./geometry";

it("centers in available space, leaves occupied areas undisturbed and finds a slot in a dense scene", () => {
  const viewport = { x: 0, y: 0, width: 1024, height: 700 };
  const target = { x: 380, y: 284, width: 244, height: 132 };
  const current = block("parameter", target.x, target.y, 1);
  expect(openSpace(target, [], viewport)).toEqual({ x: 380, y: 284 });
  const pos = openSpace(target, [current], viewport);
  expect(pos.x).toBe(target.x);
  expect(Math.abs(pos.y - target.y)).toBeGreaterThanOrEqual(150);
  const grid = Array.from({ length: 400 }, (_, i) =>
    block("parameter", (i % 20) * 244, Math.floor(i / 20) * 132, i),
  );
  const { x, y } = openSpace(target, grid, viewport);
  expect(
    grid.some(
      (o) =>
        x < o.x + o.width &&
        x + target.width > o.x &&
        y < o.y + o.height &&
        y + target.height > o.y,
    ),
  ).toBe(false);
});
it("fits a linked tool in a narrow gutter and keeps a second reading near the source", () => {
  const screen = block("game", 1020, 68, 1);
  const model = block("model", 2240, 25, 2);
  const art = block("art", 2240, 630, 3);
  const all = [screen, model, art];
  const editor = block("gameEditor", 0, 0, 0);
  Object.assign(editor, beside(screen, all, editor.width, editor.height));
  expect(editor.y).toBe(screen.y);
  expect(editor.x).toBeGreaterThanOrEqual(screen.x + screen.width + 19);
  expect(editor.x + editor.width).toBeLessThanOrEqual(model.x - 19);
  expect(editor.z).toBe(4);
  const peers = [...all, editor];
  const value = beside(screen, peers, 368, 210);
  expect(Math.abs(value.y - screen.y)).toBeLessThan(300);
  expect(value.z).toBe(5);
  expect(
    peers.some(
      (o) =>
        value.x < o.x + o.width &&
        value.x + 368 > o.x &&
        value.y < o.y + o.height &&
        value.y + 210 > o.y,
    ),
  ).toBe(false);
  expect(beside(screen, peers.slice().reverse(), 368, 210)).toEqual(value);
});
it("moves the curves of parallel channels without moving their endpoints or changing their order", () => {
  const a = block("game", 0, 0, 1),
    b = block("gameEditor", 900, 0, 2);
  const wires = ["scene", "control"].map((name) => cable(a, b, name, name));
  const spread = wireOffsets(wires);
  expect(spread).toEqual(wireOffsets(wires.slice().reverse()));
  const b0 = connectorGeometry(wires[0], [a, b]);
  const [first, last] = wires.map((o) => separateWires(b0, spread.get(o.id)!));
  expect(first.d).not.toBe(last.d);
  expect(first.start).toEqual(last.start);
  expect(first.end).toEqual(last.end);
  expect(
    Math.hypot(first.label.x - last.label.x, first.label.y - last.label.y),
  ).toBeCloseTo(18);
  expect(wireOffsets([wires[0]]).size).toBe(0);
});

it("keeps one vertical socket and the same hit area on a stack of cards", () => {
  const a = block("parameter", 100, 40, 1);
  const b = block("formula", 100, 240, 2);
  const link = cable(a, b, "value", "a");
  const screen = { origin: { x: 70, y: 100 }, zoom: 1.25 };
  const curve = connectorGeometry(link, [a, b]);
  expect(curve.vertical).toBe(true);
  expect(curve.start).toEqual({ x: a.x + a.width / 2, y: a.y + a.height });
  expect(curve.end).toEqual({ x: b.x + b.width / 2, y: b.y });
  const end = portPosition(b, true, screen, a);
  expect(end.x).toBe(curve.end.x * screen.zoom + 70);
  expect(end.y).toBe(curve.end.y * screen.zoom + 100);
  expect(
    hitObject([a, b], a.id, { x: end.x, y: end.y - 12 }, false, screen),
  ).toBe(b);
  expect(separateWires(curve, -15).start).toEqual(curve.start);
  expect(separateWires(curve, -15).end).toEqual(curve.end);
  expect(separateWires(curve, -15).d).not.toBe(separateWires(curve, 15).d);
  a.y = b.y + b.height + 70;
  const uphill = connectorGeometry(link, [a, b]);
  expect(uphill.start.y).toEqual(a.y);
  expect(uphill.end.y).toEqual(b.y + b.height);
  delete link.data.channel;
  delete link.data.adeGenerated;
  const plain = connectorGeometry(link, [a, b]);
  expect(plain.start.x).toBe(a.x + a.width);
  expect(plain.end.x).toBe(b.x);
  b.x = a.x + a.width + 90;
  const across = connectorGeometry(cable(a, b, "value", "b"), [a, b]);
  expect(across.start.x).toBe(a.x + a.width);
  expect(across.end.x).toBe(b.x);
  expect(across.vertical).toBeUndefined();
});

it("fits the signal example on first open at regular zoom without editing its ports", () => {
  const original = patchProject()
    .filter((o) => o.data.channel)
    .map((o) => o.data.channel);
  for (const [width, height] of [
    [320, 667],
    [360, 740],
    [390, 844],
    [768, 1024],
    [960, 740],
    [1024, 768],
    [1280, 720],
    [1440, 900],
  ]) {
    const objects = patchProject({ width, height });
    expect(
      objects.filter((o) => o.data.channel).map((o) => o.data.channel),
    ).toEqual(original);
    const cards = objects.filter((o) => o.kind !== "connector");
    for (const o of cards) {
      expect(o.x + 70).toBeGreaterThan(56);
      expect(o.x + 70 + o.width).toBeLessThan(width - 49);
      expect(o.y + 100).toBeGreaterThan(0);
      expect(o.y + 100 + o.height).toBeLessThanOrEqual(height - 56 - 56);
      expect(
        cards.some(
          (n) =>
            n !== o &&
            n.x < o.x + o.width &&
            n.x + n.width > o.x &&
            n.y < o.y + o.height &&
            n.y + n.height > o.y,
        ),
      ).toBe(false);
    }
  }
});

it("keeps generated references clear of intermediate cards without changing manual paths", () => {
  const a = block("agent", 100, 40, 1);
  const c = block("simulation", 100, 680, 3);
  const b = block("formula", 100, 558, 2);
  b.height = 100;
  const wire = relation(a, c, "reference");
  expect(connectorGeometry(wire, [a, c]).start.y).toBe(540);
  const route = connectorGeometry(wire, [a, b, c]);
  expect(route.start.x).toBe(a.x);
  expect(route.label.x).toBeLessThan(b.x);
  expect(route.d).toContain(" V");
  b.data.hidden = true;
  expect(connectorGeometry(wire, [a, b, c]).d).toBe(
    connectorGeometry(wire, [a, c]).d,
  );
});
