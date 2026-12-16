import { useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { Chart } from "../channels/signals";
import { download } from "../model";
import { sheetCsv } from "../workflow/data";
import { transformed, type Study } from "./study";

const fmt = new Intl.NumberFormat("ko-KR", { maximumSignificantDigits: 7 })
  .format;
export function Summary({ result, edit }: { result: Study; edit: boolean }) {
  const { summary: s, values } = result;
  return (
    <section className="ade-study-graph">
      {s.stats ? (
        <>
          <div>
            <span>{result.settings.column}</span>
            <span>
              <small>평균</small>{" "}
              <strong aria-label="분석 평균">{fmt(s.stats.mean)}</strong>
            </span>
          </div>
          <Chart
            values={values}
            start={1}
            end={values.length}
            label="변환 결과"
            editing={edit}
            unit=""
          />
          <footer>
            <span>{s.stats.count.toLocaleString()}행</span>
            <span>중앙값 {fmt(s.stats.median)}</span>
            <span>모표준편차 {fmt(s.stats.sd)}</span>
          </footer>
        </>
      ) : null}
      {s.issues.length ? <p role="status">{s.issues.join(" · ")}</p> : null}
    </section>
  );
}
export function Rows({ result }: { result: Study }) {
  const [questionable, filter] = useState(false);
  const [position, go] = useState(0);
  const { summary, rows } = result;
  const display = questionable ? rows.filter((r) => r.note) : rows;
  const n = 60;
  const count = Math.max(1, Math.ceil(display.length / n));
  const page = Math.min(position, count - 1);
  return (
    <section className="ade-sample-view">
      <div className="ade-row">
        <button
          aria-pressed={questionable}
          onClick={() => {
            filter(!questionable);
            go(0);
          }}
        >
          예외만
        </button>
        <small>
          {summary.total}행 · 제외 {summary.excluded} · 오류 {summary.errors}
        </small>
        <button
          aria-label="결과 CSV"
          title="결과 CSV"
          onClick={() =>
            download(
              "analysis.csv",
              sheetCsv(transformed(result)),
              "text/csv;charset=utf-8",
            )
          }
        >
          <Download size={15} />
        </button>
        {count > 1 ? (
          <>
            <button
              disabled={!page}
              onClick={() => go(page - 1)}
              aria-label="이전 행"
            >
              <ChevronLeft size={15} />
            </button>
            <span>
              {page + 1}/{count}
            </span>
            <button
              disabled={page >= count - 1}
              aria-label="다음 행"
              onClick={() => go(page + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </>
        ) : null}
      </div>
      <div className="ade-study-scroll">
        <table aria-label="행별 변환">
          <thead>
            <tr>
              <th>행</th>
              <th>{result.settings.column}</th>
              {result.settings.group ? <th>{result.settings.group}</th> : null}
              <th>결과</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {display.slice(page * n, page * n + n).map((r) => (
              <tr key={r.n} data-failed={r.failed}>
                <th>{r.n}</th>
                <td>{String(r.raw ?? "")}</td>
                {result.settings.group ? <td>{r.group}</td> : null}
                <td>{r.y === null ? "—" : fmt(r.y)}</td>
                <td>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export function Checks({ result }: { result: Study }) {
  const { groups, issues, errors, total, excluded, stats } = result.summary;
  return (
    <div className="ade-study-scroll">
      <strong role="status" data-failed={!!issues.length}>
        {issues.join(" · ") || "통과"}
      </strong>
      <p>
        전체 {total}행 · 제외 {excluded} · 오류 {errors}
      </p>
      {stats ? (
        <p>
          최소 {fmt(stats.min)} · 최대 {fmt(stats.max)} · 평균 {fmt(stats.mean)}
        </p>
      ) : null}
      {groups.length ? (
        <table aria-label="분류별 통계">
          <thead>
            <tr>
              <th>{result.settings.group}</th>
              <th>행</th>
              <th>평균</th>
              <th>중앙값</th>
              <th>모표준편차</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.label}>
                <th>{g.label || "—"}</th>
                <td>{g.count}</td>
                <td>{fmt(g.mean)}</td>
                <td>{fmt(g.median)}</td>
                <td>{fmt(g.sd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
