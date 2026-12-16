import * as Y from "yjs";
import {
  applyPatch as applyDiff,
  structuredPatch,
  type StructuredPatchHunk,
} from "diff";
import type { CanvasObject, DocumentSession, ObjectData } from "../../document";
import { reconcileShared } from "../../document";
import { validateImport } from "../../importExport";
import { archive } from "../assets";
import { adeReferences, compositionReferences } from "../objectRefs";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  current,
  record,
  writable,
} from "../model";
import { replaceBody } from "../edits";
import { referenceIndex } from "../access";

const blocked = new Set(["__proto__", "constructor", "prototype"]);
const preserve = new Set([
  "locked",
  "hidden",
  "private",
  "noExport",
  "localFileId",
  "review",
  "runs",
  "permissions",
  "device",
  "deviceSession",
  "secret",
  "token",
  "password",
  "apiKey",
  "localPath",
  "endpoint",
  "connectionId",
  "profileId",
  "plugin",
  "namespace",
  "tool",
  "roleId",
]);
export type Delta = {
  key: string;
  path: string[];
  before: unknown;
  after: unknown;
  conflict: boolean;
  hunk?: StructuredPatchHunk;
};
export type Comparison = {
  base: CanvasObject;
  target: CanvasObject;
  live: CanvasObject;
  deltas: Delta[];
};
function dictionary(x: unknown): x is ObjectData {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
export function fieldAt(data: unknown, path: string[]) {
  for (const key of path) {
    if (!dictionary(data) || !Object.hasOwn(data, key) || blocked.has(key))
      return undefined;
    data = data[key];
  }
  return data;
}
function clean(
  value: unknown,
  incoming: Map<string, string>,
  key = "",
  depth = 0,
): unknown {
  if (depth > 60) throw Error("비교할 데이터가 너무 깊습니다.");
  if (Array.isArray(value))
    return value.map((v) => clean(v, incoming, key, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !preserve.has(k) && !blocked.has(k))
        .map(([k, v]) => [k, clean(v, incoming, k, depth + 1)]),
    );
  if (
    typeof value === "string" &&
    [
      "sourceId",
      "entryId",
      "targetId",
      "modelId",
      "objectId",
      "fromId",
      "toId",
      "gameId",
      "documentOwner",
      "checker",
      "generator",
    ].includes(key)
  )
    return incoming.get(value) ?? value;
  return value;
}
function comparable(o: CanvasObject, map = new Map<string, string>()) {
  const data = { ...o.data };
  if (o.kind === "ade") data.ade = adeReferences(data.ade, map, false);
  if (data.adeComposition)
    data.adeComposition = compositionReferences(data.adeComposition, map);
  return clean(
    { title: o.title, color: o.color, width: o.width, height: o.height, data },
    map,
  ) as ObjectData;
}
function equal(left: unknown, right: unknown) {
  return canonical(left) === canonical(right);
}
export function compareVersion(
  base: CanvasObject,
  target: CanvasObject,
  live: CanvasObject,
  reverse?: Map<string, string>,
): Comparison {
  if (
    base.id !== live.id ||
    live.kind !== target.kind ||
    base.kind !== target.kind ||
    base.contentVersion !== target.contentVersion ||
    live.contentVersion !== base.contentVersion
  )
    throw Error("종류 또는 스키마가 달라 복제 후 비교해야 합니다.");
  if (
    ade(base)?.tool !== ade(target)?.tool ||
    ade(base)?.tool !== ade(live)?.tool
  )
    throw Error("다른 도구의 변경을 적용할 수 없습니다.");
  const deltas: Delta[] = [];
  const before = comparable(base),
    after = comparable(target, reverse),
    original = comparable(live);
  function compare(a: unknown, b: unknown, path: string[]) {
    if (deltas.length > 2500)
      throw Error("변경 수가 많습니다. 오브젝트별로 나눠 비교하세요.");
    if (equal(a, b)) return;
    if (dictionary(a) && dictionary(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        compare(a[key], b[key], [...path, key]);
      return;
    }
    const now = fieldAt(original, path);
    if (equal(now, b)) return;
    deltas.push({
      key: JSON.stringify(path),
      path,
      before: a,
      after: b,
      conflict: !equal(a, now),
    });
  }
  compare(before, after, []);
  if (base.text !== target.text && live.text !== target.text) {
    const patch = structuredPatch(
      "base",
      "proposal",
      base.text,
      target.text,
      "",
      "",
      { context: 2, maxEditLength: 5000, timeout: 100 },
    );
    if (!patch || patch.hunks.length > 512) {
      deltas.push({
        key: "text",
        path: ["text"],
        before: base.text,
        after: target.text,
        conflict: live.text !== base.text,
      });
    } else
      for (const [i, hunk] of patch.hunks.entries()) {
        const conflict =
          base.text !== live.text &&
          applyDiff(
            live.text,
            { ...patch, hunks: [hunk] },
            { fuzzFactor: 0 },
          ) === false;
        deltas.push({
          key: "text." + i,
          path: ["text", String(hunk.oldStart)],
          before: hunk.lines.filter((v) => v.startsWith("-")).join("\n"),
          after: hunk.lines.filter((v) => v.startsWith("+")).join("\n"),
          hunk,
          conflict,
        });
      }
  }
  return { base, target, live, deltas };
}

export function projectMerge(c: Comparison, selected: string[], force = false) {
  const changes = c.deltas.filter((d) => selected.includes(d.key));
  if (!changes.length || new Set(selected).size !== changes.length)
    throw Error("적용할 변경을 선택하세요.");
  if (changes.some((d) => d.conflict) && !force)
    throw Error("같은 부분이 수정되었습니다. 충돌을 먼저 검토하세요.");
  const next = structuredClone(c.live);
  const hunks: StructuredPatchHunk[] = [];
  for (const change of changes) {
    if (change.hunk) {
      hunks.push(change.hunk);
      continue;
    }
    const parts = [...change.path],
      last = parts.pop();
    if (
      !last ||
      [...parts, last].some((k) => blocked.has(k) || preserve.has(k))
    )
      throw Error("보호한 속성입니다.");
    const parent = fieldAt(next, parts);
    if (!dictionary(parent))
      throw Error("상위 항목이 바뀌었습니다. 새 분기를 만드세요.");
    if (change.after === undefined) delete parent[last];
    else parent[last] = structuredClone(change.after);
  }
  if (hunks.length) {
    const text = applyDiff(
      c.live.text,
      {
        oldFileName: "base",
        newFileName: "candidate",
        oldHeader: "",
        newHeader: "",
        hunks,
      },
      { fuzzFactor: 0 },
    );
    if (text === false) {
      if (!force || hunks.length !== c.deltas.filter((d) => d.hunk).length)
        throw Error(
          "겹치는 본문 변경입니다. 원문 전체를 대조하거나 새 분기를 만드세요.",
        );
      next.text = c.target.text;
    } else next.text = text;
  }
  checkSize(next.data);
  checkSize(next.text);
  validateImport([next]);
  return next;
}
export type Selection = {
  comparison: Comparison;
  fields: string[];
  force: boolean;
};
export async function merge(
  session: DocumentSession,
  origin: CanvasObject,
  projectId: string | undefined,
  choices: Selection[],
  reason: string,
  isRestore: boolean,
) {
  if (!reason.trim() || !choices.length || reason.length > 2000)
    throw Error("변경 항목과 이유를 확인하세요.");
  assertExecution(session, origin.id);
  const plan = choices.map(({ comparison, fields, force }) => {
    const before = comparison.live;
    if (before.id === origin.id) throw Error("기록 자체는 덮어쓰지 않습니다.");
    const next = projectMerge(comparison, fields, force);
    return { before, next, fields, comparison };
  });
  const originals = plan.map((p) => p.before);
  if (new Set(originals.map((o) => o.id)).size !== originals.length)
    throw Error("대상 중복");
  const payload = await archive(session, origin.id, projectId, originals);
  const source = assertExecution(session, origin.id);
  if (canonical(ade(source)) !== canonical(ade(origin)))
    throw Error("작업 기록이 변경되었습니다.");
  const visible = referenceIndex(session.snapshot().objects);
  if (!visible.has(origin.id)) throw Error("작업 기록에 접근할 수 없습니다.");
  const actions = plan.map(({ before, next, comparison }) => {
    if (
      !visible.has(before.id) ||
      (!isRestore && !visible.has(comparison.target.id))
    )
      throw Error("현재 공유 가능한 대상만 반영할 수 있습니다.");
    const actual = writable(session, before.id);
    if (canonical(actual) !== canonical(before))
      throw Error("검토 후 원본이 변경되었습니다. 새로 비교하세요.");
    if (
      !isRestore &&
      canonical(current(session, comparison.target.id)) !==
        canonical(comparison.target)
    )
      throw Error("분기가 갱신되었습니다. 새로 비교하세요.");
    const map = session.objects.get(before.id)!;
    const data = map.get("data"),
      body = map.get("text");
    if (!(data instanceof Y.Map) || !(body instanceof Y.Text))
      throw Error("대상 저장 형식 오류");
    return () => {
      if (next.text !== actual.text) replaceBody(body, actual.text, next.text);
      for (const key of ["width", "height", "color", "title"] as const)
        if (next[key] !== actual[key]) map.set(key, next[key]);
      if (!equal(actual.data, next.data))
        reconcileShared(data, next.data, true);
    };
  });
  const trace = record(
    session,
    source,
    isRestore ? "시점 복원" : "분기 채택",
    reason.trim(),
    {
      kind: "merge",
      actor: session.auth.user.id,
      payload,
      scope: "selection",
      count: originals.length,
      fields: plan.map((p) => ({ objectId: p.before.id, keys: p.fields })),
      restore: isRestore,
    },
    originals.slice(0, 24),
  );
  commit(session, trace, () => actions.forEach((apply) => apply()));
  return trace[0].id;
}
