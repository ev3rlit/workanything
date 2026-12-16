import { lazy, useEffect, useMemo, useState } from "react";
import { readImageSet } from "@workanything/ade-sdk/images";
import {
  ArrowUpRight,
  Check,
  ChartNoAxesCombined,
  Download,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import { referenceIndex } from "../access";
import { Freshness } from "../freshness";
import { ade, canonical, download, edges, errorText } from "../model";
import { reviewLines } from "../patch";
import type { SurfaceProps } from "../types";
import { Sparkline } from "../widgets";
import { fields } from "./fields";
import { publishMetric } from "./publish";
import { adoptChange, checkChange, runs } from "./run";
import "./result.css";

const ImageSet = lazy(() => import("./ImageSet"));
type Proposal = { id: string; text: string };
type Review = {
  key: string;
  status: "applied" | "ready" | "blocked";
  message?: string;
  before?: string;
};
function Patch({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => reviewLines(before, after), [before, after]);
  return (
    <>
      {rows?.length ? (
        <div className="ade-edit-lines" aria-label="바뀐 줄">
          {rows.map(({ mark, start, code }, i) => (
            <div key={i} data-side={mark}>
              <span>{start}</span>
              <span>{mark === "-" ? "−" : "+"}</span>
              <code>{code || " "}</code>
            </div>
          ))}
        </div>
      ) : null}
      <details open={!rows?.length}>
        <summary>전체 비교</summary>
        <pre className="ade-before">{before}</pre>
        <pre className="ade-after">{after}</pre>
      </details>
    </>
  );
}

function Edit({
  props,
  proposal,
}: {
  props: SurfaceProps;
  proposal: Proposal;
}) {
  const { session, object, objects, data, readOnly, report, active } = props;
  const index = referenceIndex(objects);
  const target = index.get(proposal.id),
    agent = index.get(String(data.sourceId));
  const [working, setWorking] = useState(false);
  const [view, setView] = useState<Review>();
  const key = canonical([
    object.text,
    data.changes,
    data.sourceId,
    data.runId,
    object.data.locked,
    index.has(object.id),
    target?.kind,
    target?.text,
    target?.data.table,
    target?.data.locked,
    agent?.data.locked,
    runs(ade(agent))[String(data.runId)],
    session.snapshot().connection,
    readOnly,
    active,
  ]);
  useEffect(() => {
    if (!active || !target || !agent) return;
    let disposed = false;
    checkChange(session, object.id, proposal.id).then(
      (result) => {
        if (!disposed)
          setView({
            key,
            status: result.status,
            before: result.status === "ready" ? result.before : undefined,
          });
      },
      (e) => {
        if (!disposed)
          setView({ key, status: "blocked", message: errorText(e) });
      },
    );
    return () => {
      disposed = true;
    };
  }, [key, session, object.id, proposal.id]);
  const apply = async () => {
    setWorking(true);
    try {
      await adoptChange(session, object.id, proposal.id);
    } catch (e) {
      report(errorText(e));
    } finally {
      setWorking(false);
    }
  };
  const state = view?.key === key ? view : undefined;
  return (
    <section className="ade-edit-review">
      <div>
        <strong>{target?.title ?? "원본 없음"}</strong>
        {state?.status === "applied" ? (
          <span role="status">
            <Check size={14} />
            반영됨
          </span>
        ) : null}
      </div>
      {state?.status === "ready" && state.before !== undefined ? (
        <>
          <Patch before={state.before} after={proposal.text} />
          {!readOnly ? (
            <button className="ade-primary" disabled={working} onClick={apply}>
              <Check size={15} />이 변경 채택
            </button>
          ) : null}
        </>
      ) : !target || !agent || state?.status === "blocked" ? (
        <>
          <p role="alert">
            {!target || !agent
              ? "원본과 접근 권한을 확인하세요."
              : state?.message}
          </p>
          <details>
            <summary>수신한 제안</summary>
            <pre>{proposal.text}</pre>
          </details>
        </>
      ) : null}
    </section>
  );
}
function Values({ props }: { props: SurfaceProps }) {
  const { session, object, data, readOnly, report } = props;
  const rows = useMemo(
    () => (data.status === "complete" ? fields(object.text) : undefined),
    [object.text, data.status],
  );
  const pin = async (name: string) => {
    try {
      const id = await publishMetric(session, object.id, name);
      revealObject(id, false, true);
    } catch (e) {
      report(errorText(e));
    }
  };
  if (!rows) return <div className="ade-answer-text">{object.text}</div>;
  return (
    <dl className="ade-answer-fields">
      {rows.map(({ name, value, publish }) => {
        const title = name + " 메트릭 보기";
        return (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {Array.isArray(value) ? (
                <Sparkline values={value} label={name} height={34} />
              ) : (
                String(value)
              )}
            </dd>
            {publish && !readOnly ? (
              <button
                type="button"
                aria-label={title}
                title={title}
                onClick={() => pin(name)}
              >
                <ChartNoAxesCombined size={16} />
              </button>
            ) : null}
          </div>
        );
      })}
    </dl>
  );
}
export default function Result(props: SurfaceProps) {
  const { object, data, objects } = props;
  const sources = referenceIndex(objects);
  const links = edges(objects).filter(
    (e) => e.to === object.id && sources.has(e.from),
  );
  const proposals = Array.isArray(data.changes)
    ? data.changes.filter(
        (p): p is Proposal =>
          p && typeof p.id === "string" && typeof p.text === "string",
      )
    : [];
  const [show, setShow] = useState(1);
  const failed = data.status === "failed";
  const set = useMemo(
    () => (failed ? undefined : readImageSet(object.text)),
    [object.text, failed],
  );
  return (
    <div className="ade-body ade-agent-result">
      {failed ? <strong role="alert">응답 실패</strong> : null}
      {set ? <ImageSet set={set} props={props} /> : <Values props={props} />}
      {proposals.slice(0, show).map((p) => (
        <Edit key={p.id} proposal={p} props={props} />
      ))}
      {proposals.length > show ? (
        <button onClick={() => setShow((n) => n + 1)}>
          다음 변경안 · {proposals.length - show}개 남음
        </button>
      ) : null}
      <div className="ade-answer-meta">
        <details>
          <summary>출처와 기록</summary>
          <div>
            {typeof data.at === "number" ? (
              <time>{new Date(data.at).toLocaleString()}</time>
            ) : null}
            <small>
              {typeof data.cost === "number"
                ? data.cost + " USD"
                : "비용 미측정"}
            </small>
          </div>
          {links.map((link) => (
            <button
              key={link.id}
              onClick={() => revealObject(link.from, false, true)}
            >
              <ArrowUpRight size={14} />
              {sources.get(link.from)?.title}
            </button>
          ))}
          <details>
            <summary>응답 원문</summary>
            <pre>{object.text}</pre>
          </details>
          <button
            onClick={() =>
              download(
                "ade-result.json",
                JSON.stringify({ text: object.text, record: data }, null, 2),
              )
            }
          >
            <Download size={14} />
            기록 내보내기
          </button>
        </details>
        <Freshness item={object} objects={objects} />
      </div>
    </div>
  );
}
