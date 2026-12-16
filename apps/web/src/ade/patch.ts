import { diffLines } from "diff";
export function changedLines(base: string, after: string) {
  const diff = diffLines(base, after, { maxEditLength: 3000, timeout: 140 });
  if (!diff) return;
  return diff.map((d) => ({
    mark: d.added ? "+" : d.removed ? "-" : " ",
    value: d.value,
  }));
}
export function reviewLines(base: string, after: string) {
  if (base.length + after.length > 200_000) return;
  const chunks = changedLines(base, after);
  if (!chunks) return;
  const rows: { mark: string; start: number; code: string }[] = [];
  let left = 1,
    right = 1;
  for (const { mark, value } of chunks) {
    const count = value.split("\n").length - (value.endsWith("\n") ? 1 : 0);
    if (mark !== " ") {
      if (rows.length >= 80) return;
      rows.push({
        mark,
        start: mark === "-" ? left : right,
        code: value.endsWith("\n") ? value.slice(0, -1) : value,
      });
    }
    if (mark !== "+") left += count;
    if (mark !== "-") right += count;
  }
  return rows;
}
