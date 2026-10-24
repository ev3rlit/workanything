import type { CanvasObject } from "./document";
import { resolvedConnectorChildren } from "./figjamDrawing";
import {
  designOf,
  ordered,
  resolveDesignTree,
  resolveCanvasObjects,
} from "./design";
export type EffectSnapshot = {
  namespace: "workanything.effect-snapshot.v1";
  url: string;
  assetId: string;
  observedAt: string;
  fingerprint: string;
  fingerprintVersion?: 2;
  width: number;
  height: number;
  inputs: { time: number; pointer: [number, number] };
};
/** Canonical equality fingerprint, not an attestation of trusted source or execution. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(
        ([key, child]) =>
          child !== undefined &&
          (!key.startsWith("__") || key === "__resolvedTheme"),
      )
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
async function fingerprint(
  object: CanvasObject,
  objects: CanvasObject[],
  legacy: boolean,
): Promise<string> {
  let found: CanvasObject | undefined;
  const find = (node: CanvasObject) => {
    if (node.id === object.id) found = node;
    for (const child of resolvedConnectorChildren(node)) find(child);
  };
  for (const root of resolveCanvasObjects(objects)) find(root);
  const visual =
    found ??
    (objects.some((item) => item.id === object.id)
      ? resolveDesignTree(objects, object.id)
      : object);
  const ids = new Set<string>();
  const collect = (item: CanvasObject) => {
    for (const paint of ordered(designOf(item).fills))
      if (paint.shaderId) ids.add(paint.shaderId);
    for (const effect of ordered(designOf(item).shaderEffects))
      ids.add(effect.shaderId);
    for (const child of resolvedConnectorChildren(item)) collect(child);
  };
  if (visual) collect(visual);
  const clean = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(clean)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(
                ([key, child]) =>
                  key !== "effectSnapshot" &&
                  (legacy ||
                    key !== "parentId" ||
                    child != null ||
                    !(
                      typeof (value as CanvasObject).id === "string" &&
                      typeof (value as CanvasObject).kind === "string" &&
                      typeof (value as CanvasObject).width === "number" &&
                      typeof (value as CanvasObject).height === "number"
                    )) &&
                  (!key.startsWith("__") || key === "__resolvedTheme"),
              )
              .map(([key, child]) => [key, clean(child)]),
          )
        : value;
  const value = {
    object: clean(visual),
    sources: objects
      .filter(
        (item) =>
          ids.has(item.id) || ["font", "variable", "theme"].includes(item.kind),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((item) => [item.id, item.text, clean(item.data)]),
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical(value)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
export function effectFingerprint(
  object: CanvasObject,
  objects: CanvasObject[],
): Promise<string> {
  return fingerprint(object, objects, false);
}
/** Exact old raw-object algorithm, only for reading existing snapshots. */
export function legacyEffectFingerprint(
  object: CanvasObject,
  objects: CanvasObject[],
): Promise<string> {
  return fingerprint(object, objects, true);
}
export async function effectSnapshotState(
  object: CanvasObject,
  objects: CanvasObject[],
): Promise<"missing" | "stale" | "fresh"> {
  const snapshot = object.data.effectSnapshot as EffectSnapshot | undefined;
  return snapshot?.namespace !== "workanything.effect-snapshot.v1"
    ? "missing"
    : snapshot.fingerprint === (await effectFingerprint(object, objects)) ||
        (snapshot.fingerprintVersion !== 2 &&
          snapshot.fingerprint ===
            (await legacyEffectFingerprint(object, objects)))
      ? "fresh"
      : "stale";
}
