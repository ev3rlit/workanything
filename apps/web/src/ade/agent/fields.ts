import { validPortName } from "@workanything/ade-sdk";
export type DisplayValue = string | number | boolean | null | number[];
export type Field = { name: string; value: DisplayValue; publish: boolean };
// Only top-level values can be individually released. Do not look through envelopes,
// authorization fields, nested JSON, fenced prose or external references.
export function fields(text: string): Field[] | undefined {
  if (text.length > 64000 || !text.trimStart().startsWith("{")) return;
  try {
    const data = JSON.parse(text);
    const entries = Object.entries(data);
    if (!entries.length || entries.length > 48) return;
    const rows: Field[] = [];
    for (const [name, value] of entries) {
      const numeric = typeof value === "number" && Number.isFinite(value);
      const series =
        Array.isArray(value) &&
        value.length > 0 &&
        value.length <= 4096 &&
        value.every(Number.isFinite);
      if (
        name.length > 128 ||
        !name.trim() ||
        !(
          numeric ||
          series ||
          typeof value === "string" ||
          typeof value === "boolean" ||
          value === null
        )
      )
        return;
      rows.push({
        name,
        value: value as DisplayValue,
        publish: (numeric || series) && validPortName(name),
      });
    }
    return rows;
  } catch {
    return;
  }
}
export function fieldSummary(text: string) {
  const rows = fields(text);
  if (!rows) return;
  return rows
    .slice(0, 4)
    .map(
      ({ name, value }) =>
        name +
        " " +
        (Array.isArray(value)
          ? value.length + "개"
          : String(value).slice(0, 80)),
    )
    .join("  ·  ");
}
