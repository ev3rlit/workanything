import type { CanvasObject } from "../../document";
import { ade, edges, relations, type Relation } from "../model";
import {
  referenceIndex,
  sourceVersions,
  projection,
  version,
  type SourceVersion,
} from "../versions";
import { sha256 } from "../model";
import { captions } from "../captions";

export const queries = {
  impact: "변경 영향",
  reason: "선택 이유",
  assumption: "수식의 가정",
  similar: "유사한 실험",
  gaps: "기획과 구현 차이",
  stale: "갱신 필요",
};
export type Query = keyof typeof queries;
export type Hit = {
  item: CanvasObject;
  path: string[];
  message: string;
  hash: string;
  changed: string[];
  score?: number;
};
export type Graph = ReturnType<typeof buildIndex>;
type Arc = { id: string; label: string };
export type Page = { canvas: string; title: string; objects: CanvasObject[] };
export function buildIndex(
  objects: CanvasObject[],
  current = "",
  pages: Page[] = [],
) {
  const incoming = new Map<string, Arc[]>(),
    outgoing = new Map<string, Arc[]>();
  const known = new Set<string>(),
    index = new Map<string, CanvasObject>();
  const origins = new Map<
    string,
    { canvas: string; id: string; label: string }
  >();
  const inputs = new Map<string, SourceVersion[]>();
  const sections = [{ canvas: current, title: "", objects }, ...pages];
  const scope = new Set(sections.map((p) => p.canvas));
  if (scope.size !== sections.length) throw Error("중복된 캔버스입니다.");
  const key = (page: string, id: string) =>
    page === current ? id : "\0" + JSON.stringify([page, id]);
  function add(from: string, to: string, label: Relation) {
    const id = JSON.stringify([from, to]);
    if (known.has(id) || from === to || !index.has(from) || !index.has(to))
      return;
    known.add(id);
    if (!incoming.has(to)) incoming.set(to, []);
    if (!outgoing.has(from)) outgoing.set(from, []);
    incoming.get(to)!.push({ id: from, label: relations[label] });
    outgoing.get(from)!.push({ id: to, label: relations[label] });
  }
  // Resolve protection on the source canvas first. The original data and
  // version projections remain byte-for-byte intact across scopes.
  for (const page of sections) {
    const available = referenceIndex(page.objects),
      titles = captions(page.objects);
    for (const [local, item] of available) {
      if (item.kind === "database" && !item.data.snapshot) continue;
      const id = key(page.canvas, local);
      if (index.has(id)) throw Error("오브젝트를 구별할 수 없습니다.");
      index.set(id, id === local ? item : { ...item, id });
      origins.set(id, {
        canvas: page.canvas,
        id: local,
        label:
          (page.title ? page.title + " / " : "") +
          (titles.get(local) ?? item.title),
      });
    }
    for (const link of edges([...available.values()]))
      add(
        key(page.canvas, link.from),
        key(page.canvas, link.to),
        link.relation,
      );
  }
  const nodes = [...index.values()].filter((o) => o.kind !== "connector");
  for (const node of nodes) {
    const meta = ade(node);
    const page = origins.get(node.id)!.canvas;
    const local = (id: string) => key(page, id);
    const related = (
      node.data.review as { relatedIds?: Record<string, boolean> }
    )?.relatedIds;
    if (related && typeof related === "object")
      for (const id of Object.keys(related))
        if (related[id]) add(local(id), node.id, "reference");
    const refs = sourceVersions(node).map((ref) => ({
      ...ref,
      objectId: local(ref.objectId),
    }));
    // Only explicit, digest-bound agent receipts connect different canvases.
    // Never match objects simply because their names or local IDs coincide.
    if (
      meta?.tool === "record" &&
      typeof meta.runId === "string" &&
      Array.isArray(meta.inputs)
    ) {
      for (const v of meta.inputs) {
        if (
          v &&
          typeof v.canvas === "string" &&
          v.canvas !== page &&
          scope.has(v.canvas) &&
          typeof v.id === "string" &&
          typeof v.digest === "string" &&
          /^[a-f0-9]{64}$/.test(v.digest)
        ) {
          refs.push({
            objectId: key(v.canvas, v.id),
            hash: v.digest,
            projection: "literal",
          });
        }
      }
    }
    inputs.set(node.id, refs);
    for (const source of refs) add(source.objectId, node.id, "derived");
    for (const id of [
      meta?.sourceId,
      meta?.entryId,
      meta?.modelId,
      meta?.gameId,
      meta?.targetId,
      meta?.bodyId,
      node.data.sourceId,
    ])
      if (typeof id === "string") add(local(id), node.id, "depends");
  }
  return { index, nodes, incoming, outgoing, origins, inputs };
}
function walk(graph: Graph, start: string, backward = false) {
  const seen = new Map<string, string[]>([[start, []]]);
  const queue = [start];
  for (const item of queue) {
    for (const edge of (backward ? graph.incoming : graph.outgoing).get(item) ??
      []) {
      if (seen.has(edge.id)) continue;
      const parent = seen.get(item)!;
      const label = graph.origins.get(item)?.label ?? "";
      seen.set(edge.id, [...parent.slice(-10), label, edge.label]);
      queue.push(edge.id);
    }
  }
  return seen;
}
function experimentKey(item: CanvasObject) {
  const data = ade(item);
  if (data?.kind === "verification-run") return String(data.method);
  if (data?.kind === "trials" || data?.tool === "simulation") return "trial";
  if (data?.kind === "workflow-run") return "workflow";
  if (data?.kind === "research-experiment") return String(data.method);
  return "";
}
function similarity(selected: CanvasObject, item: CanvasObject, graph: Graph) {
  const key = experimentKey(item);
  if (!key || item.id === selected.id) return;
  const data = ade(item);
  const existing = new Set(
    (graph.incoming.get(selected.id) ?? []).map((v) => v.id),
  );
  existing.add(selected.id);
  const same = (graph.incoming.get(item.id) ?? []).filter(
    (v) =>
      existing.has(v.id) && ade(graph.index.get(v.id))?.tool !== "verification",
  );
  const method = experimentKey(selected);
  const labels: string[] = [];
  let score = 0;
  if (method === key) {
    labels.push("같은 실험 유형");
    score += 2;
  }
  if (same.length) {
    labels.push(
      "공통 입력 " + same.map((v) => graph.index.get(v.id)!.title).join(", "),
    );
    score += same.length * 3;
  }
  if (!score) return;
  return {
    score,
    message: labels.join(" · ") + " — " + (item.text || data?.status || ""),
  };
}
type Request = { query: Query; subject: string; filter?: string };
export async function queryProject(
  graph: Graph,
  { query, subject, filter = "" }: Request,
  signal?: AbortSignal,
) {
  const { nodes, index } = graph;
  const selected = index.get(subject);
  if (!selected && subject) return [];
  const up = walk(graph, subject, true),
    down = walk(graph, subject);
  const hits: Hit[] = [];
  const digests = new Map<string, Promise<string>>();
  async function mismatches(refs: SourceVersion[]) {
    const changed: string[] = [];
    for (const ref of refs) {
      const key = JSON.stringify([ref.objectId, ref.projection]);
      const item = index.get(ref.objectId);
      try {
        if (!item) {
          changed.push(ref.objectId);
          continue;
        }
        if (!digests.has(key))
          digests.set(key, sha256(projection(item, ref.projection)));
        if ((await digests.get(key)) !== ref.hash) changed.push(ref.objectId);
      } catch {
        changed.push(ref.objectId);
      }
    }
    return changed;
  }
  const affected = new Map<string, Set<string>>();
  if (query === "stale") {
    // Propagate only through versioned reads. A reference arrow alone cannot prove staleness.
    const readers = new Map<string, string[]>();
    for (const node of nodes) {
      signal?.throwIfAborted();
      const refs = graph.inputs.get(node.id) ?? [];
      for (const ref of refs) {
        if (!readers.has(ref.objectId)) readers.set(ref.objectId, []);
        readers.get(ref.objectId)!.push(node.id);
      }
      const ids = await mismatches(refs);
      if (ids.length) affected.set(node.id, new Set(ids));
    }
    const queue = [...affected.keys()];
    for (const id of queue) {
      for (const reader of readers.get(id) ?? []) {
        if (affected.has(reader)) continue;
        affected.set(reader, new Set([id]));
        queue.push(reader);
      }
    }
  }
  const term = filter.trim().toLocaleLowerCase();
  for (const item of nodes) {
    signal?.throwIfAborted();
    const meta = ade(item),
      kind = String(meta?.kind);
    const linked = !selected || up.has(item.id) || down.has(item.id);
    const path = down.get(item.id) ?? up.get(item.id) ?? [];
    let message = "",
      score = 0;
    switch (query) {
      case "impact":
        if (!selected || item.id === subject || !down.has(item.id)) continue;
        message = path.join(" → ");
        break;
      case "reason":
        if (
          !linked ||
          !(
            item.kind === "decision" ||
            ["reason", "merge", "adoption", "decision"].includes(kind)
          ) ||
          !item.text.trim()
        )
          continue;
        message = item.text;
        break;
      case "assumption":
        if (!linked || kind !== "assumption" || !item.text.trim()) continue;
        message = item.text;
        break;
      case "similar": {
        if (!selected) continue;
        const match = similarity(selected, item, graph);
        if (!match) continue;
        ({ message, score } = match);
        break;
      }
      case "gaps":
        if (
          !linked ||
          !(
            (kind === "verification-run" && meta?.method === "coverage") ||
            kind === "requirement-check"
          )
        )
          continue;
        message = item.text;
        break;
      case "stale":
        if (!linked || !affected.has(item.id)) continue;
        message = [...affected.get(item.id)!]
          .map((id) => index.get(id)?.title ?? "원본 없음")
          .join(", ");
        break;
    }
    if (
      ![message, item.title, graph.origins.get(item.id)?.label ?? ""].some(
        (v) => v.toLocaleLowerCase().includes(term),
      )
    )
      continue;
    const changed = [
      ...(affected.get(item.id) ??
        (await mismatches(graph.inputs.get(item.id) ?? []))),
    ];
    hits.push({
      item,
      path,
      message: message.slice(0, 800),
      score,
      changed,
      hash: (await version(item)).hash,
    });
  }
  return hits.sort(
    (a, b) =>
      (b.score ?? 0) - (a.score ?? 0) ||
      (query === "impact" ? a.path.length - b.path.length : 0) ||
      Number(ade(b.item)?.at ?? 0) - Number(ade(a.item)?.at ?? 0),
  );
}
