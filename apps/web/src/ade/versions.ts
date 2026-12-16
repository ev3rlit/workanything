import type { CanvasObject } from "../document";
import { ade, canonical, sha256 } from "./model";
import { literal } from "./agent/context";
import { published } from "./workflow/data";
export type SourceVersion = {
  objectId: string;
  hash: string;
  projection?: "literal" | "lean";
  title?: string;
  kind?: string;
};
import { referenceIndex } from "./access";
export { accessible, referenceIndex } from "./access";
export function fingerprint(item: CanvasObject) {
  const config = ade(item);
  const data = config
    ? Object.fromEntries(
        Object.entries(config).filter(
          ([k]) =>
            !(
              config.tool === "record" &&
              config.runId &&
              k === "measurements"
            ) &&
            k !== "runs" &&
            k !== "sourceVersions" &&
            k !== "stale" &&
            k !== "pinned" &&
            k !== "inHistory" &&
            k !== "mathView" &&
            k !== "planningView",
        ),
      )
    : item.kind === "database"
      ? published(item)
      : item.data;
  return canonical({
    kind: item.kind,
    title: item.title,
    text: item.kind === "database" ? "" : item.text,
    data,
    color: item.color,
  });
}
export async function version(item: CanvasObject): Promise<SourceVersion> {
  return {
    objectId: item.id,
    title: item.title,
    kind: item.kind,
    hash: await sha256(fingerprint(item)),
  };
}
export async function versions(items: CanvasObject[]) {
  return Promise.all(
    [...new Map(items.map((o) => [o.id, o])).values()].map(version),
  );
}
// Only the projection actually consumed by a run determines whether its result is current.
// Older workflow records used a digest of the literal, before projections were named.
export function sourceVersions(item?: CanvasObject): SourceVersion[] {
  const data = ade(item);
  const refs = data?.sourceVersions ?? item?.data.adeSourceVersions;
  return Array.isArray(refs)
    ? refs
        .filter(
          (v) =>
            v && typeof v.objectId === "string" && typeof v.hash === "string",
        )
        .map((v) =>
          data?.kind === "workflow-run" && !Object.hasOwn(v, "projection")
            ? { ...v, projection: "literal" }
            : v,
        )
    : [];
}
export function references(
  index: Map<string, CanvasObject>,
  initial: SourceVersion[],
) {
  const expanded = new Set<string>();
  const queue = [...initial];
  for (const ref of queue) {
    if (expanded.has(ref.objectId)) continue;
    expanded.add(ref.objectId);
    queue.push(...sourceVersions(index.get(ref.objectId)));
  }
  return queue;
}
export function projection(item: CanvasObject, mode?: string) {
  if (mode === "lean") {
    const m = ade(item);
    const settings = m?.lean as
      { claim?: string | null; tactic?: string; domain?: string } | undefined;
    return canonical({
      tool: m?.tool,
      formula: m?.formula ?? "a*x^2+b*x+c",
      a: m?.a ?? 1,
      b: m?.b ?? 0,
      c: m?.c ?? 0,
      claim: settings?.claim ?? null,
      tactic: settings?.tactic ?? "grind",
      domain: settings?.domain ?? "Int",
    });
  }
  return mode === "literal" ? literal(item) : fingerprint(item);
}
export async function compareVersions(
  index: Map<string, CanvasObject>,
  sources: SourceVersion[],
) {
  const cache = new Map<string, Promise<string>>();
  const changed = new Set<string>();
  for (const source of sources) {
    const item = index.get(source.objectId);
    const key = canonical([source.objectId, source.projection]);
    try {
      if (!item) {
        changed.add(source.objectId);
        continue;
      }
      if (!cache.has(key))
        cache.set(key, sha256(projection(item, source.projection)));
      if ((await cache.get(key)) !== source.hash) changed.add(source.objectId);
    } catch {
      changed.add(source.objectId);
    }
  }
  return [...changed];
}
export async function outdated(
  objects: CanvasObject[],
  sources: SourceVersion[],
) {
  const byId = referenceIndex(objects);
  return compareVersions(byId, references(byId, sources));
}
