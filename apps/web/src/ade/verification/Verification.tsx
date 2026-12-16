import { reviewSummary } from "../verification/reviews";
import { captions } from "../captions";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CircleCheck,
  CircleX,
  Clock3,
  Play,
  Square,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import { ade, canonical, errorText } from "../model";
import { referenceIndex } from "../versions";
import { Freshness } from "../freshness";
import type { SurfaceProps } from "../types";
import { Select } from "../widgets";
import { names, type CheckOptions, type Method } from "./checks";
import { labels, methods, plan, run, type Plan } from "./store";

const categories: Partial<Record<Method, string>> = {
  style:
    "얼굴·의상 영역의 색 차이, 대표색, 화면비를 측정합니다. 인물의 동일성과 의도는 사람이 검토합니다.",
  play: "내장 자동 입력으로 현재 TypeScript를 격리 실행합니다.",
  unit: "main({})을 격리 실행합니다.",
};
function Conditions({
  options,
  method,
  patch,
}: {
  options: CheckOptions;
  method: Method;
  patch: (p: Partial<CheckOptions>) => void;
}) {
  function field(key: keyof CheckOptions, title: string) {
    const numeric = typeof options[key] === "number";
    return (
      <label>
        {title}
        <input
          key={key}
          type={numeric ? "number" : "text"}
          required
          step="any"
          value={String(options[key])}
          onChange={(e) =>
            patch({
              [key]:
                numeric && e.target.value !== ""
                  ? e.target.valueAsNumber
                  : e.target.value,
            })
          }
        />
      </label>
    );
  }
  switch (method) {
    case "data":
      return (
        <>
          {field("column", "숫자 열")}
          <div className="ade-row">
            {field("min", "최솟값")}
            {field("max", "최댓값")}
          </div>
          <label className="ade-check">
            <input
              type="checkbox"
              checked={options.unique}
              onChange={(e) => patch({ unique: e.target.checked })}
            />
            중복 금지
          </label>
        </>
      );
    case "unit":
      return (
        <label>
          예상 반환값 · JSON
          <textarea
            rows={4}
            value={options.expected}
            aria-label="예상 반환값 · JSON"
            onChange={(e) => patch({ expected: e.target.value })}
            required
          />
        </label>
      );
    case "play":
    case "replay":
      return (
        <label>
          종료 조건
          <Select
            name="종료 조건"
            choices={{
              any: "상태 대조",
              won: "성공",
              lost: "실패",
              timeout: "시간 초과",
            }}
            value={options.outcome}
            change={(outcome) => patch({ outcome })}
          />
        </label>
      );
    case "performance":
      return (
        <div className="ade-row">
          <label>
            측정 항목
            <Select
              name="측정 항목"
              choices={{
                ms: "프레임",
                cpu: "CPU",
                gpu: "GPU",
                memory: "힙 메모리",
              }}
              value={options.metric}
              change={(metric) => patch({ metric })}
            />
          </label>
          {field(
            "p95",
            options.metric === "memory" ? "p95 한도 · MiB" : "p95 한도 · ms",
          )}
        </div>
      );
    case "mesh":
      return (
        <>
          {field("triangles", "최대 삼각형 수")}
          <div className="ade-row">
            <label className="ade-check">
              <input
                type="checkbox"
                checked={options.requireUV}
                onChange={(e) => patch({ requireUV: e.target.checked })}
              />
              UV 필수
            </label>
            <label className="ade-check">
              <input
                type="checkbox"
                checked={options.noFlat}
                onChange={(e) => patch({ noFlat: e.target.checked })}
              />
              면적 0 금지
            </label>
          </div>
        </>
      );
    case "image":
      return (
        <div className="ade-row">
          {field("width", "최소 너비")}
          {field("height", "최소 높이")}
          <label>
            투명도
            <Select
              name="투명도"
              choices={{ either: "무관", required: "필수", opaque: "불투명" }}
              value={options.transparent}
              change={(transparent) => patch({ transparent })}
            />
          </label>
        </div>
      );
    case "style":
      return field("tolerance", "영역·팔레트·화면비 허용 오차 · 0–255");
    case "pixel":
      return field("tolerance", "최대 채널 차이 · 0–255");
    case "numeric":
      return (
        <>
          <div className="ade-row">
            <label>
              원본 식
              <Select
                name="비교 연산"
                choices={{ ge: "≥", eq: "=", le: "≤" }}
                value={options.relation}
                change={(relation) => patch({ relation })}
              />
            </label>
            {field("compare", "비교식")}
            {field("tolerance", "허용 오차")}
          </div>
          <div className="ade-row">
            {field("from", "시작 x")}
            {field("to", "끝 x")}
            {field("count", "표본 수")}
          </div>
        </>
      );
    case "coverage":
    case "human":
      return (
        <label>
          {method === "human"
            ? "검토 기준"
            : "필수 문구 · 금지 문구는 앞에 − 기호"}
          <textarea
            rows={4}
            maxLength={12000}
            required
            value={options.requirements}
            aria-label={method === "human" ? "검토 기준" : "검사할 문구"}
            placeholder={
              method === "human" ? undefined : "요구사항별 한 줄\n-제외할 문구"
            }
            onChange={(e) => patch({ requirements: e.target.value })}
          />
        </label>
      );
  }
  return null;
}
export default function Verification({
  session,
  object,
  objects,
  readOnly,
  report,
  projectId,
}: SurfaceProps) {
  const saved = plan(object);
  const [form, set] = useState<Plan>(saved);
  const [pending, change] = useState(false),
    [progress, update] = useState<number>();
  const job = useRef<AbortController | null>(null);
  const [revision, base] = useState(canonical(saved));
  const conflict = canonical(saved) !== revision;
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (readOnly) job.current?.abort();
  }, [readOnly]);
  useEffect(() => {
    if (!pending && conflict && canonical(form) === revision) {
      set(saved);
      base(canonical(saved));
    }
  }, [conflict, pending, revision, canonical(saved)]);
  const namesForObjects = captions(objects);
  const all = [...referenceIndex(objects).values()].filter(
    (o) =>
      o.id !== object.id &&
      !["connector", "section", "group"].includes(o.kind) &&
      !(o.kind === "database" && !o.data.snapshot),
  );
  const records = all
    .filter(
      (o) =>
        ade(o)?.kind === "verification-run" && ade(o)?.sourceId === object.id,
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const [limit, expand] = useState(8);
  const item = all.find((o) => o.id === form.subject);
  const { method, options } = form;
  const choices = item ? methods(item) : [];
  const optionsFor = Object.fromEntries(
    choices.map((k) => [k, names[k]]),
  ) as Record<Method, string>;
  async function start() {
    if (!item || readOnly || conflict || job.current) return;
    const abort = new AbortController();
    job.current = abort;
    change(true);
    update(undefined);
    report("");
    try {
      const result = await run(
        session,
        object,
        form,
        projectId,
        abort.signal,
        update,
      );
      const next = plan(result);
      set(next);
      base(canonical(next));
    } catch (e) {
      report(errorText(e).slice(0, 900));
    } finally {
      job.current = null;
      change(false);
    }
  }
  return (
    <form
      className="ade-body ade-verification"
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <fieldset disabled={readOnly || pending}>
        <div className="ade-row">
          <label>
            검증 대상
            <select
              aria-label="검증 대상"
              data-ade-autofocus
              value={form.subject}
              required
              onChange={(e) => {
                const target = all.find((o) => o.id === e.target.value);
                if (target)
                  set({
                    ...form,
                    subject: target.id,
                    baseline: "",
                    method: methods(target)[0],
                  });
              }}
            >
              <option value="" disabled>
                오브젝트
              </option>
              {all.map((o) => (
                <option key={o.id} value={o.id}>
                  {namesForObjects.get(o.id) ?? o.title}
                </option>
              ))}
            </select>
          </label>
          {item ? (
            <label>
              검사 방법
              <Select
                name="검사 방법"
                value={method}
                choices={optionsFor}
                change={(method) => set({ ...form, method, baseline: "" })}
              />
            </label>
          ) : null}
        </div>
        {item && (method === "pixel" || method === "style") ? (
          <label>
            {method === "style" ? "스타일 가이드" : "기준 이미지"}
            <select
              aria-label={method === "style" ? "스타일 가이드" : "기준 이미지"}
              value={form.baseline}
              onChange={(e) => set({ ...form, baseline: e.target.value })}
              required
            >
              <option disabled value="">
                이미지
              </option>
              {all
                .filter(
                  (o) =>
                    o !== item &&
                    (method === "style"
                      ? ade(o)?.kind === "style-guide"
                      : o.kind === "image" || ade(o)?.tool === "art"),
                )
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {namesForObjects.get(o.id) ?? o.title}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {item ? (
          <Conditions
            key={method}
            {...{ options, method }}
            patch={(p) => set({ ...form, options: { ...options, ...p } })}
          />
        ) : null}
        {item && categories[method] ? (
          <small>{categories[method]}</small>
        ) : null}
      </fieldset>
      {conflict ? (
        <div role="alert">
          저장 조건이 변경됐습니다.{" "}
          <button
            type="button"
            onClick={() => {
              set(saved);
              base(canonical(saved));
            }}
          >
            다시 읽기
          </button>
        </div>
      ) : null}
      {pending ? (
        <div className="ade-row">
          <progress aria-label="검사 진행" max={1} value={progress} />
          <button type="button" onClick={() => job.current?.abort()}>
            <Square size={14} />
            중단
          </button>
        </div>
      ) : item ? (
        <div className="ade-row">
          <button
            className="ade-primary"
            type="submit"
            disabled={readOnly || conflict || !choices.includes(method)}
          >
            <Play size={14} />
            {method === "human" ? "검토 요청" : "검사"}
          </button>
        </div>
      ) : null}
      {!item && !form.subject ? (
        <div className="ade-check-list">
          {all
            .filter((o) => !ade(o)?.inHistory)
            .sort((a, b) => methods(b).length - methods(a).length)
            .slice(0, 6)
            .map((o) => (
              <button
                key={o.id}
                type="button"
                disabled={readOnly}
                onClick={() =>
                  set({
                    ...form,
                    subject: o.id,
                    baseline: "",
                    method: methods(o)[0],
                  })
                }
              >
                <span>{o.title}</span>
                <small>{names[methods(o)[0]]}</small>
              </button>
            ))}
        </div>
      ) : null}
      {!item && form.subject ? (
        <p role="alert">연결한 대상이 없습니다. 원본을 다시 선택하세요.</p>
      ) : null}
      {records.slice(0, limit).map((o) => {
        const data = ade(o)!;
        const opinion = reviewSummary(o, all);
        const status = (opinion?.status ?? data.status) as keyof typeof labels,
          Icon =
            status === "passed"
              ? CircleCheck
              : status === "failed"
                ? CircleX
                : Clock3;
        return (
          <button
            key={o.id}
            type="button"
            className="ade-check-result"
            data-result={status}
            onClick={() => revealObject(o.id, true)}
          >
            <Icon size={16} />
            <span>{opinion?.label ?? labels[status] ?? "기록"}</span>
            <b>{names[data.method as Method]}</b>
            <span>{o.text.slice(0, 80)}</span>
            <Freshness item={o} objects={objects} />
            <ArrowUpRight size={15} />
          </button>
        );
      })}
      {records.length > limit ? (
        <button type="button" onClick={() => expand((n) => n + 16)}>
          이전 기록 {records.length - limit}개
        </button>
      ) : null}
    </form>
  );
}
