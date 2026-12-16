import { z } from "zod";
import type { CanvasObject, DocumentSession } from "../../document";
import { referenceIndex } from "../access";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  current,
  link,
  nextPosition,
  sha256,
} from "../model";
import { response, type Comparison, type Request, type Run } from "./context";
import { runs, type Answer } from "./run";

export type Variant = { name: string; model: string; instruction: string };
export const variants = [
  ["속도", "가장 빠르게 실행할 수 있는 방법과 예상 병목을 설명하세요."],
  ["품질", "정확성과 검증 가능성을 우선하고 위험과 대안을 제시하세요."],
  ["비용", "작업량과 비용을 줄일 수 있는 방법과 제약을 제시하세요."],
  ["접근성", "키보드, 시각과 운동 제약이 있는 이용자를 고려하세요."],
  ["유지보수", "장기 유지 비용과 다음 변경에 미칠 영향을 검토하세요."],
].map(([name, instruction]) => ({ name, instruction, model: "" }));
export type Batch = {
  namespace: "workanything.ade.parallel.v1";
  id: string;
  budget: number;
  requests: Request[];
};
const group = z.strictObject({
  id: z.string().min(1).max(100),
  index: z.number().int().min(0).max(4),
  count: z.number().int().min(2).max(5),
  name: z.string().min(1).max(50),
  terms: z.array(z.string().min(1).max(100)).max(12),
});
export function checkedComparison(run: Run): Comparison | undefined {
  const data = group.safeParse(run.comparison);
  return data.success ? data.data : undefined;
}
export function comparisonRequest(
  packet: Request,
  cases: Variant[],
  terms: string[],
) {
  if (
    cases.length < 2 ||
    cases.length > 5 ||
    new Set(cases.map((v) => v.name.trim())).size !== cases.length
  )
    throw Error("서로 다른 이름으로 2~5개 대안을 정하세요.");
  if (packet.inputs.some((i) => i.write || i.execute))
    throw Error("병렬 비교에는 읽기와 외부 전달만 허용하세요.");
  const id = crypto.randomUUID(),
    count = cases.length,
    cents = Math.floor(packet.budget * 100 + 1e-7);
  const keywords = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
  if (keywords.length > 12 || keywords.some((t) => t.length > 100))
    throw Error("공통 기준은 각 100자 이내로 최대 12개입니다.");
  const requests = cases.map((arm, index) => {
    const { name, model, instruction } = arm;
    if (
      !name.trim() ||
      name.length > 50 ||
      !instruction.trim() ||
      instruction.length > 1000 ||
      !model.trim() ||
      model.length > 200
    )
      throw Error("이름과 모델, 각 대안의 지침을 확인하세요.");
    const comparison = { id, index, count, name: name.trim(), terms: keywords };
    const instructions = [packet.instructions, instruction.trim()]
      .filter(Boolean)
      .join("\n");
    if (new TextEncoder().encode(instructions).length > 16000)
      throw Error("지침을 16KB 이내로 줄여 주세요.");
    const request = {
      ...packet,
      comparison,
      id: crypto.randomUUID(),
      instructions,
      model: model.trim(),
      budget:
        (Math.floor(cents / count) + (index < cents % count ? 1 : 0)) / 100,
    };
    if (new TextEncoder().encode(canonical(request)).length > 960000)
      throw Error("입력 범위를 줄여 주세요.");
    return request;
  });
  return {
    namespace: "workanything.ade.parallel.v1" as const,
    id,
    budget: packet.budget,
    requests,
  };
}
export function members(rows: Run[], selected: Run): Run[] {
  const id = checkedComparison(selected)?.id;
  if (!id) return [];
  const list = rows
    .filter(
      (r) =>
        r.agent === selected.agent &&
        r.actor === selected.actor &&
        r.canvas === selected.canvas &&
        checkedComparison(r)?.id === id,
    )
    .sort((a, b) => a.comparison!.index - b.comparison!.index);
  for (const [i, item] of list.entries()) {
    const c = item.comparison!;
    if (
      c.index !== i ||
      list.length !== c.count ||
      canonical(c.terms) !== canonical(selected.comparison!.terms) ||
      item.goal !== selected.goal ||
      canonical(item.inputs) !== canonical(selected.inputs) ||
      canonical(item.illustrations) !== canonical(selected.illustrations)
    )
      return [];
  }
  return list;
}
const counter = z.number().int().nonnegative().safe();
const measurement = z.strictObject({
  finishReason: z
    .enum(["complete", "length", "interrupted", "error"])
    .optional(),
  startedAt: counter,
  elapsedMs: counter,
  inputTokens: counter.nullable(),
  outputTokens: counter.nullable(),
});
export function reviewResults(
  text: string,
  group: Run[],
  actor: string,
): Answer[] {
  const data = JSON.parse(text),
    body = data.ok === true ? data.result : data;
  if (
    !group.length ||
    body?.namespace !== "workanything.ade.parallel.results.v1" ||
    body.id !== group[0].comparison?.id ||
    !Array.isArray(body.results) ||
    group.length !== body.results.length
  )
    throw Error("선택한 비교의 전체 결과 파일을 확인하세요.");
  return group.map((run, i) => {
    const part = body.results[i];
    const approved = response(canonical(part?.response ?? null), run, actor);
    if (approved.changes?.length)
      throw Error("분석 결과에 변경 명령을 포함할 수 없습니다.");
    return { response: approved, usage: measurement.parse(part?.usage) };
  });
}
export function observations(text: string, terms: string[]) {
  const plain = text.toLocaleLowerCase().normalize("NFC");
  return {
    hits: terms.filter((t) =>
      plain.includes(t.toLocaleLowerCase().normalize("NFC")),
    ),
    characters: [...text].length,
  };
}
export type Part = { id: string; index: number; text: string; output: string };
export function splitParts(run: Run, item: CanvasObject): Part[] {
  if (
    run.state !== "complete" ||
    run.output !== item.id ||
    ade(item)?.runId !== run.id
  )
    return [];
  // Keep each original line intact. Long responses use paragraphs, then contiguous blocks.
  let lines = item.text.split(/\r?\n/).filter((s) => s.trim());
  if (lines.length > 100)
    lines = item.text.split(/\r?\n\s*\r?\n/).filter((s) => s.trim());
  if (lines.length > 100) {
    const count = Math.ceil(lines.length / 100),
      pieces = [];
    for (let i = 0; i < lines.length; i += count)
      pieces.push(lines.slice(i, i + count).join("\n\n"));
    lines = pieces;
  }
  return lines.map((text, index) => ({
    id: run.id,
    output: item.id,
    index,
    text,
  }));
}
export async function combine(
  session: DocumentSession,
  agent: string,
  selection: Part[],
  title: string,
) {
  if (!selection.length || !title.trim())
    throw Error("조합할 부분과 문서 이름을 확인하세요.");
  const source = assertExecution(session, agent);
  const all = Object.values(runs(ade(source)));
  const first = all.find((r) => r.id === selection[0].id);
  if (!first || first.canvas !== session.canvasId || first.agent !== agent)
    throw Error("실험 범위가 다릅니다.");
  const group = members(all, first),
    index = referenceIndex(session.snapshot().objects);
  if (!group.length || !index.has(agent)) throw Error("원본을 확인하세요.");
  const used = new Map<string, CanvasObject>();
  const origins: { id: string; runId: string; part: number; name: string }[] =
    [];
  for (const part of selection) {
    const run = group.find((r) => r.id === part.id);
    const item = index.get(part.output);
    if (
      !item ||
      !run ||
      ade(item)?.sourceId !== agent ||
      splitParts(run, item)[part.index]?.text !== part.text ||
      origins.some((o) => o.runId === run.id && o.part === part.index)
    )
      throw Error("검토한 결과 또는 선택이 변경되었습니다.");
    used.set(item.id, item);
    origins.push({
      id: item.id,
      runId: run.id,
      part: part.index,
      name: run.comparison!.name,
    });
  }
  const sources = [...used.values()];
  const refs = await Promise.all(
    sources.map(async (item) => {
      const hash = await sha256(item.text);
      if (group.find((r) => r.output === item.id)?.outputHash !== hash)
        throw Error("응답이 수정되었습니다. 원래 응답을 확인하세요.");
      return { objectId: item.id, hash, projection: "literal" };
    }),
  );
  const objects = session.snapshot().objects,
    visible = referenceIndex(objects);
  if (
    canonical(assertExecution(session, agent)) !== canonical(source) ||
    !visible.has(agent) ||
    sources.some(
      (o) =>
        !visible.has(o.id) ||
        canonical(current(session, o.id)) !== canonical(o),
    )
  )
    throw Error("비교 도중 원본이 변경되었습니다.");
  const pos = nextPosition(source, objects, 478, 390);
  const out: CanvasObject = {
    ...pos,
    id: crypto.randomUUID(),
    kind: "markdown",
    title: title.trim().slice(0, 150),
    text: selection.map((p) => p.text).join("\n\n"),
    contentVersion: 1,
    width: 478,
    height: 390,
    color: "#ffffff",
    data: {
      adeSourceVersions: refs,
      adeComposition: {
        actor: session.auth.user.id,
        sourceId: agent,
        batch: first.comparison!.id,
        at: Date.now(),
        origins,
      },
    },
  };
  checkSize(out.text);
  commit(session, [
    out,
    link(source, out, "output"),
    ...sources.map((o) => link(o, out, "derived")),
  ]);
  return out;
}
