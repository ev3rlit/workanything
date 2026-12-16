import Papa from "papaparse";
import { z } from "zod";
export const dataset = z.strictObject({
  columns: z.array(z.string().min(1).max(200)).min(1).max(100),
  rows: z
    .array(
      z
        .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .max(100),
    )
    .max(10000),
  truncated: z.boolean().optional(),
});
export type Sheet = z.infer<typeof dataset>;
export function validateSheet(input: unknown) {
  const sheet = dataset.parse(input);
  if (
    sheet.columns.length * sheet.rows.length > 60000 ||
    !sheet.rows.length ||
    new Set(sheet.columns).size !== sheet.columns.length ||
    sheet.rows.some((row) => row.length !== sheet.columns.length)
  )
    throw Error("열 이름 중복, 행 길이 또는 데이터 크기를 확인하세요.");
  return sheet;
}
export function parseCsv(text: string): Sheet {
  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: "greedy",
    delimiter: ",",
  });
  if (parsed.errors.length)
    throw Error("CSV 구문 오류 · " + parsed.errors[0].message);
  return validateSheet({ columns: parsed.data[0], rows: parsed.data.slice(1) });
}
export function values(sheet: Sheet, column: string) {
  if (!sheet.columns.includes(column))
    throw Error("숫자 열을 확인하세요 · " + column);
  const idx = sheet.columns.indexOf(column);
  return sheet.rows.map((row, i) => {
    const raw = row[idx];
    if (
      !(
        typeof raw === "number" ||
        (typeof raw === "string" &&
          /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(raw.trim()))
      ) ||
      !Number.isFinite(Number(raw))
    )
      throw Error(column + " · " + (i + 1) + "행에 유한한 숫자가 필요합니다.");
    return Number(raw);
  });
}
export function statistics(numbers: number[]) {
  const n = numbers.length;
  if (!n || n > 12000 || !numbers.every(Number.isFinite))
    throw Error("통계에 유한한 수가 필요합니다.");
  const sorted = [...numbers].sort((a, b) => a - b);
  let mean = 0,
    m2 = 0;
  numbers.forEach((x, i) => {
    const delta = x - mean;
    mean += delta / (i + 1);
    m2 += delta * (x - mean);
  });
  const stats = {
    count: n,
    min: sorted[0],
    max: sorted[n - 1],
    mean,
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    sd: Math.sqrt(Math.max(0, m2 / n)),
  };
  if (!Object.values(stats).every(Number.isFinite))
    throw Error("통계 수치 한도 초과");
  return stats;
}
export function sheetCsv(sheet: Sheet) {
  return Papa.unparse(
    { fields: sheet.columns, data: sheet.rows },
    { escapeFormulae: true },
  );
}
