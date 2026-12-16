import Flatbush from "flatbush";
import { designOf } from "./design";
import type { CanvasObject } from "./document";
import { connectorGeometry, indexConnectorScene } from "./figjamDrawing";
import { overlaps, visualBounds, type ViewBox } from "./canvasVisibility";

type Item = { id: string };
export type CanvasDrafts = Record<string, Partial<CanvasObject>>;

/** The static index follows the resolved scene. Gesture previews can replace a
 * few entries independently, without rebuilding or mutating the index. */
function viewportIndex<T extends Item>(
  items: T[],
  boundsOf: (item: T) => ViewBox,
) {
  const order = new Map(items.map((item, index) => [item.id, index]));
  const bounds = items.map(boundsOf);
  const index = items.length ? new Flatbush(items.length) : null;
  const exceptional: number[] = [];
  bounds.forEach((box, position) => {
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    if (
      ![box.x, box.y, right, bottom].every(Number.isFinite) ||
      right < box.x ||
      bottom < box.y
    ) {
      // Preserve the linear overlap semantics for out-of-range legacy bounds.
      exceptional.push(position);
      index?.add(0, 0, 0, 0);
    } else index?.add(box.x, box.y, right, bottom);
  });
  index?.finish();
  return (
    view: ViewBox,
    required: ReadonlySet<string>,
    updates?: ReadonlyMap<string, T>,
  ): T[] => {
    const matches = new Set(
      index?.search(view.x, view.y, view.x + view.width, view.y + view.height),
    );
    for (const position of exceptional) {
      if (overlaps(bounds[position], view)) matches.add(position);
      else matches.delete(position);
    }
    if (updates)
      for (const [id, item] of updates) {
        const position = order.get(id);
        if (position === undefined) continue;
        if (overlaps(boundsOf(item), view)) matches.add(position);
        else matches.delete(position);
      }
    for (const id of required) {
      const position = order.get(id);
      if (position !== undefined) matches.add(position);
    }
    return [...matches]
      .sort((a, b) => a - b)
      .map((position) => updates?.get(items[position].id) ?? items[position]);
  };
}

type EndpointLookup = Exclude<
  Parameters<typeof connectorGeometry>[1],
  CanvasObject[]
>;
function connectorView(object: CanvasObject, endpoint: EndpointLookup) {
  const geometry = connectorGeometry(object, endpoint);
  const { start, end, label } = geometry;
  const pad = Math.max(
    80,
    object.text
      .split("\n")
      .reduce((max, line) => Math.max(max, line.length * 14), 0),
  );
  return {
    id: object.id,
    object,
    geometry,
    bounds: {
      x: Math.min(start.x, end.x, label.x) - pad,
      y: Math.min(start.y, end.y, label.y) - pad,
      width: Math.abs(end.x - start.x) + pad * 2,
      height: Math.abs(end.y - start.y) + pad * 2,
    },
  };
}

export function createCanvasScene(objects: CanvasObject[]) {
  const roots = new Map(objects.map((object) => [object.id, object]));
  const visible = objects.filter((object) => !object.data.hidden);
  const connectors = visible.filter((object) => object.kind === "connector");
  const endpoints = connectors.length
    ? indexConnectorScene(objects)
    : new Map<string, CanvasObject>();
  const pinnedIds = visible
    .filter(({ kind }) => ["database", "terminal", "html"].includes(kind))
    .map(({ id }) => id);
  const attached = new Map<string, Set<CanvasObject>>();
  for (const connector of connectors)
    for (const id of [connector.data.fromId, connector.data.toId]) {
      if (typeof id !== "string") continue;
      const previous = attached.get(id);
      if (previous) previous.add(connector);
      else attached.set(id, new Set([connector]));
    }
  const queryConnectors = viewportIndex(
    connectors.map((connector) => connectorView(connector, endpoints)),
    ({ bounds }) => bounds,
  );
  return {
    roots,
    visibleCount: visible.length,
    pinnedIds,
    queryObjects: viewportIndex(visible, visualBounds),
    queryConnectors(
      view: ViewBox,
      selected: ReadonlySet<string>,
      moved?: ReadonlyMap<string, CanvasObject>,
    ) {
      if (!moved?.size) return queryConnectors(view, selected);
      const affected = new Set<CanvasObject>();
      for (const id of moved.keys())
        for (const connector of attached.get(id) ?? []) affected.add(connector);
      const lookup = {
        *values() {
          for (const [id, item] of endpoints) yield moved.get(id) ?? item;
        },
        get: (id: string) => moved.get(id) ?? endpoints.get(id),
      };
      const updates = new Map(
        [...affected].map((object) => [
          object.id,
          connectorView(object, lookup),
        ]),
      );
      return queryConnectors(view, selected, updates);
    },
  };
}

/** A root leaf can be translated after layout. Nested nodes, instance sources,
 * and bound positions go through the full resolver, as do size changes. */
export function movableCanvasRoots(
  raw: CanvasObject[],
  roots: ReadonlyMap<string, CanvasObject>,
) {
  const dependents = new Set<unknown>();
  for (const object of raw) {
    if (object.parentId) dependents.add(object.parentId);
    if (object.kind === "instance")
      dependents.add(
        (object.data.instance as { sourceId?: string } | undefined)?.sourceId,
      );
  }
  return new Set(
    raw
      .filter(
        (object) =>
          !object.parentId &&
          object.kind !== "instance" &&
          object.kind !== "connector" &&
          roots.has(object.id) &&
          !dependents.has(object.id) &&
          !Object.keys(designOf(object).bindings ?? {}).length,
      )
      .map(({ id }) => id),
  );
}

export function movedCanvasRoots(
  drafts: CanvasDrafts,
  movable: ReadonlySet<string>,
  roots: ReadonlyMap<string, CanvasObject>,
): Map<string, CanvasObject> | undefined {
  const moved = new Map<string, CanvasObject>();
  for (const [id, draft] of Object.entries(drafts)) {
    const root = roots.get(id);
    if (
      !root ||
      !movable.has(id) ||
      Object.keys(draft).some((key) => key !== "x" && key !== "y")
    )
      return undefined;
    moved.set(id, { ...root, ...draft });
  }
  return moved;
}
