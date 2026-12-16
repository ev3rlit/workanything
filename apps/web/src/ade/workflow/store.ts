import type { CanvasObject, DocumentSession } from "../../document";
import {
  ade,
  assertExecution,
  block,
  canonical,
  commit,
  configure,
  edges,
  link,
  nextPosition,
  record,
  sha256,
  writable,
} from "../model";
import { referenceIndex } from "../access";
import { archive } from "../assets";
import {
  activeLink,
  operationNames,
  options,
  order,
  subgraph,
  validateProgram,
  type Op,
  type Options,
  type Program,
} from "./graph";
import {
  content,
  review,
  reviewerInput,
  runFlow,
  type Progress,
  type Reviewed,
} from "./run";
import { concepts } from "../game/concepts";

export const recipes = {
  sheet: "CSV → 공식 → 그래프",
  character: "시안 → 3D → 뷰어",
  developer: "기획서 → 개발 에이전트 → 테스트",
  analyst: "DB → 분석 에이전트 → 보고서",
  report: "통계 → 보고서 → 검증 → 내보내기",
  assistant: "데이터 → 통계 → 분석가 → 검증 → 내보내기",
  manual: "직접 연결",
};
export type Recipe = keyof typeof recipes;
export function wireRecipe(
  session: DocumentSession,
  object: CanvasObject,
  source: CanvasObject,
  type: Recipe,
  params: Options,
) {
  const root = assertExecution(session, object.id);
  const graph = session.snapshot().objects;
  const allowed = referenceIndex(graph);
  if (!allowed.has(source.id) || !allowed.has(root.id))
    throw Error("공유 가능한 입력을 선택하세요.");
  const incoming = edges(graph).filter(
    (e) => allowed.has(e.id) && e.to === object.id && activeLink(e),
  );
  if (incoming.length && type !== "manual")
    throw Error(
      "기존 실행 연결이 있습니다. 새 실행 흐름을 추가하거나 입력선을 분리하세요.",
    );
  const created: CanvasObject[] = [];
  const fresh = () => [...graph, ...created];
  function add(op: Op) {
    const pos = nextPosition(root, fresh(), 420, 305);
    const item = block(
      "workflow",
      pos.x,
      pos.y,
      pos.z,
      { op, config: params },
      operationNames[op],
    );
    item.width = 420;
    item.height = 300;
    created.push(item);
    return item;
  }
  if (type === "manual") {
    if (incoming.some((e) => e.from === source.id))
      throw Error("이미 연결된 입력입니다.");
    commit(session, [link(source, root, "input")]);
    return;
  }
  let op: Op = "collect";
  if (type === "assistant") {
    const stats = add("analyze"),
      agent = add("agent"),
      compare = add("collect"),
      report = add("report"),
      test = add("test");
    created.push(
      link(source, stats, "input"),
      link(stats, agent, "transform"),
      link(stats, compare, "input"),
      link(agent, compare, "output"),
      link(compare, report, "transform"),
      link(report, test, "validate"),
      link(test, root, "trigger"),
      link(report, root, "input"),
    );
    op = "export";
  } else if (type === "report") {
    const stage = add("analyze"),
      report = add("report"),
      test = add("test");
    created.push(
      link(source, stage, "input"),
      link(stage, report, "transform"),
      link(report, test, "validate"),
      link(test, root, "trigger"),
      link(report, root, "input"),
    );
    op = "export";
  } else {
    const middle = add(
      type === "sheet" ? "formula" : type === "character" ? "sculpt" : "agent",
    );
    op =
      type === "sheet"
        ? "plot"
        : type === "character"
          ? "view"
          : type === "developer"
            ? "build"
            : "report";
    created.push(
      link(source, middle, "input"),
      link(
        middle,
        root,
        type === "developer"
          ? "validate"
          : type === "sheet"
            ? "transform"
            : "output",
      ),
    );
  }
  const config = {
    ...params,
    ...(op === "export" ? { trigger: "passed", format: "md" } : {}),
  };
  commit(session, created, () => configure(session, object.id, { op, config }));
}
export function saveFunction(
  session: DocumentSession,
  item: CanvasObject,
  program: Program,
  start: string,
  end: string,
  name: string,
) {
  assertExecution(session, item.id);
  const fn = subgraph(program, start, end);
  const point = nextPosition(item, session.snapshot().objects, 640, 510);
  const o = block(
    "workflow",
    point.x,
    point.y,
    point.z,
    { definition: fn, argument: start, sourceId: item.id },
    name.trim() || "캔버스 함수",
  );
  commit(session, [o, link(item, o, "derived")]);
  return o.id;
}
export async function prepareAnalyst(
  session: DocumentSession,
  root: CanvasObject,
  getPlan: () => Program,
  step: string,
  bindings: Record<string, string>,
) {
  const source = assertExecution(session, root.id);
  const inspect = () =>
    reviewerInput(
      getPlan(),
      step,
      session.snapshot().objects,
      session.canvasId,
      bindings,
    );
  const prepared = await inspect();
  const live = await inspect();
  if (live.hash !== prepared.hash)
    throw Error("검토 전에 입력이 변경되었습니다.");
  assertExecution(session, root.id);
  const objects = session.snapshot().objects;
  const allowed = [...referenceIndex(objects).values()];
  const prior = allowed.find(
    (o) =>
      ade(o)?.sourceId === root.id &&
      ade(o)?.kind === "agent-input" &&
      ade(o)?.inputHash === prepared.hash &&
      o.text === prepared.text,
  );
  if (prior) {
    const previous = allowed.find(
      (o) =>
        ade(o)?.tool === "agent" &&
        ade(o)?.sourceId === prior.id &&
        edges(allowed).some(
          (w) => w.from === prior.id && w.to === o.id && w.relation === "input",
        ),
    );
    if (
      previous &&
      !previous.data.locked &&
      !previous.data.hidden &&
      !previous.data.private
    )
      return previous;
  }
  const sources = objects.filter((o) =>
    prepared.sources.some((s) => s.sourceId === o.id),
  );
  const records = record(
    session,
    source,
    "분석할 통계",
    prepared.text,
    {
      kind: "agent-input",
      inputHash: prepared.hash,
      sourceVersions: prepared.sources.map((i) => ({
        objectId: i.sourceId,
        hash: i.digest,
        projection: "literal",
      })),
    },
    sources,
  );
  const target = records[0],
    pos = nextPosition(target, [...objects, ...records], 450, 500);
  const agent = block(
    "agent",
    pos.x,
    pos.y,
    pos.z,
    {
      sourceId: target.id,
      role: "데이터 분석가",
      goal: "선택한 통계의 해석과 한계를 설명해 주세요.",
      criteria: "변수, 표본 수와 수치 근거를 포함합니다.",
    },
    "분석가 · " + source.title,
  );
  commit(session, [...records, agent, link(target, agent, "input")]);
  return agent;
}
const locks = new WeakMap<DocumentSession, Set<string>>();
export async function executePlan(
  session: DocumentSession,
  projectId: string | undefined,
  object: CanvasObject,
  reviewed: Reviewed,
  getPlan: () => Program,
  bindings: Record<string, string>,
  signal: AbortSignal,
  progress: (steps: Progress[]) => void,
  repeat: boolean,
) {
  const actor = session.auth.user.id;
  assertExecution(session, object.id);
  const locksForSession = locks.get(session) ?? new Set<string>();
  locks.set(session, locksForSession);
  const key = await sha256(
    canonical([session.canvasId, actor, object.id, reviewed.hash]),
  );
  if (locksForSession.has(key)) throw Error("같은 입력을 실행 중입니다.");
  locksForSession.add(key);
  try {
    const id = "ade-flow-" + (repeat ? crypto.randomUUID() : key);
    if (session.objects.has(id))
      throw Error("같은 입력의 기록이 있습니다. 다시 실행을 선택하세요.");
    const latest = await review(
      getPlan(),
      session.snapshot().objects,
      session.canvasId,
      bindings,
    );
    if (latest.hash !== reviewed.hash)
      throw Error("실행 계획 또는 검토한 입력이 바뀌었습니다.");
    assertExecution(session, object.id);
    const started = Date.now();
    const result = await runFlow(reviewed, signal, progress);
    const output = result.output;
    const finished = Date.now();
    const payload = await archive(session, object.id, projectId, {
      reviewed,
      result,
    });
    const source = assertExecution(session, object.id);
    const inputs = new Set([
      ...Object.values(reviewed.inputs).map((v) => v.sourceId),
      ...Object.values(reviewed.approvals).map((v) => v.id),
    ]);
    const refs = session.snapshot().objects.filter((o) => inputs.has(o.id));
    let stale = false;
    try {
      stale =
        reviewed.hash !==
        (
          await review(
            getPlan(),
            session.snapshot().objects,
            session.canvasId,
            bindings,
          )
        ).hash;
    } catch {
      stale = true;
    }
    assertExecution(session, object.id);
    const summary = output
      ? content(output).slice(0, 4000)
      : result.steps
          .map((s) => s.label + " · " + s.message.slice(0, 300))
          .join("\n");
    const items = record(
      session,
      source,
      "실행 · " + source.title,
      summary,
      {
        kind: "workflow-run",
        key,
        started,
        finished,
        actor,
        payload,
        status: result.status,
        inputHash: reviewed.hash,
        stale,
        steps: result.steps,
        sourceVersions: [
          ...Object.values(reviewed.inputs).map((i) => ({
            objectId: i.sourceId,
            hash: i.digest,
            projection: "literal",
          })),
          ...Object.values(reviewed.approvals).map((i) => ({
            objectId: i.id,
            hash: i.digest,
            projection: "literal",
          })),
        ],
      },
      refs,
    );
    const old = items[0].id;
    items[0].id = id;
    for (const edge of items.slice(1))
      if (edge.data.toId === old) edge.data.toId = id;
    if (!stale && result.status === "passed" && output) {
      const p = nextPosition(
        items[0],
        [...session.snapshot().objects, ...items],
        640,
        510,
      );
      if (output.kind === "view" || output.kind === "model") {
        const model = block(
          "model",
          p.x,
          p.y,
          p.z,
          {
            sourceId: id,
            sourceVersions: ade(items[0])!.sourceVersions,
            design: output.design,
          },
          "루미 · " + concepts[output.design.concept].name,
        );
        items.push(model, link(items[0], model, "output"));
      } else if (output.kind === "report") {
        const doc: CanvasObject = {
          id: crypto.randomUUID(),
          kind: "markdown",
          title: source.title + " · 보고서",
          x: p.x,
          y: p.y,
          z: p.z,
          color: "#ffffff",
          width: 479,
          height: 392,
          contentVersion: 1,
          data: {
            sourceId: id,
            adeSourceVersions: ade(items[0])!.sourceVersions,
          },
          text: output.text,
        };
        items.push(doc, link(items[0], doc, "output"));
      }
    }
    commit(session, items);
    return { id, result };
  } finally {
    locksForSession.delete(key);
  }
}
