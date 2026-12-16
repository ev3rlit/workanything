import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Download, Plus, X } from "lucide-react";
import type { CanvasObject, DocumentSession } from "../../document";
import { revealObject } from "../../objectSearch";
import { ade, canonical, errorText } from "../model";
import { referenceIndex } from "../access";
import { Guard } from "../widgets";
import { attachMany, type Answer } from "./run";
import type { Request, Run } from "./context";
import {
  combine,
  comparisonRequest,
  members,
  observations,
  reviewResults,
  splitParts,
  variants,
  type Batch,
  type Part,
  type Variant,
} from "./parallel";
import Review from "./Review";

export function ParallelPlan({
  packet,
  back,
  send,
  pending,
  caption,
}: {
  packet: Request;
  caption: (page: string, id: string, fallback: string) => string;
  back: () => void;
  send: (batch: Batch) => void;
  pending: boolean;
}) {
  const [terms, change] = useState("");
  const [cases, set] = useState(() =>
    variants.slice(0, 3).map((v) => ({ ...v, model: packet.model })),
  );
  const proposal = useMemo(() => {
    try {
      return { batch: comparisonRequest(packet, cases, terms.split(",")) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [packet, cases, terms]);
  function patch(i: number, key: keyof Variant, value: string) {
    set(cases.map((row, j) => (i === j ? { ...row, [key]: value } : row)));
  }
  const batch = proposal.batch;
  return (
    <>
      <div className="ade-row">
        <strong>대안 비교</strong>
        <small>
          {packet.inputs.length}개 입력 · 총 {packet.budget} USD 이내
        </small>
      </div>
      <details>
        <summary>공통 입력과 목표</summary>
        <Review packet={packet} caption={caption} />
      </details>
      <input
        aria-label="공통 포함 문구"
        placeholder="포함할 문구 · 쉼표로 구분"
        value={terms}
        maxLength={1211}
        onChange={(e) => change(e.target.value)}
      />
      <ol className="agent-cases">
        {cases.map((arm, i) => (
          <li key={i}>
            <div className="ade-row">
              <input
                aria-label={"대안 " + (i + 1)}
                value={arm.name}
                maxLength={50}
                onChange={(e) => patch(i, "name", e.target.value)}
              />
              <input
                aria-label={"모델 " + (i + 1)}
                value={arm.model}
                maxLength={200}
                onChange={(e) => patch(i, "model", e.target.value)}
              />
              {cases.length > 2 ? (
                <button
                  aria-label={"대안 " + (i + 1) + " 삭제"}
                  title="삭제"
                  onClick={() => set(cases.filter((_, j) => j !== i))}
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
            <textarea
              aria-label={"지침 " + (i + 1)}
              rows={2}
              value={arm.instruction}
              maxLength={1000}
              onChange={(e) => patch(i, "instruction", e.target.value)}
            />
            {packet.budget > 0 && batch ? (
              <small>한도 {batch.requests[i].budget.toFixed(2)} USD</small>
            ) : null}
          </li>
        ))}
      </ol>
      {cases.length < 5 ? (
        <button
          className="agent-case-new"
          onClick={() =>
            set([
              ...cases,
              {
                ...(variants.find((v) =>
                  cases.every((c) => c.name !== v.name),
                ) ?? variants[cases.length]),
                model: packet.model,
              },
            ])
          }
        >
          <Plus size={14} />
          대안 추가
        </button>
      ) : null}
      {proposal.error ? <p role="alert">{proposal.error}</p> : null}
      {batch ? (
        <details>
          <summary>요청 JSON</summary>
          <pre>{JSON.stringify(batch, null, 2)}</pre>
        </details>
      ) : null}
      <div className="ade-row agent-actions">
        <button onClick={back}>돌아가기</button>
        <button
          className="ade-primary"
          disabled={!batch || pending}
          onClick={() => batch && send(batch)}
        >
          <Download size={14} />
          병렬 요청 파일
        </button>
      </div>
    </>
  );
}

type Props = {
  session: DocumentSession;
  objects: CanvasObject[];
  selected: Run;
  all: Run[];
  report: (text: string) => void;
  enabled: boolean;
  active: boolean;
};
const labels = {
  failed: "실패",
  complete: "완료",
  waiting: "대기",
  stopped: "중단",
  paused: "일시정지",
};
export function Results({
  session,
  objects,
  selected,
  all,
  report,
  enabled,
  active,
}: Props) {
  const [draft, stage] = useState<Answer[]>([]),
    [parts, pick] = useState<Part[]>([]);
  const [name, rename] = useState("대안 조합");
  const group = members(all, selected);
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const update = canonical(
    group.map((r) => [r.id, r.state, r.output, r.outputHash]),
  );
  const files = group.map((run) => index.get(run.output ?? ""));
  const resolved = group.filter((row) =>
    ["failed", "complete", "stopped"].includes(row.state),
  ).length;
  const canLoad =
    selected.actor === session.auth.user.id &&
    group.every((row) => row.state === "waiting") &&
    enabled;
  useEffect(() => {
    stage([]);
    pick([]);
  }, [update, active]);
  if (!group.length)
    return <p role="alert">대안과 원본 구성을 다시 확인하세요.</p>;
  const terms = selected.comparison!.terms;
  async function read(file: File) {
    report("");
    stage([]);
    if (file.size > 4_000_000)
      throw Error("4MB 이내의 응답 파일을 선택하세요.");
    const answers = reviewResults(
      await file.text(),
      group,
      session.auth.user.id,
    );
    stage(answers);
  }
  return (
    <section className="agent-comparison">
      <div className="ade-row">
        <strong>대안 비교</strong>
        <span>
          {resolved} / {group.length}
        </span>
        <progress
          value={resolved}
          max={group.length}
          aria-label="응답 처리 수"
        />
      </div>
      {terms.length ? <small>포함 문구 · {terms.join(", ")}</small> : null}
      {canLoad ? (
        <details>
          <summary>로컬 모델로 실행</summary>
          <pre>
            {"wa ade parallel --request ade-" +
              selected.comparison!.id +
              ".json --ports " +
              group.map((_, i) => "PORT" + (i + 1)).join(",") +
              (selected.illustrations?.length ? " --images" : "") +
              " > results.json"}
          </pre>
          <small>
            대안 순서대로 이 기기의 모델 포트 번호를 지정하세요. 같은 포트는
            해당 서버의 동시 처리 한도를 따릅니다.
          </small>
        </details>
      ) : null}
      {canLoad ? (
        <input
          aria-label="병렬 응답 파일"
          type="file"
          accept=".json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file)
              void read(file).catch((error) => report(errorText(error)));
          }}
        />
      ) : null}
      <div className="agent-comparison-list">
        {group.map((r, i) => {
          const file = files[i],
            pending = draft[i],
            data = ade(file),
            valid = file && data?.runId === r.id && data.sourceId === r.agent;
          const text =
            pending?.response.text ?? (valid ? file.text : undefined);
          const usage = pending?.usage ?? (data?.usage as Answer["usage"]);
          const expense = pending?.response.cost ?? data?.cost;
          const status = pending?.response.status ?? r.state;
          const stats = text ? observations(text, terms) : null;
          const chunks = valid ? splitParts(r, file) : [];
          return (
            <details key={r.id} open={!!pending}>
              <summary>
                <strong>{r.comparison!.name}</strong>
                <span>{labels[status]}</span>
                {stats ? (
                  <small>
                    {terms.length && status === "complete"
                      ? stats.hits.length + " / " + terms.length + " 문구 · "
                      : ""}
                    {typeof usage?.elapsedMs === "number"
                      ? (usage.elapsedMs / 1000).toFixed(2) + "초 · "
                      : ""}
                    {typeof usage?.outputTokens === "number"
                      ? usage.outputTokens + " 토큰"
                      : stats.characters + "자"}
                  </small>
                ) : null}
              </summary>
              <div className="ade-row">
                <small>
                  {r.model} ·{" "}
                  {typeof expense === "number"
                    ? expense + " USD"
                    : "비용 미측정"}
                </small>
                {valid ? (
                  <button
                    title="원본 응답 열기"
                    aria-label={r.comparison!.name + " 원본 응답 열기"}
                    onClick={() => revealObject(file.id, true, true)}
                  >
                    <ArrowUpRight size={15} />
                  </button>
                ) : null}
              </div>
              {status === "failed" && usage?.finishReason === "length" ? (
                <p role="status">출력 한도에 도달해 응답이 잘렸습니다.</p>
              ) : null}
              {status === "failed" && usage?.finishReason === "interrupted" ? (
                <p role="status">모델이 응답을 끝내지 못했습니다.</p>
              ) : null}
              {chunks.length ? (
                chunks.map((part) => {
                  const same = (p: Part) =>
                    p.id === part.id && p.index === part.index;
                  const chosen = parts.some(same);
                  return (
                    <label key={part.index}>
                      <input
                        type="checkbox"
                        aria-label={
                          r.comparison!.name +
                          " " +
                          (part.index + 1) +
                          "번째 부분"
                        }
                        checked={chosen}
                        disabled={!enabled}
                        onChange={() =>
                          pick(
                            chosen
                              ? parts.filter((p) => !same(p))
                              : [...parts, part],
                          )
                        }
                      />
                      <span>{part.text}</span>
                    </label>
                  );
                })
              ) : text ? (
                <pre>{text}</pre>
              ) : null}
            </details>
          );
        })}
      </div>
      {draft.length && canLoad ? (
        <Guard
          report={report}
          primary
          run={async () => {
            await attachMany(session, selected.agent, draft);
            stage([]);
          }}
        >
          검토한 대안 연결
        </Guard>
      ) : null}
      {parts.length ? (
        <div className="agent-parts">
          <input
            aria-label="조합 이름"
            value={name}
            maxLength={150}
            onChange={(e) => rename(e.target.value)}
          />
          <pre>{parts.map((p) => p.text).join("\n\n")}</pre>
          <Guard
            report={report}
            primary
            disabled={!enabled || !name.trim()}
            run={async () => {
              const doc = await combine(session, selected.agent, parts, name);
              pick([]);
              requestAnimationFrame(() => revealObject(doc.id, false, true));
            }}
          >
            선택한 부분 조합
          </Guard>
        </div>
      ) : null}
    </section>
  );
}
