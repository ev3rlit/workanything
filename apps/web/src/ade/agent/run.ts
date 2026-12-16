import type { CanvasObject, DocumentSession } from "../../document";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  configure,
  current,
  nextPosition,
  record,
  sha256,
  writable,
} from "../model";
import {
  literal,
  response,
  type Run,
  type ResponsePacket,
  type RunState,
} from "./context";
import { prepareLiteral } from "../edits";
import { referenceIndex } from "../access";

export function runs(data: ReturnType<typeof ade>) {
  return (data?.runs ?? {}) as Record<string, Run>;
}
export function transition(
  session: DocumentSession,
  agent: string,
  id: string,
  state: RunState,
) {
  const obj = writable(session, agent);
  const run = runs(ade(obj))[id];
  if (
    !run ||
    run.actor !== session.auth.user.id ||
    run.agent !== agent ||
    run.canvas !== session.canvasId ||
    !(
      (state === "stopped" && ["waiting", "paused"].includes(run.state)) ||
      (Date.now() < run.expires &&
        ((run.state === "waiting" && state === "paused") ||
          (run.state === "paused" && state === "waiting")))
    )
  )
    throw Error("작업 상태가 변경되었거나 권한이 없습니다.");
  configure(session, agent, { runs: { [id]: { state } } });
}
export type Measurement = {
  finishReason?: "complete" | "length" | "interrupted" | "error";
  startedAt: number;
  elapsedMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
};
export type Answer = { response: ResponsePacket; usage?: Measurement };
export async function attachMany(
  session: DocumentSession,
  agent: string,
  answers: Answer[],
) {
  if (answers.length < 1 || answers.length > 5)
    throw Error("응답 1~5개를 선택하세요.");
  const source = assertExecution(session, agent);
  const created: CanvasObject[] = [],
    patch: Record<string, Partial<Run>> = {};
  const hashes = await Promise.all(
    answers.map(async ({ response: r }) => {
      const changes = r.changes?.map(({ id, text }) => ({ id, text })) ?? [];
      return {
        outputHash: await sha256(r.text),
        ...(changes.length
          ? { changesHash: await sha256(canonical(changes)) }
          : {}),
      };
    }),
  );
  if (canonical(assertExecution(session, agent)) !== canonical(source))
    throw Error("작업 상태가 변경되었습니다.");
  const actor = session.auth.user.id;
  const state = runs(ade(source));
  for (const [index, part] of answers.entries()) {
    const id = part.response.id;
    const run = Object.hasOwn(state, id) ? state[id] : undefined;
    if (
      !run ||
      run.canvas !== session.canvasId ||
      run.agent !== agent ||
      Object.hasOwn(patch, id)
    )
      throw Error("요청을 찾지 못했거나 중복된 응답입니다.");
    const answer = response(canonical(part.response), run, actor);
    const refs = run.inputs
      .filter(
        (input) =>
          input.canvas === session.canvasId && session.objects.has(input.id),
      )
      .map((input) => current(session, input.id));
    const label = run.comparison?.name ?? "결과";
    const items = record(
      session,
      source,
      source.title + " · " + label,
      answer.text,
      {
        ...(run.comparison
          ? { kind: "comparison", inHistory: true, comparison: run.comparison }
          : {}),
        ...(part.usage ? { usage: part.usage } : {}),
        runId: id,
        cost: answer.cost,
        status: answer.status,
        changes: answer.changes,
        inputs: run.inputs,
        sourceVersions: [
          ...run.inputs
            .filter((i) => i.canvas === session.canvasId)
            .map((i) => ({
              objectId: i.id,
              hash: i.digest,
              projection: "literal",
            })),
          ...(run.illustrations ?? [])
            .filter((i) => i.canvas === session.canvasId)
            .map((i) => ({ objectId: i.id, hash: i.sourceHash })),
        ],
      },
      refs,
    );
    if (created.length)
      Object.assign(
        items[0],
        nextPosition(source, [...session.snapshot().objects, ...created]),
      );
    const previous = items[0].id,
      output = "ade-result-" + id;
    items[0].id = output;
    for (const edge of items.slice(1))
      if (edge.data.toId === previous) edge.data.toId = output;
    created.push(...items);
    patch[id] = { state: answer.status, output, ...hashes[index] };
  }
  const data = ade(source)!;
  checkSize({
    ...source.data,
    ade: {
      ...data,
      runs: {
        ...state,
        ...Object.fromEntries(
          Object.entries(patch).map(([k, v]) => [k, { ...state[k], ...v }]),
        ),
      },
    },
  });
  commit(session, created, () => configure(session, agent, { runs: patch }));
  return Object.values(patch).map((p) => p.output!);
}
export async function attach(
  session: DocumentSession,
  agent: string,
  id: string,
  raw: string,
) {
  const run = runs(ade(assertExecution(session, agent)))[id];
  if (!run || run.canvas !== session.canvasId || run.agent !== agent)
    throw Error("요청을 찾지 못했습니다.");
  const approved = response(raw, run, session.auth.user.id);
  return (await attachMany(session, agent, [{ response: approved }]))[0];
}

export async function checkChange(
  session: DocumentSession,
  recordId: string,
  inputId: string,
) {
  const item = assertExecution(session, recordId),
    data = ade(item);
  const agent = assertExecution(session, String(data?.sourceId));
  const run = runs(ade(agent))[String(data?.runId)];
  const changes = Array.isArray(data?.changes)
    ? (data.changes as { id: string; text: string }[])
    : [];
  const change = changes.find((c) => c?.id === inputId);
  const granted = run?.inputs?.find(
    (i) => i.canvas === session.canvasId && i.id === inputId && i.write,
  );
  const target = writable(session, inputId);
  if (
    run?.actor !== session.auth.user.id ||
    run.canvas !== session.canvasId ||
    run.agent !== agent.id ||
    run.state !== "complete" ||
    run.output !== recordId ||
    !change ||
    !granted ||
    granted.kind !== target.kind
  )
    throw Error("채택 권한 또는 원본을 확인하세요.");
  const index = referenceIndex(session.snapshot().objects);
  if ([item, agent, target].some((o) => !index.has(o.id)))
    throw Error("공개 범위를 확인하세요.");
  const before = literal(target);
  const [inputHash, outputHash, changesHash] = await Promise.all([
    sha256(before),
    sha256(item.text),
    sha256(canonical(changes)),
  ]);
  if (run.outputHash !== outputHash || run.changesHash !== changesHash)
    throw Error("수신한 변경안이 달라졌습니다. 새 응답을 연결하세요.");
  if (
    canonical(current(session, recordId)) !== canonical(item) ||
    canonical(current(session, agent.id)) !== canonical(agent) ||
    canonical(current(session, inputId)) !== canonical(target)
  )
    throw Error("검토 중 원본이나 작업 상태가 변경되었습니다.");
  if (before === change.text) return { status: "applied" as const };
  if (inputHash !== granted.digest)
    throw Error("원본이 변경되었습니다. 새 버전으로 요청하세요.");
  // Validate table structure and JSON while reviewing, before offering adoption.
  const apply = prepareLiteral(session, target.id, before, change.text);
  return {
    status: "ready" as const,
    item,
    change,
    before,
    target,
    apply,
    agent,
    changesHash,
  };
}
export async function adoptChange(
  session: DocumentSession,
  recordId: string,
  inputId: string,
) {
  const review = await checkChange(session, recordId, inputId);
  if (review.status === "applied") throw Error("이미 같은 내용입니다.");
  const { item, change, before, target, apply, agent, changesHash } = review;
  for (const o of [item, target, agent]) {
    if (canonical(assertExecution(session, o.id)) !== canonical(o))
      throw Error("검토 중 원본이나 작업 상태가 변경되었습니다.");
  }
  const items = record(
    session,
    item,
    "변경 채택 · " + target.title,
    change.text,
    {
      kind: "accepted-edit",
      before,
      originalId: target.id,
      actor: session.auth.user.id,
      changesHash,
    },
    [target],
  );
  commit(session, items, apply);
}
