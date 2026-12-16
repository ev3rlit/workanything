import type { CanvasObject, DocumentSession } from "../../document";
import { archive } from "../assets";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  configure,
  link,
  record,
  writable,
} from "../model";
import { sourceVersions as sources } from "../freshness";
import { fingerprint, referenceIndex, versions } from "../versions";
import { channels } from "../channels/session";
import { calculatorSettings } from "../channels/contracts";
import { names, rules, type Method, type CheckOptions } from "./checks";
import { attempt, commands, inputs, type Request } from "./run";

export const labels = {
  passed: "통과",
  failed: "실패",
  skipped: "미실행",
  pending: "검토 대기",
  cancelled: "중단",
};
export type Plan = {
  subject: string;
  baseline: string;
  method: Method;
  options: CheckOptions;
};
export function plan(item: CanvasObject): Plan {
  const data = ade(item);
  const raw = data?.check as Partial<Plan> | undefined;
  return {
    method:
      raw?.method && Object.hasOwn(names, raw.method) ? raw.method : "data",
    subject: String(raw?.subject ?? ""),
    baseline: String(raw?.baseline ?? ""),
    options: rules.safeParse(raw?.options ?? {}).data ?? rules.parse({}),
  };
}
export function methods(item: CanvasObject) {
  const category = ade(item)?.tool;
  const options: Method[] = [];
  if (item.kind === "code") options.push("static", "unit");
  if (category === "planning") options.push("trace");
  if (category === "game") options.push("play", "mesh");
  if (category === "model") options.push("mesh");
  if (category === "art" || item.kind === "image")
    options.push("image", "pixel", "style");
  if (category === "record") {
    if (ade(item)?.kind === "data-report") options.push("reproduce");
    if (ade(item)?.kind === "lean-check") options.push("lean");
    if (ade(item)?.tape) options.push("replay");
    if (ade(item)?.experiment) options.push("trial");
    options.push("performance");
  }
  if (["table", "database"].includes(item.kind)) options.push("data");
  if (
    category === "formula" ||
    category === "math" ||
    item.kind === "text" ||
    item.kind === "sticky"
  )
    options.push("numeric");
  if (item.text) options.push("coverage");
  if (["text", "code", "markdown"].includes(item.kind)) options.push("data");
  return [...new Set([...options, "human" as const])];
}
function fresh(
  session: DocumentSession,
  checker: CanvasObject,
  refs: CanvasObject[],
) {
  const live = assertExecution(session, checker.id);
  if (canonical(plan(live)) !== canonical(plan(checker)))
    throw Error("다른 편집자가 조건을 바꿨습니다. 새 조건을 확인하세요.");
  const byId = referenceIndex(session.snapshot().objects);
  for (const item of refs) {
    const latest = byId.get(item.id);
    if (!latest || fingerprint(latest) !== fingerprint(item))
      throw Error("입력이 바뀌어 결과를 반영하지 않았습니다. 다시 검사하세요.");
  }
  return live;
}
const jobs = new WeakMap<DocumentSession, Set<string>>();
export async function run(
  session: DocumentSession,
  checker: CanvasObject,
  selected: Plan,
  projectId: string | undefined,
  signal: AbortSignal,
  progress?: (n: number) => void,
) {
  const jobsHere = jobs.get(session) ?? new Set<string>();
  if (jobsHere.has(checker.id)) throw Error("이 검사가 실행 중입니다.");
  jobsHere.add(checker.id);
  jobs.set(session, jobsHere);
  try {
    const options = rules.parse(selected.options);
    const { method, subject, baseline } = selected;
    const index = referenceIndex(session.snapshot().objects);
    const item = index.get(subject),
      reference = index.get(baseline);
    if (!item || item.id === checker.id || !methods(item).includes(method))
      throw Error("검사할 원본과 방법을 확인하세요.");
    const request: Request = {
      method,
      item,
      options,
      objects: [...index.values()],
      reference,
    };
    const refs = await inputs(request);
    if (
      method === "numeric" &&
      ["formula", "math"].includes(ade(item)?.tool ?? "")
    ) {
      const graph = channels(session);
      const wires = graph
        .list()
        .filter(
          (w) => w.target === item.id && ["a", "b", "c"].includes(w.input),
        );
      const { a, b, c } = calculatorSettings.parse(ade(item));
      const vars: Record<string, number> =
        ade(item)?.tool === "math" ? { a, b, c } : { a: 1, b: 0 };
      for (const w of wires) {
        const value = graph.read(item.id).inputs[w.input]?.packet?.value;
        const source = index.get(w.source),
          wire = index.get(w.id);
        if (typeof value !== "number" || !source || !wire)
          throw Error("함수의 매개변수 연결을 확인하세요.");
        refs.push(source, wire);
        vars[w.input] = value;
      }
      request.vars = vars;
    }
    fresh(session, checker, refs);
    const actor = session.auth.user.id,
      started = Date.now();
    const sourceVersions = await versions(refs);
    const result = await attempt(session, request, signal, progress);
    fresh(session, checker, refs);
    const { tape, measurements, ...verdict } = result;
    const config = {
      ...selected,
      baseline: method === "pixel" || method === "style" ? baseline : "",
      options,
    };
    const payload = await archive(session, checker.id, projectId, {
      command: commands[method],
      environment: navigator.userAgent,
      sourceVersions,
      actor,
      started,
      inputs: refs.map((o) => ({
        id: o.id,
        snapshot: JSON.parse(fingerprint(o)),
      })),
      config,
      vars: request.vars,
      verdict,
    });
    const live = fresh(session, checker, refs);
    if (actor !== session.auth.user.id) throw Error("검사자가 바뀌었습니다.");
    const title =
      method === "human"
        ? names[method]
        : names[method] + " · " + labels[verdict.status];
    const output = record(
      session,
      live,
      title,
      verdict.message,
      {
        kind: "verification-run",
        inHistory: true,
        method,
        status: verdict.status,
        sourceVersions,
        started,
        duration: Date.now() - started,
        actor,
        command: commands[method],
        check: config,
        payload,
        ...(tape ? { tape } : {}),
        ...(measurements ? { measurements } : {}),
      },
      refs.filter((o) => o.kind !== "connector"),
    );
    const all = session.snapshot().objects;
    const links = all.filter(
      (o) =>
        o.kind === "connector" &&
        o.data.toId === live.id &&
        o.data.relation === "validate" &&
        o.data.checker === live.id,
    );
    const previous = links.filter((o) => o.data.fromId !== item.id);
    for (const edge of previous) writable(session, edge.id);
    if (!links.some((o) => o.data.fromId === item.id)) {
      const edge = link(item, live, "validate");
      edge.data.checker = live.id;
      output.push(edge);
    }
    commit(session, output, () => {
      configure(session, live.id, { check: config });
      for (const old of previous) session.objects.delete(old.id);
    });
    return output[0];
  } finally {
    jobsHere.delete(checker.id);
  }
}
export async function review(
  session: DocumentSession,
  pending: CanvasObject,
  approved: boolean,
  comment: string,
) {
  const data = ade(pending);
  if (
    data?.tool !== "record" ||
    data.status !== "pending" ||
    data.kind !== "verification-run" ||
    data.method !== "human"
  )
    throw Error("현재 검토 요청이 아닙니다.");
  if (!comment.trim() || comment.length > 2000)
    throw Error("판단 근거를 2,000자 이내로 남겨 주세요.");
  const current = assertExecution(session, pending.id);
  const refs = sources(current);
  const items = referenceIndex(session.snapshot().objects);
  const input = items.get(refs[0]?.objectId);
  if (
    !input ||
    refs.length !== 1 ||
    (await versions([input]))[0].hash !== refs[0].hash
  )
    throw Error("검토 요청 후 원본이 바뀌었습니다.");
  const freshInput = referenceIndex(session.snapshot().objects).get(input.id);
  if (
    !freshInput ||
    fingerprint(freshInput) !== fingerprint(input) ||
    fingerprint(pending) !== fingerprint(assertExecution(session, current.id))
  )
    throw Error("원본이 변경됐습니다.");
  const actor = session.auth.user.id;
  if (
    session
      .snapshot()
      .objects.some(
        (o) =>
          ade(o)?.sourceId === current.id &&
          ade(o)?.kind === "review" &&
          ade(o)?.actor === actor,
      )
  )
    throw Error("이미 검토를 남겼습니다.");
  const decision = approved ? "passed" : "failed";
  const result = record(
    session,
    current,
    "사람 검토 · " + labels[decision],
    comment.trim(),
    {
      status: decision,
      kind: "review",
      inHistory: true,
      actor,
      reviewer: session.auth.user.name,
      sourceVersions: refs,
    },
    [input],
  );
  commit(session, result);
  return result[0];
}
