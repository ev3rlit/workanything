import { reviewSummary } from "../verification/reviews";
import type { CanvasObject } from "../../document";
import { ade, edges, canonical } from "../model";
import { compareVersions, referenceIndex, sourceVersions } from "../versions";
import { taskFingerprint, type Requirement } from "./schedule";

export const referenceKinds = {
  screens: "화면",
  code: "코드",
  tests: "테스트",
  history: "작업 이력",
};
export type ReferenceKind = keyof typeof referenceKinds;
export function group(o: CanvasObject): ReferenceKind | undefined {
  const a = ade(o);
  if (
    ["ui-design", "ui-screen", "html", "frame", "image"].includes(o.kind) ||
    ["game", "application"].includes(a?.tool ?? "")
  )
    return "screens";
  if (["code", "script", "ide"].includes(o.kind)) return "code";
  if (
    a?.tool === "verification" ||
    a?.kind === "verification-run" ||
    a?.kind === "prototype-study"
  )
    return "tests";
  if (
    a?.tool === "record" ||
    a?.tool === "history" ||
    ["git", "git-history", "timeline"].includes(o.kind)
  )
    return "history";
}
export function historyFor(
  objects: CanvasObject[],
  subject: string,
  item: Requirement,
) {
  return objects
    .filter((o) => {
      const d = ade(o);
      return (
        d?.tool === "record" &&
        d.sourceId === subject &&
        d.requirement === item.id
      );
    })
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
}
export function traceOf(
  objects: CanvasObject[],
  subject: string,
  item: Requirement,
) {
  const index = referenceIndex(objects);
  const candidates = [...index.values()];
  const linked = {
    screens: new Set(item.screens),
    code: new Set(item.code),
    tests: new Set(item.tests),
    history: new Set(item.history),
  };
  for (const o of historyFor(candidates, subject, item))
    linked[ade(o)?.kind === "prototype-study" ? "tests" : "history"].add(o.id);
  const sources = new Set([...linked.code, ...linked.screens]);
  for (const e of edges(candidates)) {
    if (!sources.has(e.from) && !sources.has(e.to)) continue;
    const id = sources.has(e.from) ? e.to : e.from;
    const target = index.get(id),
      kind = target && group(target);
    if (ade(target)?.method === "trace") continue;
    if (kind === "tests" || kind === "history") linked[kind].add(id);
  }
  for (const o of candidates) {
    const d = ade(o);
    if (
      d?.tool === "record" &&
      d.method !== "trace" &&
      (sources.has(String(d.sourceId)) ||
        sourceVersions(o).some((s) => sources.has(s.objectId)) ||
        (d.kind === "verification-run" &&
          item.tests.includes(String(d.sourceId)) &&
          sources.has((d.check as { subject?: string })?.subject ?? "")))
    ) {
      if (d.kind === "verification-run") linked.tests.add(o.id);
      else if (d.kind !== "prototype-study") linked.history.add(o.id);
    }
  }
  const ids = [...new Set(Object.values(linked).flatMap((set) => [...set]))];
  const items = ids.flatMap((id) => {
    const o = index.get(id);
    return o ? [o] : [];
  });
  return { linked, items, index, ids: items.map((o) => o.id) };
}
export type Finding = {
  kind: "absent" | "difference" | "outdated" | "untested";
  text: string;
  id?: string;
};
export async function findings(
  objects: CanvasObject[],
  subject: string,
  item: Requirement,
) {
  const { linked, index, items } = traceOf(objects, subject, item);
  const problems: Finding[] = [];
  for (const name of Object.keys(referenceKinds) as ReferenceKind[]) {
    if (!linked[name].size)
      problems.push({
        kind: "absent",
        text: referenceKinds[name] + " 연결 없음",
      });
    for (const id of linked[name]) {
      const o = index.get(id);
      if (!o || group(o) !== name)
        problems.push({
          kind: "absent",
          text: referenceKinds[name] + " 원본 확인 불가",
          id,
        });
    }
  }
  if (!item.criteria.trim())
    problems.push({ kind: "absent", text: "인수 조건 없음" });
  const code = items
    .filter((o) => linked.code.has(o.id))
    .map((o) => o.text)
    .join("\n");
  const rules = item.checks
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  for (const raw of rules) {
    const negative = raw.startsWith("!");
    const term = negative ? raw.slice(1).trim() : raw;
    if (!term || code.includes(term) === negative)
      problems.push({
        kind: "difference",
        text: (negative ? "제외할 코드 존재 · " : "필수 코드 없음 · ") + term,
      });
  }
  const latest = new Set<string>();
  const results = items
    .filter((o) => linked.tests.has(o.id) && ade(o)?.tool === "record")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  if (linked.tests.size && !results.length)
    problems.push({ kind: "untested", text: "실행한 테스트 없음" });
  for (const result of results) {
    const a = ade(result)!;
    const tested = (a.check as { subject?: string })?.subject;
    const key = canonical([
      a.sourceId,
      a.method ?? a.kind,
      tested,
      a.requirement,
    ]);
    if (latest.has(key)) continue;
    latest.add(key);
    const refs = sourceVersions(result).filter((v) => v.objectId !== subject);
    const related = (id: string) =>
      linked.code.has(id) || linked.screens.has(id);
    if (
      a.method === "trace" ||
      !refs.some((v) => related(v.objectId)) ||
      (tested && !related(tested)) ||
      (a.kind === "prototype-study" &&
        (a.requirement !== item.id || a.sourceId !== subject))
    ) {
      problems.push({
        kind: "difference",
        text: "테스트 대상 불일치 · " + result.title,
        id: result.id,
      });
      continue;
    }
    const changed = await compareVersions(index, refs);
    if (
      changed.length ||
      (a.kind === "prototype-study" && a.condition !== taskFingerprint(item))
    )
      problems.push({
        kind: "outdated",
        text: "테스트 뒤 원본 변경 · " + result.title,
        id: result.id,
      });
    const opinion = reviewSummary(result, index.values());
    const status = opinion?.status ?? a.status;
    if (status !== "passed")
      problems.push({
        kind: status === "failed" ? "difference" : "untested",
        text: opinion
          ? "사람 검토 · " + opinion.label
          : result.title + " · " + (status === "failed" ? "실패" : "미확인"),
        id: result.id,
      });
  }
  return problems;
}
