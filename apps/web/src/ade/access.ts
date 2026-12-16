import type { CanvasObject } from "../document";
export function accessible(objects: CanvasObject[], object: CanvasObject) {
  const index = new Map(objects.map((o) => [o.id, o]));
  let at: CanvasObject | undefined = object;
  const seen = new Set<string>();
  while (at) {
    if (
      seen.has(at.id) ||
      at.data.hidden ||
      at.data.localFileId ||
      at.data.noExport ||
      at.data.private
    )
      return false;
    seen.add(at.id);
    if (!at.parentId) return true;
    at = index.get(at.parentId);
  }
  return false;
}
export function referenceIndex(objects: CanvasObject[]) {
  const map = new Map(objects.map((o) => [o.id, o]));
  const status = new Map<string, boolean>();
  function allowed(o: CanvasObject): boolean {
    if (status.has(o.id)) return status.get(o.id)!;
    const parents = new Set<string>();
    let at: CanvasObject | undefined = o;
    while (at) {
      if (status.has(at.id)) {
        status.set(o.id, status.get(at.id)!);
        return status.get(o.id)!;
      }
      if (
        parents.has(at.id) ||
        at.data.hidden ||
        at.data.localFileId ||
        at.data.noExport ||
        at.data.private
      )
        break;
      parents.add(at.id);
      if (!at.parentId) {
        for (const id of parents) status.set(id, true);
        return true;
      }
      at = map.get(at.parentId);
    }
    for (const id of parents) status.set(id, false);
    return false;
  }
  return new Map(objects.filter(allowed).map((o) => [o.id, o]));
}
