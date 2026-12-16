import type { CanvasObject } from "../document";
import { referenceIndex } from "./access";
import { ade, tools } from "./model";

// Keep common names short. A duplicated name is insufficient evidence for
// granting access or choosing a source after a branch or a paste.
export function captions(objects: CanvasObject[]) {
  const visible = referenceIndex(objects);
  const copies = new Map<string, string>(),
    origins = new Set<string>();
  const byTitle = new Map<string, CanvasObject[]>();
  for (const o of visible.values()) {
    if (o.kind === "connector") continue;
    const name = o.title.trim() || o.kind;
    const list = byTitle.get(name) ?? [];
    list.push(o);
    byTitle.set(name, list);
    const a = ade(o);
    if (a?.kind === "branch" && Array.isArray(a.pairs)) {
      for (const pair of a.pairs)
        if (
          Array.isArray(pair) &&
          pair.length === 2 &&
          visible.has(pair[0]) &&
          visible.has(pair[1])
        ) {
          copies.set(pair[1], name);
          origins.add(pair[0]);
        }
    }
  }
  const titles = new Map<string, string>();
  for (const [name, items] of byTitle) {
    if (items.length === 1) {
      titles.set(items[0].id, name);
      continue;
    }
    const type = (o: CanvasObject) => {
      const data = ade(o);
      return data
        ? tools[data.tool]
        : ((
            {
              table: "표",
              code: "코드",
              image: "이미지",
              text: "텍스트",
              markdown: "문서",
            } as Record<string, string>
          )[o.kind] ?? o.kind);
    };
    const distinguishTypes = new Set(items.map(type)).size > 1;
    const labels = items.map(
      (o) =>
        copies.get(o.id) ??
        (origins.has(o.id)
          ? "원본"
          : (visible.get(o.parentId ?? "")?.title ??
            (distinguishTypes ? type(o) : undefined))),
    );
    const count = new Map<string | undefined, number>();
    labels.forEach((label) => count.set(label, (count.get(label) ?? 0) + 1));
    let size = 5;
    while (
      size < 64 &&
      new Set(items.map((o) => o.id.slice(0, size))).size < items.length
    )
      size++;
    items.forEach((o, i) => {
      const who = labels[i];
      const tag =
        who && count.get(who) === 1
          ? who
          : [who, o.id.slice(0, size)].filter(Boolean).join(" ");
      titles.set(o.id, name + " · " + tag);
    });
  }
  return titles;
}
