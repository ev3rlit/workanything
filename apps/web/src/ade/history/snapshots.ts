import type { CanvasObject, DocumentSession } from "../../document";
import { remapObjects, validateImport } from "../../importExport";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  current,
  edges,
  link,
  nextPosition,
  record,
  sha256,
} from "../model";
import { referenceIndex } from "../access";
import { archive, unpack, type Archive } from "../assets";

const hidden = new Set(["history", "devices", "marketplace"]);
export function eligible(objects: CanvasObject[]) {
  return [...referenceIndex(objects).values()].filter((o) => {
    const tool = ade(o)?.tool;
    return (
      !(tool && hidden.has(tool)) &&
      !["checkpoint", "branch", "merge"].includes(String(ade(o)?.kind))
    );
  });
}
export function capture(objects: CanvasObject[], ids?: string[]) {
  const keep = eligible(objects);
  const index = new Map(keep.map((o) => [o.id, o]));
  const inbound = new Map<string, string[]>();
  for (const edge of edges(keep)) {
    if (
      ["reference", "derived"].includes(edge.relation) ||
      !index.has(edge.from) ||
      !index.has(edge.to)
    )
      continue;
    const wires = inbound.get(edge.to) ?? [];
    wires.push(edge.from);
    inbound.set(edge.to, wires);
  }
  const chosen = new Set(
    ids ?? keep.filter((o) => o.kind !== "connector").map((o) => o.id),
  );
  if (ids?.some((id) => !index.has(id)))
    throw Error("선택에 없는 자료이거나 저장 범위가 변경되었습니다.");
  // Include the dependencies needed to run an isolated branch and never
  // reconnect a branch to a different private or live data source.
  for (const id of chosen) {
    const o = index.get(id);
    if (!o) throw Error("연결 원본을 읽을 수 없습니다.");
    const data = ade(o);
    if (!data) continue;
    if (
      ["workflow", "formula", "math", "metric", "agent"].includes(data.tool)
    ) {
      for (const source of inbound.get(id) ?? []) chosen.add(source);
    }
    if (data.tool === "workflow") {
      const definition = data.definition as
        { nodes?: { op: string; id: string }[] } | undefined;
      if (Array.isArray(definition?.nodes))
        for (const n of definition.nodes)
          if (n.op === "source") chosen.add(n.id);
    }
    for (const field of data.tool === "game"
      ? ["sourceId", "entryId", "modelId"]
      : data.tool === "simulation"
        ? ["targetId", "sourceId"]
        : data.tool === "gameEditor"
          ? ["gameId"]
          : data.tool === "document"
            ? ["sourceId", "bodyId"]
            : ["generator", "model", "art", "math"].includes(data.tool)
              ? ["sourceId"]
              : []) {
      if (typeof data[field] === "string" && data[field])
        chosen.add(String(data[field]));
    }
    if (data.tool === "model" && typeof data.modelId === "string")
      chosen.add(data.modelId);
    if (data.tool === "application") {
      const ids = (data.output as { ids?: string[] } | undefined)?.ids;
      if (Array.isArray(ids)) for (const key of ids) chosen.add(key);
    }
    if (data.tool === "verification") {
      const check = data.check as
        { subject?: string; baseline?: string } | undefined;
      if (check?.subject) chosen.add(check.subject);
      if (check?.baseline) chosen.add(check.baseline);
    }
  }
  if (!chosen.size) throw Error("기록할 대상이 없습니다.");
  const list = keep.filter((o) =>
    o.kind === "connector"
      ? chosen.has(String(o.data.fromId)) && chosen.has(String(o.data.toId))
      : chosen.has(o.id),
  );
  return validateImport(structuredClone(list));
}
export async function checkpoint(
  session: DocumentSession,
  origin: CanvasObject,
  projectId: string | undefined,
  title: string,
  ids?: string[],
) {
  const v = assertExecution(session, origin.id);
  const source = capture(session.snapshot().objects, ids);
  const payload = await archive(session, v.id, projectId, source);
  const again = assertExecution(session, v.id);
  if (canonical(capture(session.snapshot().objects, ids)) !== canonical(source))
    throw Error("기록 도중 원본이 바뀌었습니다.");
  const targets = source.filter((o) => o.kind !== "connector");
  const items = record(
    session,
    again,
    title.trim() || "저장 시점",
    targets.length + "개 · " + payload.digest.slice(0, 12),
    {
      kind: "checkpoint",
      actor: session.auth.user.id,
      payload,
      scope: ids ? "selection" : "canvas",
      count: targets.length,
    },
    ids ? targets.filter((t) => ids.includes(t.id)).slice(0, 24) : [],
  );
  commit(session, items);
  return items[0].id;
}
export async function historyContent(
  session: DocumentSession,
  item: CanvasObject,
  signal?: AbortSignal,
) {
  if (!["checkpoint", "merge"].includes(String(ade(item)?.kind)))
    throw Error("저장 시점을 선택하세요.");
  const source = await unpack(session, ade(item)?.payload as Archive, signal);
  return validateImport(source);
}
export function branchData(o: CanvasObject) {
  const c = structuredClone(o);
  const data = ade(c);
  if (data?.tool === "agent") delete data.runs;
  delete c.data.review;
  // Existing execution rights, credentials and device profiles are external to
  // the document. A copy cannot inherit the original object identity.
  return c;
}
export async function branch(
  session: DocumentSession,
  item: CanvasObject,
  name: string,
  originId: string,
) {
  const origin = assertExecution(session, originId),
    saved = await historyContent(session, item);
  assertExecution(session, origin.id);
  if (canonical(ade(current(session, item.id))) !== canonical(ade(item)))
    throw Error("기록이 변경되었습니다.");
  const positions = session.snapshot().objects;
  const x =
    Math.max(0, ...positions.map((o) => o.x + o.width)) +
    120 -
    Math.min(...saved.map((o) => o.x));
  const mapping = new Map<string, string>();
  const clones = remapObjects(saved.map(branchData), 0, mapping);
  for (const copy of clones) {
    copy.x += x;
    if (copy.parentId && ![...mapping.values()].includes(copy.parentId))
      delete copy.parentId;
    if (copy.kind === "ade") {
      const data = ade(copy);
      if (data?.tool === "agent") delete data.runs;
    }
  }
  validateImport(clones);
  const items = record(
    session,
    origin,
    name.trim() || "새 분기",
    String(clones.length) + "개 · " + item.title,
    {
      kind: "branch",
      actor: session.auth.user.id,
      status: "open",
      checkpointId: item.id,
      pairs: saved.map((o) => [o.id, mapping.get(o.id)!]),
    },
    [item],
  );
  const first = clones.find((o) => o.kind !== "connector")!;
  commit(session, [...clones, ...items, link(items[0], first, "derived")]);
  return items[0].id;
}
export function lineage(objects: CanvasObject[], id: string) {
  const map = referenceIndex(objects);
  return edges([...map.values()])
    .filter((e) => e.to === id || e.from === id)
    .flatMap((e) => {
      const o = map.get(e.to === id ? e.from : e.to);
      return o ? [o] : [];
    });
}
