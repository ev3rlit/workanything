import { useEffect, useState } from "react";
import { ArrowUpRight, Download, Play } from "lucide-react";
import { download, ade, canonical, errorText } from "../model";
import type { SurfaceProps } from "../types";
import type { CanvasObject } from "../../document";
import { revealObject } from "../../objectSearch";
import { Freshness } from "../freshness";
import { sheetCsv } from "../workflow/data";
import { transformed } from "./study";
import { replayStudy } from "./archive";

type Playback = Awaited<ReturnType<typeof replayStudy>>;
export function Report({
  item,
  props,
  linked,
}: {
  item: CanvasObject;
  props: SurfaceProps;
  linked?: boolean;
}) {
  const { session, active, objects } = props;
  const [replay, view] = useState<Playback>();
  const [attempt, run] = useState(0);
  const [busy, work] = useState(false);
  const [error, fail] = useState("");
  const data = ade(item);
  const content = canonical([
    item.id,
    item.text,
    data?.reportArchive,
    data?.inputHash,
    data?.outputHash,
    data?.method,
    data?.status,
    data?.measurements,
  ]);
  useEffect(() => {
    view(undefined);
    fail("");
    if (!attempt || !active) {
      work(false);
      return;
    }
    const stop = new AbortController();
    work(true);
    void replayStudy(session, item, stop.signal)
      .then((next) => {
        if (!stop.signal.aborted) view(next);
      })
      .catch((e) => {
        if (!stop.signal.aborted) fail(errorText(e));
      })
      .finally(() => {
        if (!stop.signal.aborted) work(false);
      });
    return () => stop.abort();
  }, [session, attempt, content, active]);
  return (
    <div className="ade-data-report">
      {linked ? (
        <>
          <div className="ade-row">
            <Freshness item={item} objects={objects} />
            <button
              title="보고서 열기"
              aria-label="보고서 열기"
              onClick={() => revealObject(item.id, true)}
            >
              <ArrowUpRight size={15} />
            </button>
          </div>
          <pre>{item.text}</pre>
        </>
      ) : null}
      <div className="ade-row">
        <button disabled={busy} onClick={() => run((n) => n + 1)}>
          <Play size={14} />
          저장한 입력 재현
        </button>
        {replay?.identical ? (
          <button
            aria-label="결과 CSV"
            title="결과 CSV"
            onClick={() =>
              download(
                "analysis.csv",
                sheetCsv(transformed(replay.result)),
                "text/csv;charset=utf-8",
              )
            }
          >
            <Download size={14} />
            CSV
          </button>
        ) : null}
        {replay ? (
          <output role="status">
            {!replay.identical
              ? "기록 불일치"
              : !replay.consistent
                ? "통계 불일치"
                : replay.passed
                  ? "일치 · 통과"
                  : "일치 · 검사 실패"}
          </output>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {replay?.independent ? (
        <small>
          독립 평균 {replay.independent.mean.toPrecision(8)} · 모표준편차{" "}
          {replay.independent.sd.toPrecision(8)}
        </small>
      ) : null}
      <details>
        <summary>데이터 버전</summary>
        <pre>
          {String(data?.method)}
          {"\n"}입력 {String(data?.inputHash)}
          {"\n"}출력 {String(data?.outputHash)}
        </pre>
      </details>
    </div>
  );
}
