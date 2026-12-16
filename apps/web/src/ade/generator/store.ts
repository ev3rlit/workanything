import Papa from "papaparse";
import { readTool, type ToolSpec } from "@workanything/ade-sdk/tool";
import {
  createDataObject,
  orderedData,
  tableFromCsv,
  type TableData,
} from "../../dataObjects";
import type { CanvasObject, DocumentSession } from "../../document";
import { setSharedPath } from "../../design";
import type { Sheet } from "../workflow/data";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  configure,
  link,
  nextPosition,
  writable,
} from "../model";
import { fingerprint, referenceIndex, versions } from "../versions";
import { channels } from "../channels/session";
import { spec } from "./spec";

function current(session: DocumentSession, original: CanvasObject) {
  const live = assertExecution(session, original.id);
  if (
    ade(live)?.tool !== "generator" ||
    canonical(ade(original)) !== canonical(ade(live))
  )
    throw Error("도구 설정이 바뀌었습니다. 다시 확인하세요.");
  return live;
}
export function saveRecipe(
  session: DocumentSession,
  object: CanvasObject,
  value: ToolSpec,
  prompt?: string,
) {
  const live = current(session, object);
  const recipe = readTool(value);
  const old = spec(ade(live));
  if (old && old.kind !== recipe.kind)
    throw Error("종류가 다른 도구는 새로 추가하세요.");
  const map = session.objects.get(live.id)!;
  if (!old) {
    const config = { recipe, prompt: (prompt ?? "").slice(0, 1000) };
    checkSize({ ...ade(live), ...config });
    commit(session, [], () => {
      setSharedPath(map, "data.ade.recipe", recipe);
      setSharedPath(map, "data.ade.prompt", config.prompt);
      map.set("title", recipe.title);
    });
  } else commit(session, [], () => configure(session, live.id, { recipe }));
}
export function connectSource(
  session: DocumentSession,
  object: CanvasObject,
  source?: CanvasObject,
  column = "",
) {
  const live = current(session, object),
    objects = session.snapshot().objects;
  const input = source && referenceIndex(objects).get(source.id);
  const kind = spec(ade(live))?.kind;
  if (
    source &&
    (!input ||
      (kind === "sprites"
        ? input.kind !== "image" && ade(input)?.tool !== "art"
        : input.kind !== "table"))
  )
    throw Error("공개한 입력을 선택하세요.");
  const owned = objects.filter(
    (o) =>
      o.kind === "connector" &&
      o.data.toId === object.id &&
      o.data.generator === object.id,
  );
  for (const old of owned) writable(session, old.id);
  const edge = input && link(input, live, "input");
  if (edge) edge.data.generator = live.id;
  commit(session, edge ? [edge] : [], () => {
    configure(session, live.id, { sourceId: input?.id ?? "", column });
    for (const old of owned) session.objects.delete(old.id);
  });
}
export async function applySheet(
  session: DocumentSession,
  object: CanvasObject,
  sheet: Sheet,
) {
  const live = current(session, object);
  const currentSheet = channels(session).read(object.id).generated?.output
    .sheet;
  if (!currentSheet || canonical(currentSheet) !== canonical(sheet))
    throw Error("입력이 바뀌었습니다.");
  const all = referenceIndex(session.snapshot().objects);
  const graph = channels(session);
  const ids = new Set([live.id]);
  for (const id of ids) {
    const item = all.get(id);
    if (!item) throw Error("입력 권한을 확인하세요.");
    const input = ade(item)?.sourceId;
    if (typeof input === "string" && input) ids.add(input);
    for (const w of graph.list())
      if (w.target === id) {
        ids.add(w.source);
        ids.add(w.id);
      }
  }
  const inputs = [...ids].map((id) => all.get(id)!);
  const refs = await versions(inputs);
  current(session, object);
  const latest = referenceIndex(session.snapshot().objects);
  if (
    inputs.some(
      (o) =>
        !latest.has(o.id) || fingerprint(latest.get(o.id)!) !== fingerprint(o),
    ) ||
    canonical(channels(session).read(object.id).generated?.output.sheet) !==
      canonical(sheet)
  )
    throw Error("입력이 바뀌었습니다.");
  const table = tableFromCsv(
    Papa.unparse({ fields: sheet.columns, data: sheet.rows }, { quotes: true }),
  );
  const pos = nextPosition(live, session.snapshot().objects, 440, 330);
  const result = createDataObject("table", pos.x, pos.y, pos.z, live.title);
  result.width = 440;
  result.height = 330;
  result.data.table = table;
  result.data.adeSourceVersions = refs;
  const edge = link(live, result, "derived");
  commit(session, [result, edge]);
  return result;
}
export function editCell(
  session: DocumentSession,
  tool: CanvasObject,
  table: CanvasObject,
  rowId: string,
  colId: string,
  next: string,
) {
  const live = current(session, tool),
    id = table.id;
  if (
    spec(ade(live))?.kind !== "manager" ||
    ade(live)?.sourceId !== id ||
    !referenceIndex(session.snapshot().objects).has(id)
  )
    throw Error("관리 대상이 변경됐습니다.");
  const target = writable(session, id);
  const old = table.data.table as TableData,
    now = target.data.table as TableData;
  if (
    ![rowId, colId].every((s) => /^[a-z0-9_-]+$/i.test(s)) ||
    !Object.hasOwn(now.rows, rowId) ||
    !Object.hasOwn(now.columns, colId) ||
    now.columns[colId].label !== old.columns[colId]?.label ||
    now.rows[rowId].cells[colId] !== old.rows[rowId]?.cells[colId]
  )
    throw Error("같은 셀이 변경되었습니다.");
  if (next.length > 65536) throw Error("셀 크기를 확인하세요.");
  const after = structuredClone(now);
  after.rows[rowId].cells[colId] = next;
  checkSize({ ...target.data, table: after });
  commit(session, [], () =>
    setSharedPath(
      session.objects.get(id)!,
      "data.table.rows." + rowId + ".cells." + colId,
      next,
    ),
  );
}
export function columns(table?: CanvasObject) {
  if (table?.kind !== "table") return [];
  return orderedData((table.data.table as TableData).columns);
}
