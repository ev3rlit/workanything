import {
  objectFromMap,
  type CanvasObject,
  type DocumentSession,
} from "./document";

const COLOR_KINDS = new Set(["sticky", "shape", "section", "connector"]);
export const SELECTION_COLORS = [
  { color: "#fff1a8", name: "노랑" },
  { color: "#fbcfe8", name: "분홍" },
  { color: "#bfdbfe", name: "파랑" },
  { color: "#bbf7d0", name: "초록" },
  { color: "#ddd6fe", name: "보라" },
  { color: "#ffffff", name: "흰색" },
] as const;

export function canColorSelection(
  objects: CanvasObject[],
  ids: string[],
): boolean {
  const selected = new Set(ids);
  const targets = objects.filter((object) => selected.has(object.id));
  return (
    selected.size > 0 &&
    targets.length === selected.size &&
    targets.every(
      (object) => COLOR_KINDS.has(object.kind) && !object.data.locked,
    )
  );
}

/** Recheck current maps at action time; one choice is one local undo transaction. */
export function recolorSelection(
  session: Pick<
    DocumentSession,
    "editable" | "objects" | "undoManager" | "transact"
  >,
  ids: string[],
  color: string,
): boolean {
  if (!session.editable || !/^#[0-9a-f]{6}$/i.test(color)) return false;
  const unique = [...new Set(ids)];
  const maps = unique.map((id) => session.objects.get(id));
  if (maps.some((map) => !map)) return false;
  const objects = maps.map((map) => objectFromMap(map!));
  if (
    !canColorSelection(objects, unique) ||
    objects.every((object) => object.color === color)
  )
    return false;
  session.undoManager.stopCapturing();
  session.transact(() => maps.forEach((map) => map!.set("color", color)));
  session.undoManager.stopCapturing();
  return true;
}
