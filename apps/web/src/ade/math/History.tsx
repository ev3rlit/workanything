import { useEffect, useState } from "react";
import { ArrowUpRight, Download, RotateCcw } from "lucide-react";
import type { CanvasObject } from "../../document";
import { revealObject } from "../../objectSearch";
import { ade, download, errorText } from "../model";
import { Freshness } from "../freshness";
import type { SurfaceProps } from "../types";
import { readExperiment, type Experiment } from "./study";
import { modes } from "./experiments";

function Settings({ statement: { p, action } }: Experiment) {
  const range = p.from + " … " + p.to + " · " + p.count + "개";
  let rows: Record<string, string | number> = {};
  if (!["probability", "geometry", "matrix"].includes(action.method)) {
    rows = { 계수: "a = " + p.a + "   b = " + p.b + "   c = " + p.c };
    if (action.method !== "notebook")
      rows = {
        ...rows,
        식: p.formula,
        x:
          action.method === "plot" && action.x
            ? "연결된 입력 " + action.x.length + "개"
            : range,
      };
  }
  switch (action.method) {
    case "probability": {
      const d = action.options;
      rows = {
        분포: "Binomial (" + d.trials + ", " + d.chance + ")",
        "성공 기준": "≥ " + d.target,
        시드: d.seed,
        반복: d.count,
      };
      break;
    }
    case "counter":
      rows["비교식"] =
        { ge: "≥", le: "≤", eq: "=" }[action.options.relation] +
        " " +
        action.options.compare;
      rows["허용 오차"] = action.options.tolerance;
      break;
    case "geometry":
      action.points.forEach((point, i) => (rows["ABC"[i]] = point.join(", ")));
      break;
    case "matrix":
      rows["행렬"] = action.rows.map((r) => r.join("  ")).join("\n");
      break;
    case "notebook":
      rows["x"] = action.at;
      break;
    case "sweep":
      rows[action.options.key] =
        action.options.first +
        " … " +
        action.options.last +
        " · " +
        action.options.steps +
        "개";
      rows["관찰 x"] = action.options.at;
      break;
  }
  return (
    <section
      className="math-recipe"
      aria-label={modes[action.method] + " 조건"}
    >
      {Object.entries(rows).map(([key, value]) => (
        <div key={key}>
          <small>{key}</small>
          <code>{value}</code>
        </div>
      ))}
      {action.method === "notebook"
        ? action.cells.map((cell, i) => (
            <div key={cell.id}>
              <small>셀 {i + 1}</small>
              <code>{cell.code}</code>
            </div>
          ))
        : null}
    </section>
  );
}
const labels: Record<string, string> = {
  failed: "실패",
  observed: "관측",
  passed: "검산 일치",
  incomplete: "미완성",
};
export function StudyHistory({
  props,
  items,
  again,
  busy,
}: {
  props: SurfaceProps;
  items: CanvasObject[];
  again: (item: CanvasObject, details: Experiment) => void;
  busy: boolean;
}) {
  const [selected, select] = useState(""),
    [current, save] = useState<Experiment>();
  const entry = items.find((o) => o.id === selected) ?? items[0];
  const a = ade(entry);
  useEffect(() => {
    save(undefined);
    if (!entry || !props.active) return;
    const timer = new AbortController();
    void readExperiment(props.session, entry, timer.signal)
      .then((data) => {
        if (!timer.signal.aborted) save(data);
      })
      .catch((e) => {
        if (!timer.signal.aborted) props.report(errorText(e));
      });
    return () => timer.abort();
  }, [entry?.id, a?.resultHash, props.session, props.active, props.report]);
  if (!entry) return <small>저장된 실험 없음</small>;
  return (
    <>
      <div className="ade-row">
        <select
          aria-label="실험 선택"
          value={entry.id}
          onChange={(e) => select(e.target.value)}
        >
          {items.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title + " · " + new Date(Number(ade(o)?.at)).toLocaleString()}
            </option>
          ))}
        </select>
        <button
          onClick={() => revealObject(entry.id, true, true)}
          title="기록 열기"
          aria-label="기록 열기"
        >
          <ArrowUpRight size={15} />
        </button>
        {current ? (
          <button
            onClick={() =>
              download(
                "research-" + current.hash.slice(0, 12) + ".json",
                JSON.stringify(current, null, 2),
              )
            }
            title="실험 내보내기"
            aria-label="실험 내보내기"
          >
            <Download size={15} />
          </button>
        ) : null}
      </div>
      <div className="ade-row">
        <strong>
          {labels[String(a?.status)] ?? ""} · {entry.text}
        </strong>
        <Freshness item={entry} objects={props.objects} />
      </div>
      {a?.matched !== undefined ? (
        <output>{a.matched ? "이전 결과 일치" : "이전 결과와 다름"}</output>
      ) : null}
      {current ? (
        <>
          <small>
            SHA-256 · {current.hash.slice(0, 16)} · {current.duration} ms
          </small>
          <Settings {...current} />
          <button
            className="ade-primary"
            disabled={props.readOnly || busy}
            onClick={() => {
              select("");
              again(entry, current);
            }}
          >
            <RotateCcw size={14} />
            저장 조건으로 재실행
          </button>
          <details key={entry.id}>
            <summary>원본 조건과 실행 결과</summary>
            <pre>{JSON.stringify(current, null, 2).slice(0, 32000)}</pre>
          </details>
        </>
      ) : null}
    </>
  );
}
