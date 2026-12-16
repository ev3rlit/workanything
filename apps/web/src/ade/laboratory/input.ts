import type { Change } from "@workanything/ade-sdk";
import type { CanvasObject } from "../../document";
import { errorText } from "../model";
import { published, validateSheet, type Sheet } from "../workflow/data";
import { statusLabel } from "../channels/local";
import { reading } from "../channels/usePorts";
import { analyse, recipe, type Study } from "./study";
export type Signals = {
  samples?: Change<number[]>;
  a?: Change<number>;
  b?: Change<number>;
};
export function viewColumn(sheet: Sheet) {
  return (
    sheet.columns.find((_, index) =>
      sheet.rows.some(
        (row) =>
          row[index] !== null &&
          String(row[index]).trim() &&
          Number.isFinite(Number(row[index])),
      ),
    ) ?? sheet.columns[0]
  );
}
export function resolve(
  signals: Signals,
  source: CanvasObject | undefined,
  raw: unknown,
  linked: boolean,
  sourceId?: unknown,
) {
  let sheet: Sheet | undefined;
  let r = recipe.parse({});
  let study: Study | undefined;
  let error = "";
  try {
    r = recipe.parse(raw ?? {});
    if (linked) {
      const samples = signals.samples;
      if (samples?.status !== "connected" || !samples.packet)
        throw Error(statusLabel[samples?.status ?? "waiting"]);
      sheet = validateSheet({
        columns: ["x"],
        rows: samples.packet.value.map((n) => [n]),
      });
    } else if (source) sheet = published(source);
    else if (sourceId) throw Error("원본이 없거나 접근할 수 없습니다.");
    for (const name of ["a", "b"] as const) {
      const input = signals[name];
      if (input && input.status !== "unlinked" && reading(input) === undefined)
        throw Error(name + " · " + statusLabel[input.status]);
    }
    if (sheet)
      study = analyse(sheet, {
        ...r,
        column: linked ? "x" : r.column || viewColumn(sheet),
        group: linked ? "" : r.group,
        a: reading(signals.a) ?? r.a,
        b: reading(signals.b) ?? r.b,
      });
  } catch (e) {
    error = errorText(e);
  }
  return { sheet, r, study, error };
}
export function outputs(study?: Study) {
  const s = study?.summary;
  const values = study?.values;
  return {
    count: s?.stats?.count,
    mean: s?.stats?.mean,
    median: s?.stats?.median,
    sd: s?.stats?.sd,
    errors: s?.errors,
    passed: s ? !s.issues.length : undefined,
    samples:
      values?.length &&
      values.length <= 4096 &&
      JSON.stringify(values).length <= 64000
        ? values
        : undefined,
  };
}
