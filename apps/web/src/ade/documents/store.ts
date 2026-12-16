import { z } from "zod";
import type { CanvasObject, DocumentSession } from "../../document";
import { setSharedPath } from "../../design";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  link,
  writable,
} from "../model";
import { fingerprint, referenceIndex, versions } from "../versions";
import { formulaSettings } from "../channels/contracts";
import { channels } from "../channels/session";
import { series } from "../math/expression";
import { buildGame, sourceFor } from "../game/binding";
import { settingsSchema } from "../game/garden";

import { responses } from "../responses";
export { responses } from "../responses";
export const embed = z.discriminatedUnion("type", [
  z.object({ type: z.literal("http"), response: z.string() }),
  z.object({
    type: z.literal("play"),
    engine: z.enum(["three", "babylon", "excalibur"]),
    settings: settingsSchema,
  }),
  z.object({
    type: z.literal("chart"),
    formula: z.string().max(500),
    a: z.number(),
    b: z.number(),
    x: z.array(z.number()).min(2).max(2048),
  }),
]);
export type Embed = z.infer<typeof embed>;
export function embeddable(o: CanvasObject) {
  return (
    o.kind === "request" || ["game", "formula"].includes(ade(o)?.tool ?? "")
  );
}
function sample(session: DocumentSession, source: CanvasObject) {
  const spec = formulaSettings.parse(ade(source));
  const state = channels(session).read(source.id).inputs;
  for (const input of Object.values(state))
    if (!["connected", "unlinked"].includes(input.status))
      throw Error("함수의 입력 연결을 확인하세요.");
  const x =
    state.x?.packet?.value ??
    Array.from(
      { length: spec.count },
      (_, i) => spec.from + ((spec.to - spec.from) * i) / (spec.count - 1),
    );
  const chart = embed.options[2].parse({
    type: "chart",
    formula: spec.formula,
    x,
    a: state.a?.packet?.value ?? 1,
    b: state.b?.packet?.value ?? 0,
  });
  series(chart.formula, chart.x, { a: chart.a, b: chart.b });
  return chart;
}
export async function updateDocument(
  session: DocumentSession,
  doc: CanvasObject,
  sourceId: string,
  bodyId: string,
  response: string,
  signal: AbortSignal,
) {
  const live = assertExecution(session, doc.id),
    actor = session.auth.user.id;
  if (fingerprint(live) !== fingerprint(doc))
    throw Error("문서 내용이 바뀌었습니다.");
  const all = session.snapshot().objects,
    index = referenceIndex(all);
  const source = index.get(sourceId),
    body = index.get(bodyId);
  if (!source || !embeddable(source)) throw Error("표시할 원본을 확인하세요.");
  if (bodyId && (!body || !["markdown", "sticky", "text"].includes(body.kind)))
    throw Error("본문이 없거나 공개되지 않았습니다.");
  const ids = new Set([sourceId]);
  if (bodyId) ids.add(bodyId);
  const graph = channels(session);
  for (const id of ids) {
    const item = index.get(id);
    if (!item) throw Error("읽을 수 없는 입력이 있습니다.");
    const data = ade(item);
    if (data?.tool === "game" || data?.tool === "generator") {
      for (const key of ["sourceId", "entryId", "modelId"])
        if (typeof data[key] === "string" && data[key])
          ids.add(String(data[key]));
    }
    for (const w of graph.list())
      if (w.target === id) {
        ids.add(w.id);
        ids.add(w.source);
      }
  }
  const inputs = [...ids].map((id) => index.get(id)!);
  const refs = await versions(inputs);
  signal.throwIfAborted();
  let result: Embed;
  if (source.kind === "request") {
    const value = responses(source).find((v) => v.id === response);
    if (!value) throw Error("검토해 저장한 응답을 선택하세요.");
    result = { type: "http", response: value.id };
  } else if (ade(source)?.tool === "game") {
    assertExecution(session, source.id);
    const build = await buildGame(
      sourceFor([...index.values()], source),
      signal,
    );
    result = embed.parse({
      type: "play",
      engine: ade(source)?.engine ?? "three",
      settings: build.settings,
    });
  } else result = sample(session, source);
  signal.throwIfAborted();
  const latest = session.snapshot().objects,
    check = referenceIndex(latest);
  if (
    session.auth.user.id !== actor ||
    fingerprint(assertExecution(session, live.id)) !== fingerprint(live) ||
    inputs.some(
      (o) =>
        !check.get(o.id) || fingerprint(check.get(o.id)!) !== fingerprint(o),
    ) ||
    (result.type === "chart" &&
      canonical(result) !== canonical(sample(session, source)))
  )
    throw Error("원본이 바뀌었습니다. 다시 갱신하세요.");
  const old = latest.filter(
    (o) =>
      o.kind === "connector" &&
      o.data.documentOwner === doc.id &&
      o.data.toId === doc.id,
  );
  for (const item of old) writable(session, item.id);
  const links = [source, ...(body ? [body] : [])].map((o) => {
    const wire = link(o, live, o.id === source.id ? "derived" : "reference");
    wire.data.documentOwner = live.id;
    return wire;
  });
  const fields = {
    sourceId,
    bodyId,
    embed: result,
    sourceVersions: refs,
    updated: Date.now(),
    actor,
  };
  checkSize({ ...live.data, ade: { ...ade(live), ...fields } });
  const map = session.objects.get(live.id)!;
  commit(session, links, () => {
    for (const item of old) session.objects.delete(item.id);
    for (const [name, value] of Object.entries(fields))
      setSharedPath(map, "data.ade." + name, value);
  });
  return result;
}
