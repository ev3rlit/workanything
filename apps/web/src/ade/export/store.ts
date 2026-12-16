import { readTool } from "@workanything/ade-sdk/tool";
import { orderedData, type TableData } from "../../dataObjects";
import { setSharedPath } from "../../design";
import type { CanvasObject, DocumentSession } from "../../document";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  sha256,
  writable,
} from "../model";
import {
  fingerprint,
  outdated,
  referenceIndex,
  sourceVersions,
  version,
  versions,
} from "../versions";
import { channels } from "../channels/session";
import { formulaSettings } from "../channels/contracts";
import { embed, responses } from "../documents/store";
import { published } from "../workflow/data";
import { buildGame, sourceFor } from "../game/binding";
import { series } from "../math/expression";
import {
  changes,
  single,
  type Application,
  type Component,
  type Panel,
  type Proposal,
  type Target,
} from "./contract";
import { bundle } from "./portable";

export function typeFor(item: CanvasObject) {
  const data = ade(item);
  if (item.kind === "table" || (item.kind === "database" && item.data.snapshot))
    return "sheet";
  if (ade(item)?.tool === "formula") return "chart";
  if (data?.tool === "metric") return "metric";
  if (data?.tool === "document") return embed.safeParse(data.embed).data?.type;
  if (data?.tool === "generator") {
    const recipe = data.recipe as { kind?: string };
    if (recipe?.kind && !["sprites", "manager"].includes(recipe.kind))
      return "tool";
  }
  if (data?.tool === "game" && (data.engine ?? "three") === "three")
    return "play";
  if (["text", "markdown", "sticky", "decision"].includes(item.kind))
    return "text";
}
export function accepts(mode: Target, item: CanvasObject) {
  const kind = typeFor(item);
  switch (mode) {
    case "team":
      return item.kind === "table";
    case "game":
      return kind === "play";
    case "tool":
      return kind === "tool";
    case "lesson":
      return kind === "chart" || kind === "tool";
    case "document":
      return ade(item)?.tool === "document";
    case "dashboard":
      return ["metric", "sheet", "chart", "tool"].includes(kind ?? "");
    case "web":
      return !!kind;
  }
}
// Disclose the complete input set before compiling or materializing any result.
// A rendered image, a placement or a saved runtime connection never authorizes another read.
export function inputsFor(
  session: DocumentSession,
  objects: CanvasObject[],
  ids: string[],
) {
  const index = referenceIndex(objects);
  const idsRead = new Set(ids);
  for (const id of idsRead) {
    const item = index.get(id);
    if (!item) throw Error("입력에 접근할 수 없습니다.");
    const data = ade(item);
    if (data && ["game", "document", "generator"].includes(data.tool))
      for (const k of ["sourceId", "entryId", "modelId", "bodyId"]) {
        if (typeof data[k] === "string" && data[k])
          idsRead.add(data[k] as string);
      }
    for (const ref of sourceVersions(item)) idsRead.add(ref.objectId);
    for (const wire of channels(session).list())
      if (wire.target === id) {
        idsRead.add(wire.id);
        idsRead.add(wire.source);
      }
  }
  const refs = [...idsRead].map((id) => index.get(id)!);
  if (refs.some((o) => o.kind.startsWith("plugin:")))
    throw Error("확장 출력은 사용자가 검토한 표로 먼저 적용하세요.");
  return refs;
}
export type Request = {
  title: string;
  mode: Target;
  ids: string[];
  lesson: NonNullable<Application["lesson"]>;
};
export type Rendered = {
  config: Request;
  html: string;
  app: Application;
  digest: string;
  versions: Awaited<ReturnType<typeof versions>>;
  actor: string;
};
async function project(
  session: DocumentSession,
  index: Map<string, CanvasObject>,
  item: CanvasObject,
  signal: AbortSignal,
): Promise<Component> {
  const data = ade(item);
  if (data?.tool === "document") {
    const value = embed.parse(data.embed);
    if (value.type === "http") {
      const saved = responses(index.get(String(data.sourceId))).find(
        (v) => v.id === value.response,
      );
      if (!saved) throw Error("저장한 응답을 확인하세요.");
      return {
        type: "response",
        method: saved.request.method,
        status: saved.status,
        observed: saved.observedAt,
        body: saved.body,
      };
    }
    if (value.type === "play") {
      if (value.engine !== "three")
        throw Error("단일 HTML에는 Three.js 장면을 선택하세요.");
      return { type: "play", settings: value.settings };
    }
    return value;
  }
  const input = channels(session).read(item.id);
  if (
    Object.values(input.inputs).some(
      (v) => v.status !== "connected" && v.status !== "unlinked",
    )
  )
    throw Error("오브젝트의 입력 연결을 확인하세요.");
  switch (typeFor(item)) {
    case "play": {
      assertExecution(session, item.id);
      const { settings } = await buildGame(
        sourceFor([...index.values()], item),
        signal,
      );
      return { type: "play", settings };
    }
    case "sheet":
      return { type: "sheet", sheet: published(item) };
    case "text":
      return { type: "text", body: item.text };
    case "metric": {
      const samples = input.series;
      if (!samples?.length || !samples.every(Number.isFinite))
        throw Error("관측 데이터가 없습니다.");
      return {
        type: "metric",
        samples: [...samples],
        unit: String(data?.unit ?? ""),
      };
    }
    case "chart": {
      const formula = formulaSettings.parse(data);
      const a = Number(input.inputs.a?.packet?.value ?? 1),
        b = Number(input.inputs.b?.packet?.value ?? 0);
      const x =
        (input.inputs.x?.packet?.value as number[] | undefined) ??
        Array.from(
          { length: formula.count },
          (_, i) =>
            formula.from +
            ((formula.to - formula.from) * i) / (formula.count - 1),
        );
      series(formula.formula, x, { a, b });
      return { type: "chart", formula: formula.formula, x: [...x], a, b };
    }
    case "tool": {
      if (!input.generated)
        throw Error(input.issue ?? "도구 출력을 기다리세요.");
      const spec = readTool(input.generated.spec);
      const values =
        spec.kind === "conversion"
          ? input.generated.output.sheet.rows.map((row) => Number(row[0]))
          : undefined;
      return { type: "tool", spec, values };
    }
    default:
      throw Error("내보낼 수 없는 원본입니다.");
  }
}
export async function materialize(
  session: DocumentSession,
  origin: CanvasObject,
  config: Request,
  inspected: CanvasObject[],
  signal: AbortSignal,
) {
  assertExecution(session, origin.id);
  const { title, ids, mode, lesson } = config;
  if (
    !title.trim() ||
    title.length > 140 ||
    !ids.length ||
    (single(mode) && ids.length !== 1) ||
    new Set(ids).size !== ids.length
  )
    throw Error("제목과 선택 범위를 확인하세요.");
  if (
    mode === "lesson" &&
    (!lesson.question.trim() ||
      ![lesson.expected, lesson.epsilon].every(Number.isFinite) ||
      lesson.epsilon < 0)
  )
    throw Error("질문, 정답과 허용 오차를 확인하세요.");
  const actor = session.auth.user.id;
  const objects = session.snapshot().objects,
    index = referenceIndex(objects);
  const refs = inputsFor(session, objects, ids);
  if (
    refs.length !== inspected.length ||
    refs.some(
      (o, i) =>
        o.id !== inspected[i].id ||
        fingerprint(o) !== fingerprint(inspected[i]),
    )
  )
    throw Error("검토한 입력이 바뀌었습니다.");
  const sources = await versions(refs);
  const panels: Panel[] = [];
  for (const id of ids) {
    signal.throwIfAborted();
    const item = index.get(id)!;
    if (!accepts(mode, item)) throw Error("대상과 형식을 다시 확인하세요.");
    if ((await outdated(objects, sourceVersions(item))).length)
      throw Error(item.title + " · 원본 변경 후 결과를 갱신하세요.");
    const meta = ade(item);
    const data = await project(session, index, item, signal);
    const body =
      meta?.tool === "document" && mode !== "game"
        ? meta.bodyId
          ? index.get(String(meta.bodyId))?.text
          : item.text
        : undefined;
    panels.push({
      key: item.id,
      title: item.title,
      source: sources.find((s) => s.objectId === item.id)!.hash,
      data,
      body,
    });
  }
  const app: Application = {
    format: "workanything.app.v1",
    mode,
    title: title.trim(),
    panels,
    ...(mode === "lesson" ? { lesson } : {}),
  };
  const html = await bundle(app);
  const result: Rendered = {
    config,
    app,
    html,
    digest: await sha256(html),
    versions: sources,
    actor,
  };
  await currentExport(session, origin, result);
  signal.throwIfAborted();
  return result;
}
export async function currentExport(
  session: DocumentSession,
  item: CanvasObject,
  result: Rendered,
) {
  const all = session.snapshot().objects;
  if ((await outdated(all, result.versions)).length)
    throw Error("입력이 바뀌었습니다. 미리보기를 갱신하세요.");
  assertExecution(session, item.id);
  const latest = session.snapshot().objects;
  const refs = inputsFor(session, latest, result.config.ids);
  const index = new Map(all.map((o) => [o.id, o]));
  if (
    session.auth.user.id !== result.actor ||
    canonical(refs.map((o) => o.id)) !==
      canonical(result.versions.map((o) => o.objectId)) ||
    refs.some(
      (o) =>
        !index.has(o.id) || fingerprint(o) !== fingerprint(index.get(o.id)!),
    )
  )
    throw Error("검토한 범위나 권한이 변경되었습니다.");
}
export function readProposal(text: string) {
  return changes.parse(JSON.parse(text));
}
export async function review(
  session: DocumentSession,
  item: CanvasObject,
  proposal: Proposal,
) {
  const current = writable(session, item.id);
  if (
    current.id !== proposal.key ||
    current.kind !== "table" ||
    !referenceIndex(session.snapshot().objects).has(current.id) ||
    (await version(current)).hash !== proposal.source
  )
    throw Error("대상 표나 버전이 다릅니다. 현재 표를 다시 내보내세요.");
  const table = current.data.table as TableData;
  const rows = orderedData(table.rows),
    cols = orderedData(table.columns);
  const used = new Set<string>();
  const next = structuredClone(table);
  const patches = proposal.changes.map(({ row, column, before, after }) => {
    const r = rows[row],
      c = cols[column];
    const path = "data.table.rows." + r?.id + ".cells." + c?.id;
    if (
      !r ||
      !c ||
      ![r.id, c.id].every(
        (v) =>
          /^[\w-]+$/.test(v) &&
          !["__proto__", "constructor", "prototype"].includes(v),
      ) ||
      before === after ||
      (r.cells[c.id] ?? "") !== before ||
      used.has(path)
    )
      throw Error("셀의 위치와 원래 내용을 확인하세요.");
    used.add(path);
    next.rows[r.id].cells[c.id] = after;
    return { path, before, after, label: row + 1 + "행 " + c.label };
  });
  checkSize({ ...current.data, table: next });
  if (fingerprint(writable(session, item.id)) !== fingerprint(current))
    throw Error("원본 표가 바뀌었습니다.");
  return patches;
}
export async function accept(
  session: DocumentSession,
  origin: CanvasObject,
  item: CanvasObject,
  proposal: Proposal,
  signal?: AbortSignal,
) {
  const patches = await review(session, item, proposal);
  signal?.throwIfAborted();
  assertExecution(session, origin.id);
  if (fingerprint(writable(session, item.id)) !== fingerprint(item))
    throw Error("표의 버전이 변경되었습니다.");
  const target = session.objects.get(item.id)!;
  commit(session, [], () => {
    for (const patch of patches) setSharedPath(target, patch.path, patch.after);
  });
}
