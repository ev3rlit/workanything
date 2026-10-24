import type { JsonValue } from "./dataObjects";

/** Bounded literal search, including children hidden by collapsed tree nodes. */
export function searchJson(value: JsonValue, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  const matches: { path: string; preview: string }[] = [];
  const pending: { path: string; name: string; value: JsonValue }[] = [
    { path: "", name: "$", value },
  ];
  let visited = 0;
  if (!needle) return { matches, limited: false };
  while (pending.length && visited < 100000 && matches.length < 200) {
    const item = pending.pop()!;
    visited++;
    const container = item.value !== null && typeof item.value === "object";
    const preview = container
      ? Array.isArray(item.value)
        ? `배열 ${item.value.length}`
        : `오브젝트 ${Object.keys(item.value as object).length}`
      : JSON.stringify(item.value);
    if (
      `${item.name} ${container ? "" : preview}`
        .toLocaleLowerCase()
        .includes(needle)
    )
      matches.push({ path: item.path || "/", preview: preview.slice(0, 500) });
    if (container) {
      const entries = Object.entries(item.value as Record<string, JsonValue>);
      for (let index = entries.length - 1; index >= 0; index--) {
        const [name, child] = entries[index];
        pending.push({
          name,
          path: `${item.path}/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`,
          value: child,
        });
      }
    }
  }
  return { matches, limited: pending.length > 0 };
}
