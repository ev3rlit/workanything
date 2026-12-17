import { orderedData, type TableData } from "../../dataObjects";
import type { CanvasObject, DocumentSession } from "../../document";
import { setSharedPath } from "../../design";
import { ade, assertExecution, canonical, commit, writable } from "../model";
import { buildEntry } from "../compute";
import {
  balanceSchema,
  designSchema,
  defaultDesign,
  settingsSchema,
  sides,
  stats,
  rulesSchema,
  type Stat,
  type Side,
  type Balance,
  type Settings,
} from "./garden";
import { exampleSource } from "./entry";

type Cell = { row: string; column: string; raw: string };
export function bindTable(object?: CanvasObject) {
  if (!object || object.kind !== "table" || !object.data.table)
    throw Error("밸런스 표 연결이 끊겼습니다.");
  const table = object.data.table as TableData;
  const columns = orderedData(table.columns),
    rows = orderedData(table.rows);
  const header = (name: string) => {
    const matched = columns.filter(
      (c) => c.label.trim().toLowerCase() === name,
    );
    if (matched.length !== 1) throw Error(name + " 열이 하나 필요합니다.");
    const id = matched[0].id;
    if (!/^[a-z0-9_-]+$/i.test(id) || !Object.hasOwn(table.columns, id))
      throw Error("열 ID 오류");
    return id;
  };
  const id = header("id");
  const cells = {} as Record<Side, Record<Stat, Cell>>;
  const balance = {} as Balance;
  for (const side of sides) {
    const matching = rows.filter((row) => row.cells[id]?.trim() === side);
    if (matching.length !== 1) throw Error(side + " 행이 하나 필요합니다.");
    const row = matching[0];
    if (!/^[a-z0-9_-]+$/i.test(row.id) || !Object.hasOwn(table.rows, row.id))
      throw Error("행 ID 오류");
    cells[side] = {} as Record<Stat, Cell>;
    balance[side] = {} as Balance[Side];
    for (const field of stats) {
      const column = header(field),
        raw = row.cells[column];
      if (typeof raw !== "string" || !/^\d+(?:\.\d+)?$/.test(raw.trim()))
        throw Error(side + " · " + field + " 숫자가 필요합니다.");
      balance[side][field] = Number(raw);
      cells[side][field] = { column, row: row.id, raw };
    }
  }
  const result = balanceSchema.safeParse(balance);
  if (!result.success)
    throw Error("표 범위 오류 · " + result.error.issues[0].path.join(" / "));
  return { cells, balance: result.data, id: object.id };
}
export type Binding = ReturnType<typeof bindTable>;
export type Change = { side: Side; field: Stat; value: number };
export function prepareStats(
  session: DocumentSession,
  before: Binding,
  changes: Change[],
) {
  const actual = bindTable(writable(session, before.id));
  const next = structuredClone(actual.balance);
  const writes = changes.map(({ side, field, value }) => {
    const cell = actual.cells[side][field];
    if (canonical(cell) !== canonical(before.cells[side][field]))
      throw Error(
        "같은 셀의 값이나 연결이 바뀌었습니다. 새 입력으로 비교하세요.",
      );
    next[side][field] = value;
    return {
      path: "data.table.rows." + cell.row + ".cells." + cell.column,
      value: String(value),
    };
  });
  balanceSchema.parse(next);
  const map = session.objects.get(before.id)!;
  return () => {
    for (const { path, value } of writes) setSharedPath(map, path, value);
  };
}
export function setStat(
  session: DocumentSession,
  gameId: string,
  before: Binding,
  change: Change,
) {
  const game = assertExecution(session, gameId);
  if (ade(game)?.sourceId !== before.id) throw Error("표 연결이 바뀌었습니다.");
  commit(session, [], prepareStats(session, before, [change]));
}
export function sourceFor(objects: CanvasObject[], game?: CanvasObject) {
  const data = ade(game);
  if (data?.tool !== "game") throw Error("실행할 게임을 선택하세요.");
  const table = objects.find((o) => o.id === data.sourceId);
  const binding = bindTable(table);
  const entry = objects.find((o) => o.id === data.entryId);
  if (data.entryId && entry?.kind !== "code")
    throw Error("TypeScript 진입점 연결이 끊겼습니다.");
  const source = entry?.text ?? data.gameSource ?? exampleSource;
  if (typeof source !== "string" || !source.trim())
    throw Error("게임 규칙 원문을 확인하세요.");
  const design = designSchema.parse(data.design ?? defaultDesign);
  const seed = data.seed ?? 7341;
  const overrides = data.parameters ?? {};
  return { binding, table: table!, entry, source, design, seed, overrides };
}
export type Source = ReturnType<typeof sourceFor>;
export function versionOf(input: Source) {
  return canonical({
    binding: input.binding,
    entryId: input.entry?.id,
    source: input.source,
    design: input.design,
    seed: input.seed,
    overrides: input.overrides,
  });
}
export async function buildGame(input: Source, signal?: AbortSignal) {
  if (typeof input.seed !== "number") throw Error("시드를 확인하세요.");
  const { value, ...artifact } = await buildEntry(
    input.source,
    { seed: input.seed },
    signal,
  );
  const rules = rulesSchema.parse(value);
  const overrides = rulesSchema
    .pick({ gravity: true, spawnRate: true, power: true, critical: true })
    .partial()
    .parse(input.overrides);
  const settings: Settings = settingsSchema.parse({
    balance: input.binding.balance,
    design: input.design,
    rules: { ...rules, ...overrides },
    seed: input.seed,
  });
  return { artifact, settings, rules };
}
export type Build = Awaited<ReturnType<typeof buildGame>>;
