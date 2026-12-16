import { useEffect, useState } from "react";
import type { CanvasObject } from "../document";
import { ade, canonical } from "./model";
import {
  compareVersions,
  projection,
  referenceIndex,
  references,
  sourceVersions,
} from "./versions";
export { sourceVersions } from "./versions";
// Fingerprint only the referenced objects. A camera move or editing an unrelated note
// must not invalidate an existing measurement or start a new run.
export function useOutdated(
  objects: CanvasObject[],
  item?: CanvasObject,
  enabled = true,
) {
  const refs = sourceVersions(item);
  const byId = enabled && refs.length ? referenceIndex(objects) : undefined;
  const all = byId ? references(byId, refs) : [];
  const key = byId
    ? canonical(
        all.map(({ objectId, hash, projection: mode }) => {
          const o = byId.get(objectId);
          try {
            return [objectId, hash, mode, o ? projection(o, mode) : null];
          } catch {
            return [objectId, hash, mode, null];
          }
        }),
      )
    : "";
  const [value, set] = useState<{ key: string; stale: string[] }>({
    key: "",
    stale: [],
  });
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    void compareVersions(byId!, all).then((stale) => {
      if (!stopped) set({ key, stale });
    });
    return () => {
      stopped = true;
    };
  }, [key]);
  return !key ? [] : value.key === key ? value.stale : undefined;
}
export function Freshness({
  objects,
  item,
}: {
  objects: CanvasObject[];
  item: CanvasObject;
}) {
  const stale = useOutdated(objects, item);
  if (!stale?.length) return null;
  // Applying a suggestion necessarily changes the requested input. Only suppress
  // that notice while the saved adoption and the current literal still match.
  if (ade(item)?.runId) {
    const index = referenceIndex(objects);
    const adopted = objects.filter(
      (o) =>
        ade(o)?.sourceId === item.id &&
        ade(o)?.kind === "accepted-edit" &&
        index.has(o.id),
    );
    if (
      stale.every((id) => {
        const target = index.get(id);
        if (!target) return false;
        try {
          return adopted.some(
            (o) =>
              ade(o)?.originalId === id &&
              o.text === projection(target, "literal"),
          );
        } catch {
          return false;
        }
      })
    )
      return null;
  }
  return (
    <span className="ade-outdated" role="status">
      원본 변경
    </span>
  );
}
