import { useEffect, useState } from "react";
import type { SurfaceProps } from "../types";
import { unpack, type Archive } from "../assets";
import { canonical, download, errorText } from "../model";
import { content, type Datum, type WorkflowResult, type Progress } from "./run";
import { Chart } from "../channels/signals";
export const statusNames = {
  passed: "통과",
  failed: "실패",
  skipped: "미실행",
  cancelled: "중단",
  pending: "대기",
};
export function Trace({ steps }: { steps: Progress[] }) {
  return (
    <ol className="ade-trace">
      {steps.map((step) => (
        <li key={step.id} data-state={step.state}>
          <b>{step.label}</b>
          <span>{statusNames[step.state]}</span>
          <small>{step.ms.toFixed(1)} ms</small>
          {step.message ? (
            <small title={step.digest}>{step.message.slice(0, 400)}</small>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
export function Result({ value }: { value: Datum }) {
  if ("numbers" in value) {
    const points = value.numbers;
    return (
      <div className="ade-flow-values">
        {points.length ? (
          <Chart
            label="변환 결과"
            values={points}
            start={1}
            end={points.length}
            editing
            unit=""
          />
        ) : null}
        <details>
          <summary>값 {points.length}개</summary>
          <pre>{points.map((v, i) => i + 1 + " · " + v).join("\n")}</pre>
        </details>
      </div>
    );
  }
  if (value.kind === "file") {
    return (
      <div className="ade-flow-file">
        <button
          onClick={() =>
            download(
              "result." + value.format,
              value.text,
              {
                csv: "text/csv",
                md: "text/markdown",
                json: "application/json",
              }[value.format],
            )
          }
        >
          {value.format.toUpperCase()} 저장
        </button>
        <pre>{value.text.slice(0, 3000)}</pre>
      </div>
    );
  }
  if (value.kind === "group")
    return (
      <>
        {value.items.map((v, i) => (
          <Result value={v} key={i} />
        ))}
      </>
    );
  return <pre>{content(value).slice(0, 20000)}</pre>;
}
export default function Output({
  session,
  data,
  editing,
  active,
}: SurfaceProps) {
  const [result, set] = useState<WorkflowResult>(),
    [error, fail] = useState("");
  useEffect(() => {
    if (!editing || !active) return;
    const job = new AbortController();
    unpack(session, data.payload as Archive, job.signal)
      .then((raw) => {
        if (!job.signal.aborted)
          set((raw as { result: WorkflowResult }).result);
      })
      .catch((e) => {
        if (!job.signal.aborted) fail(errorText(e));
      });
    return () => job.abort();
  }, [session, canonical(data.payload), active, editing]);
  return (
    <>
      {error ? <p role="alert">{error}</p> : null}
      {result ? (
        <>
          <Trace steps={result.steps} />
          {result.output ? <Result value={result.output} /> : null}
        </>
      ) : null}
    </>
  );
}
