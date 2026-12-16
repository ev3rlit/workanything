import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Download, X } from "lucide-react";
import { z } from "zod";
import type { SurfaceProps } from "../types";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  configure,
  download,
  errorText,
} from "../model";
import { referenceIndex } from "../versions";
import { single, targets, type Proposal, type Target } from "./contract";
import {
  accept,
  accepts,
  currentExport,
  inputsFor,
  materialize,
  readProposal,
  review,
  type Request,
  type Rendered,
} from "./store";
import "./panel.css";

const format = z.object({
  mode: z.enum(Object.keys(targets) as [Target, ...Target[]]),
  title: z.string().max(140),
  ids: z.array(z.string()).max(100),
  lesson: z.object({
    question: z.string(),
    expected: z.number(),
    epsilon: z.number(),
  }),
});
const empty: Request = {
  mode: "web",
  title: "",
  ids: [],
  lesson: { question: "", expected: 0, epsilon: 0.01 },
};
export default function Application(props: SurfaceProps) {
  return props.editing ? (
    <Editor {...props} key={canonical(props.data.output ?? null)} />
  ) : null;
}
type Stage = {
  proposal: Proposal;
  patches: Awaited<ReturnType<typeof review>>;
};
function Editor({
  session,
  object,
  objects,
  data,
  active,
  readOnly,
  report,
}: SurfaceProps) {
  const [request, setRequest] = useState<Request>(
    () => format.safeParse(data.output).data ?? empty,
  );
  const [preview, show] = useState<Rendered>();
  const [draft, stage] = useState<Stage>();
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const { mode, title, ids, lesson } = request;
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const choices = [...index.values()].filter((o) => accepts(mode, o));
  const selected = index.get(ids[0]);
  const refs = useMemo(() => {
    if (!ids.length) return [];
    try {
      return inputsFor(session, objects, ids);
    } catch {
      return null;
    }
  }, [session, objects, ids]);
  const extra =
    refs?.filter((o) => o.kind !== "connector" && !ids.includes(o.id)) ?? [];
  const disabled = readOnly || !active || busy;
  const label = title.trim() || selected?.title || "";
  useEffect(() => {
    if (!active || readOnly) {
      show(undefined);
      stage(undefined);
      setBusy(false);
    }
    return () => ctrl.current?.abort();
  }, [active, readOnly]);
  function update(patch: Partial<Request>) {
    report("");
    setRequest({ ...request, ...patch });
    stage(undefined);
    show(undefined);
  }
  async function perform(run: (signal: AbortSignal) => Promise<void>) {
    if (disabled) return;
    const owner = new AbortController();
    ctrl.current?.abort();
    ctrl.current = owner;
    setBusy(true);
    report("");
    try {
      assertExecution(session, object.id);
      await run(owner.signal);
    } catch (e) {
      if (!owner.signal.aborted) report(errorText(e));
    } finally {
      if (!owner.signal.aborted) setBusy(false);
    }
  }
  async function build(signal: AbortSignal) {
    if (!refs) throw Error("원본의 접근 범위를 확인하세요.");
    const result = await materialize(
      session,
      object,
      { ...request, title: label },
      refs,
      signal,
    );
    if (!signal.aborted) show(result);
  }
  async function save(signal: AbortSignal) {
    if (!preview) return;
    try {
      await currentExport(session, object, preview);
      signal.throwIfAborted();
      if (
        canonical(ade(assertExecution(session, object.id))?.output ?? null) !==
        canonical(data.output ?? null)
      )
        throw Error("내보내기 설정이 변경되었습니다.");
      commit(session, [], () =>
        configure(session, object.id, {
          output: preview.config,
          digest: preview.digest,
          sourceVersions: preview.versions,
        }),
      );
      download(
        preview.config.title.replace(/[^\p{L}\p{N} ._-]/gu, "_") + ".html",
        preview.html,
        "text/html;charset=utf-8",
      );
      show(undefined);
    } catch (e) {
      show(undefined);
      throw e;
    }
  }
  async function inspect(file: File, signal: AbortSignal) {
    if (!selected || file.size > 2_000_000)
      throw Error("대상 표를 선택하고 2 MB 이내의 변경안을 사용하세요.");
    const proposal = readProposal(await file.text());
    const patches = await review(session, selected, proposal);
    signal.throwIfAborted();
    stage({ proposal, patches });
  }
  if (preview && active && !readOnly)
    return (
      <section className="ade-app-preview">
        <iframe
          title="앱 미리보기"
          sandbox="allow-scripts allow-downloads"
          referrerPolicy="no-referrer"
          srcDoc={preview.html}
        />
        <div className="ade-row">
          <button
            type="button"
            onClick={() => {
              show(undefined);
              report("");
            }}
            title="구성으로 돌아가기"
            aria-label="구성으로 돌아가기"
            disabled={busy}
          >
            <ArrowLeft size={16} />
          </button>
          <small>
            {(new TextEncoder().encode(preview.html).length / 1e6).toFixed(2)}{" "}
            MB
          </small>
          <button
            disabled={disabled}
            className="ade-primary"
            onClick={() => void perform(save)}
          >
            <Download size={15} />
            HTML 저장
          </button>
        </div>
      </section>
    );
  return (
    <div className="ade-body ade-application">
      <fieldset disabled={disabled}>
        <div className="ade-app-columns">
          <label>
            형식
            <select
              aria-label="내보내기 형식"
              value={mode}
              onChange={(e) => {
                const next = e.target.value as Target;
                const valid = ids.filter(
                  (id) => index.has(id) && accepts(next, index.get(id)!),
                );
                update({
                  mode: next,
                  ids: single(next) ? valid.slice(0, 1) : valid,
                });
              }}
            >
              {Object.entries(targets).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            제목
            <input
              aria-label="앱 제목"
              value={title}
              maxLength={140}
              placeholder={selected?.title}
              onChange={(e) => update({ title: e.target.value })}
            />
          </label>
        </div>
        <label>
          포함 대상
          <select
            aria-label="포함 대상"
            value={single(mode) ? (ids[0] ?? "") : ""}
            onChange={(e) => {
              const id = e.target.value;
              update({ ids: !id ? [] : single(mode) ? [id] : [...ids, id] });
            }}
          >
            <option value="">
              {choices.length
                ? single(mode)
                  ? "선택"
                  : "추가"
                : "호환되는 대상 없음"}
            </option>
            {choices
              .filter((o) => single(mode) || !ids.includes(o.id))
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
          </select>
        </label>
        {ids.length > 0 && (!single(mode) || !selected) ? (
          <div className="ade-app-list">
            {ids.map((id) => {
              const name = index.get(id)?.title ?? "접근할 수 없는 대상";
              return (
                <button
                  type="button"
                  aria-label={name + " 제외"}
                  key={id}
                  onClick={() => update({ ids: ids.filter((k) => k !== id) })}
                >
                  {name}
                  <X size={13} />
                </button>
              );
            })}
          </div>
        ) : null}
        {!refs ? (
          <p role="alert">연결 원본에 접근할 수 없습니다.</p>
        ) : extra.length ? (
          <small>연결 입력 · {extra.map((o) => o.title).join(", ")}</small>
        ) : null}
        {mode === "lesson" ? (
          <>
            <label>
              질문
              <input
                maxLength={1000}
                value={lesson.question}
                onChange={(e) =>
                  update({ lesson: { ...lesson, question: e.target.value } })
                }
              />
            </label>
            <div className="ade-app-columns">
              {(["expected", "epsilon"] as const).map((k) => (
                <label key={k}>
                  {k === "expected" ? "정답" : "허용 오차"}
                  <input
                    type="number"
                    step="any"
                    min={k === "epsilon" ? 0 : undefined}
                    value={Number.isFinite(lesson[k]) ? lesson[k] : ""}
                    onChange={(e) =>
                      update({
                        lesson: { ...lesson, [k]: e.target.valueAsNumber },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </>
        ) : null}
      </fieldset>
      {mode === "team" && selected ? (
        <details>
          <summary>변경안 가져오기</summary>
          <input
            type="file"
            aria-label="표 변경안"
            accept=".json"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              stage(undefined);
              if (file) void perform((signal) => inspect(file, signal));
            }}
          />
          {draft ? (
            <div className="ade-app-patches">
              {draft.patches.map((p) => (
                <div key={p.path}>
                  <small>{p.label}</small>
                  <pre className="ade-before">{p.before}</pre>
                  <pre className="ade-after">{p.after}</pre>
                </div>
              ))}
              <button
                className="ade-primary"
                disabled={disabled}
                onClick={() =>
                  void perform(async (signal) => {
                    await accept(
                      session,
                      object,
                      selected,
                      draft.proposal,
                      signal,
                    );
                    stage(undefined);
                  })
                }
              >
                변경 채택
              </button>
            </div>
          ) : null}
        </details>
      ) : null}
      <div className="ade-row">
        {busy ? (
          <button
            onClick={() => {
              ctrl.current?.abort();
              setBusy(false);
            }}
          >
            취소
          </button>
        ) : null}
        <button
          className="ade-primary"
          disabled={disabled || !refs?.length || !label}
          onClick={() => void perform(build)}
        >
          미리보기
          <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}
