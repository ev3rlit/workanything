import { expect, it } from "vitest";
import { Doc, encodeStateAsUpdate, applyUpdate, UndoManager } from "yjs";
import { block } from "../model";
import { builtIn, cable, channel } from "./contracts";
import { options, connectionChoices, hitObject, updateRoute } from "./editLink";

it("concurrent moves at opposite ends yield one author's complete routing choice and retain sibling data", () => {
  const seed = new Doc(),
    a = new Doc(),
    b = new Doc();
  const src = block("parameter", 10, 20, 1),
    alt = block("parameter", 0, 150, 2);
  const receiver = block("formula", 410, 20, 3),
    another = block("formula", 410, 150, 4);
  const original = cable(src, receiver, "value", "a").data;
  const sourceSwap = cable(alt, receiver, "value", "a").data;
  const targetSwap = cable(src, another, "value", "b").data;
  const fields = ({ fromId, toId, channel }: Record<string, unknown>) => ({
    fromId,
    toId,
    channel,
  });
  updateRoute(seed.getMap("edge"), original);
  for (const d of [a, b]) applyUpdate(d, encodeStateAsUpdate(seed));
  const ma = a.getMap("edge"),
    mb = b.getMap("edge");
  const history = new UndoManager(ma);
  a.transact(() => updateRoute(ma, sourceSwap));
  b.transact(() => {
    mb.set("comments", "keep");
    updateRoute(mb, targetSwap);
  });
  const left = encodeStateAsUpdate(a),
    right = encodeStateAsUpdate(b);
  applyUpdate(a, right, "network");
  applyUpdate(b, left, "network");
  expect(ma.toJSON()).toEqual(mb.toJSON());
  expect([fields(sourceSwap), fields(targetSwap)]).toContainEqual(
    fields(ma.toJSON()),
  );
  expect(ma.get("comments")).toBe("keep");
  history.undo();
  applyUpdate(b, encodeStateAsUpdate(a), "network");
  expect(ma.toJSON()).toEqual(mb.toJSON());
  expect(ma.get("comments")).toBe("keep");
  history.destroy();
  for (const d of [seed, a, b]) d.destroy();
});

it("reserves the opposite port and omits occupied, locked, identical or hidden destinations", () => {
  const param = block("parameter", 30, 30, 1),
    receiver = block("formula", 380, 30, 2);
  const alt = block("formula", 380, 300, 3),
    plot = block("metric", 800, 80, 4);
  const locked = block("formula", 380, 500, 5),
    hidden = block("parameter", 600, 640, 6);
  locked.data.locked = true;
  hidden.data.hidden = true;
  const items = [param, receiver, alt, plot, locked, hidden];
  const route = channel(cable(param, receiver, "value", "a"))!;
  const links = [
    route,
    channel(cable(receiver, plot, "samples", "series"))!,
    channel(cable(param, alt, "value", "b"))!,
  ];
  const graph = {
    list: () => links,
    ports: (id: string) => builtIn(items.find((o) => o.id === id)!),
  };
  // The parameter is upstream, but it has no channel input. A change
  // of type or destination is required before the graph can even cycle.
  expect(
    connectionChoices(graph, receiver, [param], false, links[1]).issue,
  ).toContain("호환");
  expect(
    connectionChoices(graph, receiver, [locked], false, links[1]).issue,
  ).toContain("잠긴");
  const choices = options(graph, param, items, false, route);
  expect(choices.map((p) => [p.target.id, p.input, p.output])).toEqual([
    [receiver.id, "b", "value"],
    [alt.id, "a", "value"],
  ]);
  const sources = options(graph, receiver, items, true, route);
  expect(sources.map((p) => [p.source.id, p.input, p.output])).toEqual([
    [alt.id, "a", "last"],
    [alt.id, "a", "peak"],
  ]);
  const project = { origin: { x: 30, y: 40 }, zoom: 0.5 };
  expect(
    hitObject(items, param.id, { x: 214, y: 88 }, false, project)?.id,
  ).toBe(receiver.id);
  expect(
    hitObject(items, param.id, { x: 340, y: 360 }, false, project),
  ).toBeUndefined();
});

it("does not invite cycles when adding either end, or with an old endpoint still on screen", () => {
  const [a, b, c, d, alt] = Array.from({ length: 5 }, (_, i) =>
    block("formula", i * 400, 0, i + 1),
  );
  const items = [a, b, c, d, alt];
  const links = [
    channel(cable(a, b, "last", "a"))!,
    channel(cable(b, c, "last", "a"))!,
    channel(cable(c, d, "last", "a"))!,
  ];
  const graph = {
    list: () => links,
    ports: (id: string) => builtIn(items.find((o) => o.id === id)!),
  };
  expect(connectionChoices(graph, c, [a], false, links[2]).issue).toContain(
    "순환",
  );
  expect(connectionChoices(graph, b, [d], true, links[0]).issue).toContain(
    "순환",
  );
  const outputs = options(graph, c, items, false);
  expect(new Set(outputs.map((p) => p.target.id))).toEqual(
    new Set([d.id, alt.id]),
  );
  const inputs = options(graph, b, items, true);
  expect(new Set(inputs.map((p) => p.source.id))).toEqual(
    new Set([a.id, alt.id]),
  );
  expect(options(graph, c, [a, b], false, links[2])).toEqual([]);
  expect(options(graph, b, [c, d], true, links[0])).toEqual([]);
  // Even in a previously disputed component a move that repairs the loop is valid.
  links.push(channel(cable(c, a, "peak", "b"))!);
  expect(options(graph, c, [alt], false, links[3])).toHaveLength(2);
  expect(options(graph, c, [a, b], false, links[3])).toEqual([]);
});
