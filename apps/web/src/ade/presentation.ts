import type { CanvasObject } from "../document";
import { ade } from "./model";

// A run kept in its tool history remains searchable and exportable. Selection,
// a live channel, an explicit pin or loss of the parent makes it visible in place.
export function presented(
  objects: CanvasObject[],
  selected: readonly string[] = [],
) {
  const keep = new Set(selected),
    byId = new Map(objects.map((o) => [o.id, o]));
  for (const o of objects) {
    if (o.kind !== "connector") continue;
    if (o.data.channel || keep.has(o.id) || !o.data.adeGenerated) {
      keep.add(String(o.data.fromId));
      keep.add(String(o.data.toId));
    }
  }
  const collapsed = new Set<string>();
  for (const o of objects) {
    const data = ade(o);
    if (
      data?.tool !== "record" ||
      data.inHistory !== true ||
      keep.has(o.id) ||
      data.pinned === true
    )
      continue;
    const source = byId.get(String(data.sourceId));
    if (
      ((data.kind === "review" && ade(source)?.kind === "verification-run") ||
        [
          "agent",
          "verification",
          "intelligence",
          "math",
          "planning",
          "architecture",
          "scenario",
          "laboratory",
          "art",
          "model",
          "document",
          "devices",
          "marketplace",
        ].includes(ade(source)?.tool ?? "")) &&
      !source?.data.hidden
    )
      collapsed.add(o.id);
  }
  return collapsed.size
    ? objects.filter(
        (o) =>
          !collapsed.has(o.id) &&
          !(
            o.kind === "connector" &&
            (collapsed.has(String(o.data.fromId)) ||
              collapsed.has(String(o.data.toId)))
          ),
      )
    : objects;
}
