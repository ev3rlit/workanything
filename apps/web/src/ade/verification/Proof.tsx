import { reviewSummary } from "../verification/reviews";
import { useEffect, useState } from "react";
import { ArrowUpRight, Check, X } from "lucide-react";
import { revealObject } from "../../objectSearch";
import { ade, download, errorText } from "../model";
import { unpack, type Archive } from "../assets";
import { referenceIndex } from "../versions";
import { useOutdated } from "../freshness";
import type { SurfaceProps } from "../types";
import { review } from "./store";

export default function Proof({
  object,
  data,
  objects,
  session,
  report,
  active,
  readOnly,
}: SurfaceProps) {
  const [raw, load] = useState<Record<string, unknown>>(),
    [comment, set] = useState("");
  const [error, fail] = useState("");
  const payload = data.payload as Archive;
  const stale = useOutdated(objects, object, active);
  useEffect(() => {
    if (!active) return;
    load(undefined);
    fail("");
    const task = new AbortController();
    void unpack(session, payload, task.signal)
      .then((value) => {
        if (value && typeof value === "object" && !task.signal.aborted)
          load(value as Record<string, unknown>);
      })
      .catch((e) => {
        if (!task.signal.aborted) fail(errorText(e));
      });
    return () => task.abort();
  }, [session, active, payload?.digest]);
  const reviews =
    reviewSummary(object, referenceIndex(objects).values())?.decisions ?? [];
  const checked = reviews.some((o) => ade(o)?.actor === session.auth.user.id);
  if (error) return <p role="alert">{error}</p>;
  if (!raw) return <progress aria-label="검사 기록 읽기" />;
  return (
    <>
      {stale?.length ? (
        <span className="ade-outdated" role="status">
          원본 변경 · 이전 입력 기준
        </span>
      ) : null}
      {data.method === "human" ? (
        <p>{object.text}</p>
      ) : (
        <p>
          {String(raw.command)} · {String(data.duration)} ms
        </p>
      )}
      {data.status === "pending" &&
      data.method === "human" &&
      !readOnly &&
      !checked &&
      stale?.length === 0 ? (
        <fieldset>
          <label>
            판단 근거
            <textarea
              maxLength={2000}
              value={comment}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <div className="ade-row">
            {[true, false].map((ok) => (
              <button
                key={String(ok)}
                disabled={!comment.trim()}
                onClick={() =>
                  void review(session, object, ok, comment)
                    .then(() => {
                      set("");
                      report("");
                    })
                    .catch((e) => report(errorText(e)))
                }
              >
                {ok ? <Check size={15} /> : <X size={15} />}
                {ok ? "승인" : "반려"}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
      {reviews.map((o) => (
        <button
          key={o.id}
          title={
            String(ade(o)?.reviewer ?? ade(o)?.actor) +
            " · " +
            new Date(Number(ade(o)?.at)).toLocaleString()
          }
          onClick={() => revealObject(o.id, true)}
        >
          {ade(o)?.status === "passed" ? "승인" : "반려"} ·{" "}
          {o.text.slice(0, 120)}
          <ArrowUpRight size={14} />
        </button>
      ))}
      <details>
        <summary>검사 결과</summary>
        <pre>{JSON.stringify(raw.verdict, null, 2).slice(0, 30000)}</pre>
      </details>
      <details>
        <summary>입력 · 환경 · 버전</summary>
        {Array.isArray(raw.inputs)
          ? raw.inputs.map((input, i) => (
              <details key={i}>
                <summary>
                  {String(input?.snapshot?.title ?? "입력")} ·{" "}
                  {String(
                    (raw.sourceVersions as { hash?: string }[] | undefined)?.[i]
                      ?.hash ?? "",
                  ).slice(0, 12)}
                </summary>
                <pre>
                  {JSON.stringify(input?.snapshot ?? null, null, 2).slice(
                    0,
                    20000,
                  )}
                </pre>
              </details>
            ))
          : null}
        <pre>
          {JSON.stringify(
            {
              environment: raw.environment,
              actor: raw.actor,
              sourceVersions: raw.sourceVersions,
              config: raw.config,
              vars: raw.vars,
            },
            null,
            2,
          )}
        </pre>
        <button
          onClick={() =>
            download(
              "check-" + payload.digest.slice(0, 12) + ".json",
              JSON.stringify(raw, null, 2),
            )
          }
        >
          검사 근거 내보내기
        </button>
      </details>
    </>
  );
}
