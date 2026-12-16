import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw, Square } from "lucide-react";
import { RequestObject } from "../../ApiObjects";
import { CollaborativeText } from "../../CollaborativeText";
import { EditorActivity } from "../../EditorActivity";
import { revealObject } from "../../objectSearch";
import type { CanvasObject } from "../../document";
import { ade, errorText } from "../model";
import type { SurfaceProps } from "../types";
import { Freshness } from "../freshness";
import { referenceIndex } from "../versions";
import { Chart } from "../channels/signals";
import { Equation } from "../math/Equation";
import { series } from "../math/expression";
import {
  embed,
  embeddable,
  responses,
  updateDocument,
  type Embed,
} from "./store";
import "./document.css";

const Player = lazy(() => import("./Player"));

function Plot({ value }: { value: Extract<Embed, { type: "chart" }> }) {
  const [a, setA] = useState(value.a),
    [b, setB] = useState(value.b);
  const chart = useMemo(() => {
    try {
      return { y: series(value.formula, value.x, { a, b }) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [value, a, b]);
  return (
    <div className="ade-paper-plot">
      <Equation source={value.formula} />
      {chart.y ? (
        <Chart
          values={chart.y}
          label="문서 그래프"
          unit=""
          start={value.x[0]}
          end={value.x.at(-1)!}
          editing
        />
      ) : (
        <p role="alert">{chart.error}</p>
      )}
      {(
        [
          ["a", a, setA, value.a],
          ["b", b, setB, value.b],
        ] as const
      ).map(([key, v, set, initial]) =>
        new RegExp("\\b" + key + "\\b").test(value.formula) ? (
          <label key={key}>
            {key}
            <input
              type="range"
              aria-label={"문서 변수 " + key}
              min={initial - 5}
              max={initial + 5}
              step={0.01}
              value={v}
              onChange={(e) => set(e.currentTarget.valueAsNumber)}
            />
            <output>{Number(v.toFixed(4))}</output>
          </label>
        ) : null,
      )}
    </div>
  );
}
function Response({
  source,
  value,
}: {
  source?: CanvasObject;
  value: Extract<Embed, { type: "http" }>;
}) {
  const response = responses(source).find((o) => o.id === value.response);
  if (!response) return <p role="alert">저장한 응답이 없습니다.</p>;
  let body = response.body;
  try {
    body = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    /* Plain text */
  }
  return (
    <section className="ade-response">
      <p>
        {response.request.method} · {response.elapsedMs} ms
        {response.truncated ? " · 편집 또는 생략" : ""}
      </p>
      <pre>{body}</pre>
    </section>
  );
}
export default function Document(props: SurfaceProps) {
  const { session, object, data, objects, editing, active, readOnly, report } =
    props;
  const available = useMemo(() => referenceIndex(objects), [objects]);
  const choices = [...available.values()].filter(embeddable);
  const texts = [...available.values()].filter((o) =>
    ["text", "sticky", "markdown"].includes(o.kind),
  );
  const [item, select] = useState<string>(),
    [text, choose] = useState<string>(),
    [saved, pick] = useState<string>();
  const [form, setForm] = useState(false),
    [busy, setBusy] = useState(false);
  const job = useRef<AbortController | undefined>(undefined);
  const overlay = useRef<HTMLDivElement>(null);
  const sourceId = item ?? String(data.sourceId ?? choices[0]?.id ?? "");
  const bodyId = text ?? String(data.bodyId ?? "");
  const source = available.get(sourceId);
  const snapshots = responses(source);
  const snapshot = saved ?? snapshots[0]?.id ?? "";
  const linked = available.get(String(data.sourceId));
  const document = available.get(bodyId);
  const result = useMemo(() => embed.safeParse(data.embed).data, [data.embed]);
  const changed = data.sourceId !== sourceId || data.bodyId !== bodyId;
  const visible = active && editing;
  useEffect(() => {
    if (!visible || readOnly) {
      job.current?.abort();
      setForm(false);
    }
    return () => job.current?.abort();
  }, [visible, readOnly]);
  async function run() {
    if (job.current || !visible || readOnly) return;
    const cancel = new AbortController();
    job.current = cancel;
    setBusy(true);
    report("");
    try {
      await updateDocument(
        session,
        object,
        sourceId,
        bodyId,
        snapshot,
        cancel.signal,
      );
      select(undefined);
      choose(undefined);
      pick(undefined);
      setForm(false);
    } catch (e) {
      if (!cancel.signal.aborted) report(errorText(e));
    } finally {
      job.current = undefined;
      setBusy(false);
    }
  }
  if (!visible) return null;
  return (
    <>
      {props.full ? <div className="ade-doc-overlay" ref={overlay} /> : null}
      <div className="ade-body ade-paper">
        <div className="ade-row">
          <select
            aria-label="문서 본문"
            disabled={readOnly || busy}
            value={bodyId}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">직접 작성</option>
            {bodyId && !document ? (
              <option value={bodyId}>연결 끊김</option>
            ) : null}
            {texts.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </select>
          <select
            aria-label="실행 원본"
            disabled={readOnly || busy}
            value={sourceId}
            onChange={(e) => {
              select(e.target.value);
              pick(undefined);
              setForm(false);
            }}
          >
            {!source ? (
              <option value={sourceId}>
                {sourceId ? "연결 끊김" : "API 요청 · 함수 · 게임"}
              </option>
            ) : null}
            {choices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </select>
          {source ? (
            <button
              title="원본으로 이동"
              aria-label="원본으로 이동"
              onClick={() => revealObject(source.id, false, true)}
            >
              <ArrowUpRight size={16} />
            </button>
          ) : null}
          <Freshness item={object} objects={objects} />
          <button
            type="button"
            aria-label={busy ? "중단" : "문서 갱신"}
            title={busy ? "중단" : "문서 갱신"}
            disabled={
              readOnly || !source || (source.kind === "request" && !snapshot)
            }
            onClick={() => (busy ? job.current?.abort() : void run())}
          >
            {busy ? <Square size={15} /> : <RefreshCw size={16} />}
          </button>
        </div>
        {source?.kind === "request" ? (
          <div className="ade-row">
            <select
              aria-label="저장한 응답"
              disabled={busy || readOnly}
              value={snapshot}
              onChange={(e) => pick(e.target.value)}
            >
              {!snapshots.length ? (
                <option value="">저장한 응답 없음</option>
              ) : null}
              {snapshots.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.status} · {new Date(o.observedAt).toLocaleString()}
                </option>
              ))}
            </select>
            {!readOnly && !source.data.locked ? (
              <button
                type="button"
                aria-expanded={form}
                onClick={() => setForm((v) => !v)}
              >
                API 요청
              </button>
            ) : null}
          </div>
        ) : null}
        {source?.kind === "request" &&
        form &&
        !source.data.locked &&
        !readOnly ? (
          <EditorActivity.Provider value={visible}>
            <RequestObject key={source.id} object={source} session={session} />
          </EditorActivity.Provider>
        ) : null}
        <div
          className="ade-doc-text"
          data-direct={!bodyId && !readOnly}
          data-empty={!document && !object.text}
          data-paper={!form && (changed || !result || !linked)}
        >
          {bodyId && !document ? (
            <p role="alert">본문을 읽을 수 없습니다.</p>
          ) : (
            <CollaborativeText
              key={bodyId || object.id}
              objectId={bodyId || object.id}
              session={session}
              markdown
              markdownOverlay={props.full ? overlay : undefined}
              autoFocus={!bodyId && !readOnly && !object.text}
              readOnly={readOnly || !!bodyId}
              label="문서 내용"
            />
          )}
        </div>
        {changed || !result || !linked ? null : result.type === "http" ? (
          <Response source={linked} value={result} />
        ) : result.type === "play" ? (
          <div className="ade-doc-view">
            <Suspense fallback={<progress aria-label="장면 불러오기" />}>
              <Player key={String(data.updated)} value={result} />
            </Suspense>
          </div>
        ) : (
          <Plot key={String(data.updated)} value={result} />
        )}
      </div>
    </>
  );
}
