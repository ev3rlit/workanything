import { captions } from "../captions";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, GitBranch, History as Back } from "lucide-react";
import type { CanvasObject } from "../../document";
import { revealObject } from "../../objectSearch";
import { ade, canonical, configure, edges, errorText } from "../model";
import type { SurfaceProps } from "../types";
import { Guard, Tabs } from "../widgets";
import { compareVersion, merge, type Comparison } from "./merge";
import {
  branch,
  checkpoint,
  eligible,
  historyContent,
  lineage,
} from "./snapshots";
import Visual from "./Visual";
import { Scope } from "./Scope";
import PastCanvas from "./PastCanvas";
import { referenceIndex } from "../access";
import "./history.css";
const tabs = { save: "기록", timeline: "시간축", review: "분기 · 비교" };
const snapshotKind = (o: CanvasObject) =>
  ["checkpoint", "merge"].includes(String(ade(o)?.kind));
function when(item: CanvasObject) {
  return new Date(Number(ade(item)?.at)).toLocaleString();
}
function mini(value: unknown) {
  return value === undefined
    ? "∅"
    : typeof value === "string"
      ? value
      : canonical(value);
}
const labels: Record<string, string> = {
  failed: "실패",
  stale: "갱신 필요",
  skipped: "미실행",
  cancelled: "취소",
  passed: "통과",
  waiting: "대기",
  complete: "완료",
  open: "진행 중",
  canvas: "전체",
  selection: "선택",
};
export default function History(props: SurfaceProps) {
  const {
    object,
    session,
    objects,
    projectId,
    readOnly,
    report,
    editing,
    active,
  } = props;
  const [tab, set] = useState<keyof typeof tabs>("save"),
    [title, name] = useState(""),
    [all, scope] = useState(false);
  const [ids, choose] = useState(() =>
    edges(objects)
      .filter((e) => e.to === object.id && e.relation === "input")
      .map((e) => e.from),
  );
  const [point, show] = useState(""),
    [past, load] = useState<CanvasObject[]>([]),
    [selected, pick] = useState("");
  const [branchId, open] = useState(""),
    [branchName, rename] = useState("");
  const [loadError, setError] = useState("");
  const visible = useMemo(() => referenceIndex(objects), [objects]);
  const versions = objects
    .filter((o) => visible.has(o.id) && ade(o)?.tool === "record")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const points = versions.filter(snapshotKind),
    branches = versions.filter((o) => ade(o)?.kind === "branch");
  const names = useMemo(() => captions(objects), [objects]);
  const available = eligible(objects).filter((o) => o.kind !== "connector");
  const narrative = versions.find((o) => o.id === point) ?? versions[0];
  const attempt = branches.find((o) => o.id === branchId) ?? branches[0];
  const savePoint =
    tab === "review"
      ? points.find((o) => o.id === ade(attempt)?.checkpointId)
      : narrative;
  const source = snapshotKindSafe(savePoint) ? savePoint : undefined;
  const key = source?.id;
  const target =
    past.find((o) => o.id === selected) ??
    past.find((o) => o.kind !== "connector");
  const pairs = ade(attempt)?.pairs;
  const mapping = useMemo(
    () =>
      new Map<string, string>(
        Array.isArray(pairs)
          ? pairs.filter(
              (p) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((k) => typeof k === "string"),
            )
          : [],
      ),
    [canonical(pairs)],
  );
  useEffect(() => {
    load([]);
    setError("");
    if (!source || tab === "save" || !editing || !active) return;
    const abort = new AbortController();
    historyContent(session, source, abort.signal)
      .then((items) => {
        if (abort.signal.aborted) return;
        load(items);
        pick(items.find((o) => o.kind !== "connector")?.id ?? "");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [tab, key, canonical(ade(source)?.payload), editing, active, session]);
  const restore = tab === "timeline";
  const actual = visible.get(target?.id ?? "");
  const candidate = restore
    ? target
    : visible.get(mapping.get(target?.id ?? "") ?? "");
  function compare(o: CanvasObject) {
    const live = visible.get(o.id);
    if (!live || o.kind === "connector") return;
    if (restore) return compareVersion(live, o, live);
    const other = visible.get(mapping.get(o.id) ?? "");
    if (!other) return;
    return compareVersion(
      o,
      other,
      live,
      new Map(Array.from(mapping, ([a, b]) => [b, a])),
    );
  }
  const compared = useMemo(() => {
    if (!target) return {};
    try {
      return { version: compare(target) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [target, actual, candidate, mapping, restore]);
  const origin = restore ? source : attempt;
  const archived = !restore && ade(attempt)?.status === "cancelled";
  const count =
    tab === "save" ? (all ? available.length : ids.length) : points.length;
  return (
    <>
      <Tabs labels={tabs} current={tab} select={set}>
        {count > 0 ? (
          <small className="ade-status" role="status">
            {count}개 {tab === "save" ? "선택" : "시점"}
          </small>
        ) : null}
      </Tabs>
      <div className="ade-body">
        {tab === "save" ? (
          <>
            <div className="ade-row ade-history-save">
              <input
                aria-label="시점 이름"
                value={title}
                onChange={(e) => name(e.target.value)}
                maxLength={150}
                placeholder="시점 이름"
              />
              <label className="ade-check">
                <input
                  type="checkbox"
                  checked={all}
                  onChange={(e) => scope(e.target.checked)}
                />
                캔버스 전체
              </label>
              <Guard
                report={report}
                disabled={readOnly || (!all && !ids.length)}
                primary
                run={async () => {
                  const id = await checkpoint(
                    session,
                    object,
                    projectId,
                    title,
                    all ? undefined : ids,
                  );
                  show(id);
                  name("");
                  set("timeline");
                }}
              >
                시점 저장
              </Guard>
            </div>
            {!all ? (
              <Scope
                options={available.map((o) => ({
                  id: o.id,
                  title: names.get(o.id) ?? o.title,
                }))}
                ids={ids}
                choose={choose}
              />
            ) : null}
            <small>비공개 자료와 기기 연결은 제외됩니다.</small>
          </>
        ) : restore ? (
          <div className="ade-timeline">
            {versions.map((o) => (
              <button
                key={o.id}
                aria-pressed={narrative?.id === o.id}
                onClick={() => show(o.id)}
              >
                <time>{when(o)}</time>
                <b>{o.title}</b>
                <small>
                  {labels[String(ade(o)?.status ?? ade(o)?.scope ?? "")]}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <div className="ade-row">
            <select
              value={attempt?.id ?? ""}
              aria-label="검토할 분기"
              onChange={(e) => open(e.target.value)}
            >
              {branches.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title} · {when(o)}
                </option>
              ))}
            </select>
            {attempt ? (
              <Guard
                disabled={readOnly}
                report={report}
                run={() =>
                  configure(session, attempt.id, {
                    status: archived ? "open" : "cancelled",
                  })
                }
              >
                {archived ? "분기 재개" : "분기 취소"}
              </Guard>
            ) : null}
          </div>
        )}
        {tab !== "save" && !versions.length ? (
          <small>저장한 시점 없음</small>
        ) : null}
        {tab === "review" && !attempt ? <small>분기 없음</small> : null}
        {restore && narrative && !source ? (
          <>
            <div className="ade-row">
              <button onClick={() => revealObject(narrative.id, true, true)}>
                <ArrowUpRight size={15} />
                {narrative.title}
              </button>
              {[
                ...new Map(
                  lineage(objects, narrative.id).map((o) => [o.id, o]),
                ).values(),
              ].map((o) => (
                <button
                  key={o.id}
                  onClick={() => revealObject(o.id, true, true)}
                >
                  {o.title}
                </button>
              ))}
            </div>
            <pre>{narrative.text.slice(0, 3000)}</pre>
            <details>
              <summary>생성 조건</summary>
              <pre>
                {JSON.stringify(ade(narrative), null, 2).slice(0, 10000)}
              </pre>
            </details>
          </>
        ) : null}
        {tab !== "save" && loadError ? <p role="alert">{loadError}</p> : null}
        {tab !== "save" && source && target && origin ? (
          <>
            <div className="ade-row">
              <small>
                {source.title} · {when(source)} ·{" "}
                {ade(source)?.actor === session.auth.user.id ? "나" : "협업자"}
              </small>
            </div>
            {restore ? (
              <div className="ade-row ade-fork">
                <input
                  aria-label="분기 이름"
                  placeholder="분기 이름"
                  maxLength={100}
                  value={branchName}
                  onChange={(e) => rename(e.target.value)}
                />
                <Guard
                  report={report}
                  disabled={readOnly}
                  run={async () => {
                    const id = await branch(
                      session,
                      source,
                      branchName,
                      object.id,
                    );
                    rename("");
                    open(id);
                    set("review");
                  }}
                >
                  <GitBranch size={14} />
                  여기서 분기
                </Guard>
              </div>
            ) : null}
            <PastCanvas
              key={source.id}
              objects={past}
              selected={target.id}
              pick={pick}
            />
            <div className="ade-row">
              <select
                aria-label="비교 대상"
                value={target.id}
                onChange={(e) => pick(e.target.value)}
              >
                {past
                  .filter((o) => o.kind !== "connector")
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {names.get(o.id) ?? o.title}
                    </option>
                  ))}
              </select>
              {actual ? (
                <button onClick={() => revealObject(actual.id, true, true)}>
                  <ArrowUpRight size={14} />
                  원본
                </button>
              ) : null}
              {candidate && !restore ? (
                <button onClick={() => revealObject(candidate.id, true, true)}>
                  <ArrowUpRight size={14} />
                  분기 열기
                </button>
              ) : null}
            </div>
            <details>
              <summary>저장한 원문</summary>
              <pre>
                {target.text ||
                  JSON.stringify(target.data, null, 2).slice(0, 30000)}
              </pre>
            </details>
            {compared.error ? <p role="alert">{compared.error}</p> : null}
            {compared.version ? (
              <Review
                key={canonical([origin.id, target.id, compared.version.deltas])}
                props={props}
                origin={origin}
                version={compared.version}
                restore={restore}
                archived={archived}
                all={() =>
                  past.flatMap((o) => {
                    const c = compare(o);
                    return c && c.deltas.length ? [c] : [];
                  })
                }
              />
            ) : (
              <small>
                원본 또는 분기 대상이 없습니다. 저장한 시점으로 새 분기를 만들
                수 있습니다.
              </small>
            )}
          </>
        ) : null}
      </div>
    </>
  );
}
function snapshotKindSafe(o?: CanvasObject): o is CanvasObject {
  return !!o && snapshotKind(o);
}
function Review({
  props,
  origin,
  version,
  restore,
  archived,
  all,
}: {
  props: SurfaceProps;
  origin: CanvasObject;
  version: Comparison;
  restore: boolean;
  archived: boolean;
  all: () => Comparison[];
}) {
  const { session, report, projectId, readOnly, editing, active } = props;
  const [fields, choose] = useState<string[]>([]),
    [reason, explain] = useState(""),
    [force, set] = useState(false);
  const conflict = version.deltas.some(
    (d) => d.conflict && fields.includes(d.key),
  );
  return (
    <>
      {editing && active ? (
        <Visual
          before={version.base}
          after={version.target}
          session={session}
          report={report}
        />
      ) : null}
      {!version.deltas.length ? (
        <small>변경 없음</small>
      ) : (
        <>
          <div className="ade-row ade-diff-tools">
            <b>{version.deltas.length}개 변경</b>
            <button
              onClick={() =>
                choose(
                  version.deltas.filter((d) => !d.conflict).map((d) => d.key),
                )
              }
            >
              충돌 제외 전체
            </button>
            {fields.length ? (
              <button onClick={() => choose([])}>선택 해제</button>
            ) : null}
          </div>
          {version.deltas.map((d) => (
            <div className="ade-diff" key={d.key}>
              <label className="ade-check">
                <input
                  type="checkbox"
                  checked={fields.includes(d.key)}
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...fields, d.key]
                        : fields.filter((v) => v !== d.key),
                    )
                  }
                />
                {d.path.join(" / ")} {d.conflict ? "· 충돌" : ""}
              </label>
              <pre className="ade-before">{mini(d.before)}</pre>
              <pre className="ade-after">{mini(d.after)}</pre>
            </div>
          ))}
        </>
      )}
      {conflict ? (
        <>
          <pre>
            {version.live.text || canonical(version.live.data).slice(0, 4000)}
          </pre>
          <label className="ade-check">
            <input
              type="checkbox"
              checked={force}
              onChange={(e) => set(e.target.checked)}
            />
            현재 값 대조 후 충돌 부분 교체
          </label>
        </>
      ) : null}
      <div className="ade-row">
        <input
          aria-label="변경 이유"
          maxLength={2000}
          value={reason}
          placeholder="변경 이유"
          onChange={(e) => explain(e.target.value)}
        />
        <Guard
          report={report}
          primary
          disabled={
            archived ||
            readOnly ||
            !reason.trim() ||
            !fields.length ||
            (conflict && !force)
          }
          run={() =>
            merge(
              session,
              origin,
              projectId,
              [{ comparison: version, fields, force }],
              reason,
              restore,
            )
          }
        >
          {restore ? (
            <>
              <Back size={14} />
              선택 복원
            </>
          ) : (
            "선택 채택"
          )}
        </Guard>
        {!restore ? (
          <Guard
            report={report}
            disabled={archived || readOnly || !reason.trim()}
            run={() => {
              const choices = all().map((comparison) => ({
                comparison,
                fields: comparison.deltas.map((d) => d.key),
                force: false,
              }));
              return merge(session, origin, projectId, choices, reason, false);
            }}
          >
            분기 전체 채택
          </Guard>
        ) : null}
      </div>
    </>
  );
}
