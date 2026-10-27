/** A field patch retains independent shared maps, including concurrent child insertions. */
export function uiDataDiff(
  before: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(next)])) {
    const a = before[key],
      b = next[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    patch[key] =
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
        ? uiDataDiff(a as Record<string, unknown>, b as Record<string, unknown>)
        : b;
  }
  return patch;
}
