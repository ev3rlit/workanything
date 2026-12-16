import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CornerDownLeft,
  Plus,
  Search,
  Layers,
  RefreshCw,
} from "lucide-react";
import { revealObject, visitCanvasObject } from "../../objectSearch";
import { ade, edges, errorText } from "../model";
import type { SurfaceProps } from "../types";
import { usePages } from "./usePages";
import {
  buildIndex,
  queries,
  queryProject,
  type Hit,
  type Query,
} from "./graph";
import { annotate } from "./store";
import "./intelligence.css";

export default function Intelligence(props: SurfaceProps) {
  const {
    session,
    object,
    objects,
    readOnly,
    report,
    editing,
    active,
    projectId,
  } = props;
  const other = usePages(props);
  const graph = useMemo(
    () =>
      buildIndex(
        objects,
        session.canvasId,
        other.enabled && other.expanded ? other.pages : [],
      ),
    [objects, session.canvasId, other.enabled, other.expanded, other.pages],
  );
  const name = (id: string) => graph.origins.get(id)?.label ?? "원본 없음";
  const connected = edges(objects).find((e) => e.to === object.id)?.from;
  const choices = graph.nodes.filter(
    (o) => o.id !== object.id && ade(o)?.tool !== "intelligence",
  );
  const [query, setQuery] = useState<Query>("impact");
  const [subject, setSubject] = useState(
    connected ??
      choices.find((o) => ade(o)?.tool === "parameter" || o.kind === "table")
        ?.id ??
      choices[0]?.id ??
      "",
  );
  const [filter, setFilter] = useState(""),
    [note, setNote] = useState(""),
    [writing, write] = useState(false);
  const [results, setResults] = useState<Hit[]>(),
    [limit, setLimit] = useState(40),
    [pending, setPending] = useState(false);
  const selected = graph.index.get(subject);
  const mayRecord =
    (query === "reason" || query === "assumption") &&
    graph.origins.get(subject)?.canvas === session.canvasId;
  const all = query !== "impact" && query !== "similar";
  useEffect(() => {
    setResults(undefined);
    setLimit(40);
    if (!editing || !active) return;
    const task = new AbortController();
    void queryProject(graph, { query, subject, filter }, task.signal)
      .then((found) => {
        if (!task.signal.aborted) setResults(found);
      })
      .catch((e) => {
        if (!task.signal.aborted) report(errorText(e));
      });
    return () => task.abort();
  }, [active, editing, graph, query, subject, filter, report]);
  useEffect(() => {
    setNote("");
    write(false);
    setFilter("");
  }, [subject, query]);
  async function save() {
    if (!mayRecord || !selected || pending || readOnly) return;
    setPending(true);
    report("");
    try {
      await annotate(session, object, selected, query, note);
      setNote("");
      write(false);
    } catch (e) {
      report(errorText(e));
    } finally {
      setPending(false);
    }
  }
  const reveal = (id: string) => {
    const link = graph.origins.get(id),
      open = ade(graph.index.get(id))?.tool === "record";
    if (!link) return;
    if (link.canvas === session.canvasId) revealObject(link.id, open, true);
    else if (projectId && other.enabled && other.selected.includes(link.canvas))
      visitCanvasObject(
        session.canvasId,
        projectId,
        link.canvas,
        link.id,
        open,
      );
  };
  return (
    <div className="ade-body ade-explore">
      <div className="ade-row">
        <select
          aria-label="탐색 기준"
          value={query}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.value as Query;
            if ((next === "impact" || next === "similar") && !subject)
              setSubject(choices[0]?.id ?? "");
            setQuery(next);
          }}
        >
          {Object.entries(queries).map(([k, q]) => (
            <option key={k} value={k}>
              {q}
            </option>
          ))}
        </select>
        <select
          aria-label="기준 오브젝트"
          value={subject}
          disabled={pending}
          onChange={(e) => setSubject(e.target.value)}
        >
          {all ? (
            <option value="">
              {other.pages.length ? "선택한 캔버스 전체" : "현재 캔버스"}
            </option>
          ) : null}
          {subject && !selected ? (
            <option value={subject}>원본 없음</option>
          ) : null}
          {choices.map((o) => (
            <option key={o.id} value={o.id}>
              {name(o.id)}
            </option>
          ))}
        </select>
        {projectId ? (
          <button
            type="button"
            disabled={!other.enabled}
            aria-label="다른 캔버스 포함"
            title="다른 캔버스 포함"
            aria-expanded={other.expanded}
            aria-pressed={other.expanded}
            onClick={() => {
              if (
                other.expanded &&
                graph.origins.get(subject)?.canvas !== session.canvasId
              )
                setSubject(choices[0]?.id ?? "");
              other.expand(!other.expanded);
            }}
          >
            <Layers size={16} />
          </button>
        ) : null}
        {selected ? (
          <button
            aria-label="원본으로 이동"
            title="원본으로 이동"
            onClick={() => reveal(subject)}
          >
            <ArrowUpRight size={16} />
          </button>
        ) : null}
        {selected && mayRecord && !readOnly ? (
          <button
            aria-label={queries[query] + " 기록"}
            title={queries[query] + " 기록"}
            aria-expanded={writing}
            onClick={() => write((v) => !v)}
          >
            <Plus size={16} />
          </button>
        ) : null}
      </div>
      {other.expanded && other.enabled ? (
        <div className="ade-row ade-includes">
          {other.catalog.map((c) => (
            <button
              key={c.id}
              disabled={other.loading}
              aria-pressed={other.selected.includes(c.id)}
              onClick={() => {
                if (graph.origins.get(subject)?.canvas === c.id)
                  setSubject(choices[0]?.id ?? "");
                other.toggle(c.id);
              }}
            >
              {c.title}
            </button>
          ))}
          {other.loading ? <progress aria-label="다른 캔버스 읽기" /> : null}
          {other.failure ? (
            <span role="alert">{other.failure}</span>
          ) : !other.loading && !other.catalog.length ? (
            <small>다른 캔버스 없음</small>
          ) : null}
          <button
            type="button"
            aria-label="저장본 다시 읽기"
            title="저장본 다시 읽기"
            disabled={other.loading}
            onClick={other.reload}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      ) : null}
      {writing && mayRecord ? (
        <div className="ade-row">
          <textarea
            autoFocus
            aria-label={queries[query]}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={8000}
            rows={2}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                (e.ctrlKey || e.metaKey) &&
                !e.nativeEvent.isComposing
              )
                void save();
            }}
          />
          <button
            className="ade-primary"
            disabled={pending || !note.trim() || readOnly}
            onClick={() => void save()}
          >
            <CornerDownLeft size={15} />
            기록
          </button>
        </div>
      ) : null}
      {filter || (results?.length ?? 0) > 5 ? (
        <div className="ade-row ade-find">
          <Search size={15} />
          <input
            type="search"
            value={filter}
            aria-label="근거 검색"
            placeholder="근거 검색"
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      ) : null}
      <div className="ade-evidence" aria-live="polite">
        {results === undefined ? (
          <progress aria-label="관계 확인" />
        ) : !results.length ? (
          <p>
            {query === "stale"
              ? "변경된 원본을 찾지 못했습니다."
              : query === "impact"
                ? "연결된 결과가 없습니다."
                : "일치하는 근거가 없습니다."}
          </p>
        ) : null}
        {results?.slice(0, limit).map(({ item, hash, message, changed }) => {
          const refs = graph.inputs.get(item.id) ?? [];
          return (
            <section key={item.id}>
              <button className="ade-hit" onClick={() => reveal(item.id)}>
                <strong>{name(item.id)}</strong>
                {changed.length ? (
                  <span className="ade-outdated">원본 변경</span>
                ) : null}
                <code title={hash}>{hash.slice(0, 9)}</code>
                <ArrowUpRight size={15} />
                <span>{message}</span>
              </button>
              {refs.length ? (
                <details>
                  <summary>입력 버전 · {refs.length}</summary>
                  {refs.map(({ objectId: id, hash: v }, i) => (
                    <button
                      key={i}
                      disabled={!graph.index.has(id)}
                      onClick={() => reveal(id)}
                    >
                      {name(id)}
                      <code title={v}>{v.slice(0, 9)}</code>
                      {changed.includes(id) ? (
                        <span className="ade-outdated">변경</span>
                      ) : null}
                    </button>
                  ))}
                </details>
              ) : null}
            </section>
          );
        })}
        {results && results.length > limit ? (
          <button onClick={() => setLimit((v) => v + 40)}>더 보기</button>
        ) : null}
      </div>
    </div>
  );
}
