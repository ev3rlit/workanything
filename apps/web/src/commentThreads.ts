import type { CanvasObject } from "./document";
import { reviewComments } from "./dataObjects";

export function objectCommentInfo(
  object: CanvasObject,
  legacy: CanvasObject[] = [],
) {
  const items = reviewComments(object);
  const unverified =
    object.data.comments !== undefined ||
    (object.data.review !== undefined &&
      (object.data.review as { namespace?: string } | null)?.namespace !==
        "workanything.review.v1") ||
    (object.data.review != null &&
      typeof object.data.review === "object" &&
      "imported" in object.data.review);
  return {
    object,
    items,
    legacy,
    count: items.length + legacy.length,
    open: items.filter((item) => item.status !== "resolved").length,
    hasRecords: items.length > 0 || legacy.length > 0 || unverified,
    preview: items.at(-1)?.text ?? legacy.at(-1)?.text ?? "이전 형식의 기록",
    updatedAt: items.at(-1)?.createdAt ?? "",
  };
}
export function commentThreads(objects: CanvasObject[]) {
  const legacy = new Map<string, CanvasObject[]>();
  for (const object of objects)
    if (object.kind === "comment" && typeof object.data.objectId === "string") {
      const rows = legacy.get(object.data.objectId) ?? [];
      rows.push(object);
      legacy.set(object.data.objectId, rows);
    }
  return objects
    .filter((object) => object.kind !== "comment")
    .map((object) => objectCommentInfo(object, legacy.get(object.id)))
    .filter((thread) => thread.hasRecords)
    .sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.object.title.localeCompare(b.object.title),
    );
}
