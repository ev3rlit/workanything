import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  FileSearch,
  History,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import { Guard, Select, Tabs } from "../widgets";
import {
  ade,
  canonical,
  configure,
  current,
  errorText,
  edges,
  link,
  commit,
  relations,
  writable,
  type Relation,
} from "../model";
import type { SurfaceProps } from "../types";
import { referenceIndex } from "../access";
import { candidates } from "../agent/context";
import {
  graph,
  operationNames,
  options,
  order,
  passesInput,
  validateProgram,
  type Op,
  type Options,
  type Program,
} from "./graph";
import {
  content,
  review,
  type Reviewed,
  type Progress,
  type WorkflowResult,
} from "./run";
import {
  executePlan,
  prepareAnalyst,
  recipes,
  saveFunction,
  wireRecipe,
  type Recipe,
} from "./store";
import { Result, Trace } from "./Output";
import "./workflow.css";
const tabs = { run: "실행", graph: "연결", function: "함수" };
export default function Workflow(props: SurfaceProps) {
  const { object, objects, data, report, readOnly, session, projectId } = props;
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const incoming = edges(objects).filter(
    (e) => index.has(e.id) && index.has(e.from) && e.to === object.id,
  );
  const saved = data.definition !== undefined;
  const [tab, set] = useState<keyof typeof tabs>(() =>
    incoming.length || saved ? "run" : "graph",
  );
  const [recipe, preset] = useState<Recipe>("sheet"),
    [origin, select] = useState("");
  const [relation, via] = useState<Relation>("input");
  const [rawParams, edit] = useState(
    () => options.safeParse(data.config ?? {}).data ?? options.parse({}),
  );
  const [preview, check] = useState<Reviewed>(),
    [busy, setBusy] = useState(false);
  const [progress, trace] = useState<Progress[]>([]),
    [output, result] = useState<WorkflowResult>(),
    [last, open] = useState("");
  const [entry, start] = useState(""),
    [exit, end] = useState(""),
    [name, rename] = useState("");
  const [bindings, replace] = useState<Record<string, string>>({});
  const [responses, respond] = useState<Record<string, string>>({});
  const task = useRef<AbortController | null>(null);
  const enabled =
    !readOnly &&
    (session.personal || session.snapshot().connection === "online");
  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => {
    if (!enabled) task.current?.abort();
  }, [enabled]);
  const available = useMemo(
    () =>
      candidates([{ canvas: session.canvasId, objects }], {
        scope: "canvas",
        canvas: session.canvasId,
        anchors: [],
        direction: "both",
        depth: 1,
      })
        .filter((o) => o.available)
        .map((o) => o.object),
    [session.canvasId, objects],
  );
  const tabular = (o: (typeof objects)[number]) =>
    o.kind === "table" || o.kind === "database";
  const sources = available.filter(
    (o) =>
      o.id !== object.id &&
      (recipe === "character"
        ? ade(o)?.tool === "art"
        : recipe === "analyst"
          ? o.kind === "database"
          : ["sheet", "report", "assistant"].includes(recipe)
            ? tabular(o)
            : true),
  );
  if (recipe === "manual")
    sources.push(
      ...objects.filter(
        (o) =>
          o.id !== object.id && index.has(o.id) && ade(o)?.tool === "workflow",
      ),
    );
  const responseOptions = available
    .filter((o) => ade(o)?.runId && ade(o)?.status === "complete")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const connected = origin ? sources.find((o) => o.id === origin) : sources[0];
  const op = (
    Object.hasOwn(operationNames, String(data.op)) ? data.op : "collect"
  ) as Op;
  function actual(useResponses = true) {
    const live = session.snapshot().objects;
    const plan = saved
      ? validateProgram(ade(current(session, object.id))?.definition)
      : graph(live, object.id);
    if (useResponses)
      for (const node of plan.nodes) {
        if (node.op === "agent" && Object.hasOwn(responses, node.id))
          node.params.responseId = responses[node.id];
      }
    return plan;
  }
  function clear() {
    check(undefined);
    trace([]);
    result(undefined);
    report("");
  }
  const draft = useMemo(() => {
    try {
      const program = saved
        ? validateProgram(data.definition)
        : graph(objects, object.id);
      return { program, sorted: order(program) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [object.id, objects]);
  const sorted = draft.sorted ?? [];
  const reviewers = sorted.filter((n) => n.op === "agent");
  const needsRequest = (id: string) => {
    const from = draft.program?.wires.find(
      (w) => w.to === id && passesInput(w),
    )?.from;
    return sorted.some((n) => n.id === from && n.op !== "source");
  };
  const argument = (id: string) =>
    Object.hasOwn(bindings, id) ? bindings[id] : id;
  const receipts = objects
    .filter(
      (o) =>
        index.has(o.id) &&
        ade(o)?.sourceId === object.id &&
        ade(o)?.kind === "workflow-run",
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const prior = receipts.find((o) => o.id === last) ?? receipts[0];
  const repeat =
    !!preview &&
    receipts.some(
      (o) =>
        ade(o)?.inputHash === preview.hash &&
        ade(o)?.actor === session.auth.user.id,
    );
  const passed =
    progress.length > 0 && progress.every((step) => step.state === "passed");
  async function execute(repeat: boolean) {
    if (!preview || busy) return;
    const job = new AbortController();
    task.current = job;
    setBusy(true);
    result(undefined);
    trace([]);
    report("");
    try {
      const run = await executePlan(
        session,
        projectId,
        object,
        preview,
        actual,
        bindings,
        job.signal,
        trace,
        repeat,
      );
      result(run.result);
      open(run.id);
    } catch (e) {
      report(errorText(e));
    } finally {
      setBusy(false);
      task.current = null;
    }
  }
  function field(key: keyof Options, value: string | number) {
    edit((s) => ({ ...s, [key]: value }));
    check(undefined);
  }
  const parameters = (which: Op | Recipe) => (
    <>
      {[
        "sheet",
        "assistant",
        "formula",
        "analyze",
        "test",
        "report",
        "plot",
        "export",
      ].includes(which) ? (
        <label>
          숫자 열
          <input
            value={rawParams.column}
            onChange={(e) => field("column", e.target.value)}
          />
        </label>
      ) : null}
      {["sheet", "formula"].includes(which) ? (
        <label>
          y = f(x)
          <input
            value={rawParams.formula}
            onChange={(e) => field("formula", e.target.value)}
          />
        </label>
      ) : null}
      {["developer", "analyst", "agent"].includes(which) ? (
        <label>
          검토한 응답
          <select
            aria-label="검토한 응답"
            value={rawParams.responseId}
            onChange={(e) => field("responseId", e.target.value)}
          >
            <option value="">결과 선택</option>
            {responseOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title} · {new Date(Number(ade(o)?.at)).toLocaleTimeString()}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {["test", "report", "assistant"].includes(which) ? (
        <>
          <label>
            포함할 문구
            <input
              value={rawParams.contains}
              onChange={(e) => field("contains", e.target.value)}
            />
          </label>
          {which === "test" ? (
            <div className="ade-row">
              {(["lower", "upper"] as const).map((k) => (
                <label key={k}>
                  {k === "lower" ? "하한" : "상한"}
                  <input
                    type="number"
                    value={rawParams[k]}
                    onChange={(e) => field(k, e.target.valueAsNumber)}
                  />
                </label>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {which === "export" ? (
        <Select
          name="출력 형식"
          choices={{ json: "JSON", csv: "CSV", md: "Markdown" }}
          value={rawParams.format}
          change={(v) => field("format", v)}
        />
      ) : null}
    </>
  );
  return (
    <>
      <Tabs labels={tabs} current={tab} select={set}>
        {tab === "graph" && !saved ? (
          <small className="ade-status">{operationNames[op]}</small>
        ) : null}
      </Tabs>
      <div className="ade-body">
        {tab === "graph" ? (
          <>
            {!saved ? (
              <fieldset disabled={!enabled || busy}>
                <div className="ade-row">
                  <Select
                    name="연결 흐름"
                    choices={recipes}
                    value={recipe}
                    change={(value) => {
                      preset(value);
                      select("");
                      field("responseId", "");
                    }}
                  />
                  <select
                    aria-label="원본 입력"
                    value={connected?.id ?? ""}
                    onChange={(e) => select(e.target.value)}
                  >
                    {!connected ? <option value="">입력 선택</option> : null}
                    {sources.map((o) => (
                      <option value={o.id} key={o.id}>
                        {o.title} · {o.kind}
                      </option>
                    ))}
                  </select>
                </div>
                {recipe === "manual" ? (
                  <Select
                    name="연결 관계"
                    choices={relations}
                    value={relation}
                    change={via}
                  />
                ) : (
                  <div className="ade-row">{parameters(recipe)}</div>
                )}
                <Guard
                  primary
                  disabled={!connected}
                  report={report}
                  run={() => {
                    if (!connected) return;
                    if (recipe === "manual") {
                      writable(session, object.id);
                      if (
                        incoming.some(
                          (e) =>
                            e.from === connected.id && e.relation === relation,
                        )
                      )
                        throw Error("중복 연결입니다.");
                      commit(session, [link(connected, object, relation)]);
                    } else
                      wireRecipe(
                        session,
                        object,
                        connected,
                        recipe,
                        options.parse(rawParams),
                      );
                    clear();
                    respond({});
                    replace({});
                    set("run");
                  }}
                >
                  연결 만들기
                </Guard>
                <details open={!!incoming.length}>
                  <summary>현재 단계</summary>
                  <div className="ade-row">
                    <Select
                      name="실행 연산"
                      value={op}
                      choices={operationNames}
                      change={(value) => {
                        configure(session, object.id, { op: value });
                        check(undefined);
                      }}
                    />
                    <Select
                      name="실행 조건"
                      value={rawParams.trigger}
                      choices={{
                        success: "선행 성공",
                        passed: "검증 통과",
                        nonempty: "결과 있음",
                      }}
                      change={(v) => field("trigger", v)}
                    />
                  </div>
                  <div className="ade-row">
                    {parameters(op)}
                    <Guard
                      report={report}
                      run={() => {
                        configure(session, object.id, {
                          config: options.parse(rawParams),
                        });
                        check(undefined);
                      }}
                    >
                      조건 적용
                    </Guard>
                  </div>
                </details>
                {incoming.map((e) => (
                  <div className="ade-row" key={e.id}>
                    <button onClick={() => revealObject(e.from)}>
                      {objects.find((o) => o.id === e.from)?.title}
                    </button>
                    <Select
                      name="관계"
                      choices={relations}
                      value={e.relation}
                      change={(value) => {
                        writable(session, e.id);
                        session.update(e.id, {
                          data: { relation: value },
                          title: relations[value],
                        });
                        check(undefined);
                      }}
                    />
                    <Guard
                      report={report}
                      run={() => {
                        writable(session, e.id);
                        session.remove([e.id]);
                        check(undefined);
                      }}
                    >
                      연결 해제
                    </Guard>
                  </div>
                ))}
              </fieldset>
            ) : (
              <pre>{JSON.stringify(data.definition, null, 2)}</pre>
            )}
          </>
        ) : tab === "function" ? (
          <>
            <div className="ade-row">
              {(
                [
                  ["시작", entry || sorted[0]?.id, start],
                  ["끝", exit || draft.program?.root, end],
                ] as const
              ).map(([label, value, update]) => (
                <label key={label}>
                  {label}
                  <select
                    value={value}
                    onChange={(e) => update(e.target.value)}
                  >
                    {sorted.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <input
              value={name}
              placeholder="함수 이름"
              aria-label="함수 이름"
              onChange={(e) => rename(e.target.value)}
              maxLength={160}
            />
            <Guard
              disabled={!enabled || !draft.program}
              report={report}
              primary
              run={() => {
                const p = actual(false);
                if (canonical(p) !== canonical(draft.program))
                  throw Error("저장 전에 변경된 흐름을 다시 확인하세요.");
                const id = saveFunction(
                  session,
                  object,
                  p,
                  entry || sorted[0].id,
                  exit || p.root,
                  name,
                );
                requestAnimationFrame(() => revealObject(id));
              }}
            >
              함수로 저장
            </Guard>
          </>
        ) : (
          <>
            {draft.error ? <p role="alert">{draft.error}</p> : null}
            <div className="ade-flow-path">
              {sorted.map((n, i) => {
                const id = n.op === "source" ? argument(n.id) : n.id;
                const label =
                  n.op === "source"
                    ? (index.get(id)?.title ?? "입력 없음")
                    : n.op === "agent"
                      ? "응답"
                      : operationNames[n.op];
                return (
                  <span key={n.id}>
                    {i > 0 ? <ChevronRight size={13} /> : null}
                    <button
                      disabled={!index.has(id)}
                      onClick={() => revealObject(id, true, true)}
                      title={n.label}
                      data-state={progress.find((p) => p.id === n.id)?.state}
                    >
                      {label}
                    </button>
                  </span>
                );
              })}
            </div>
            {saved || reviewers.length
              ? sorted
                  .filter((n) => n.op === "source")
                  .map((n) => {
                    const sheet = draft.program?.wires.some(
                      (w) =>
                        w.from === n.id &&
                        passesInput(w) &&
                        sorted.some(
                          (s) =>
                            s.id === w.to &&
                            ["formula", "analyze"].includes(s.op),
                        ),
                    );
                    const choices = available.filter(
                      (o) => !sheet || tabular(o),
                    );
                    return (
                      <label key={n.id}>
                        {sorted.filter((s) => s.op === "source").length > 1
                          ? n.label
                          : null}
                        <select
                          aria-label={saved ? "함수 입력" : "실행 입력"}
                          disabled={busy}
                          value={argument(n.id)}
                          onChange={(e) => {
                            replace({ ...bindings, [n.id]: e.target.value });
                            respond(
                              Object.fromEntries(
                                reviewers.map((n) => [n.id, ""]),
                              ),
                            );
                            clear();
                          }}
                        >
                          {!choices.some((o) => o.id === argument(n.id)) ? (
                            <option value={argument(n.id)}>입력 선택</option>
                          ) : null}
                          {choices.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })
              : null}
            {reviewers.map((n) => (
              <div key={n.id} className="ade-row ade-flow-approval">
                <label>
                  {reviewers.length > 1 ? n.label : null}
                  <select
                    disabled={busy}
                    aria-label="검토한 분석"
                    value={responses[n.id] ?? n.params.responseId}
                    onChange={(e) => {
                      respond({ ...responses, [n.id]: e.target.value });
                      clear();
                    }}
                  >
                    <option value="">검토한 응답 선택</option>
                    {responseOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title} ·{" "}
                        {new Date(Number(ade(o)?.at)).toLocaleTimeString()}
                      </option>
                    ))}
                  </select>
                </label>
                {needsRequest(n.id) ? (
                  <Guard
                    disabled={!enabled || busy}
                    report={report}
                    run={async () => {
                      const agent = await prepareAnalyst(
                        session,
                        object,
                        actual,
                        n.id,
                        bindings,
                      );
                      requestAnimationFrame(() =>
                        revealObject(agent.id, true, true),
                      );
                    }}
                  >
                    분석 요청 준비 <ArrowUpRight size={14} />
                  </Guard>
                ) : null}
              </div>
            ))}
            {preview ? (
              <details className="ade-flow-review">
                <summary title={preview.hash}>
                  입력 {Object.keys(preview.inputs).length}개
                  {Object.keys(preview.approvals).length
                    ? " · 응답 " + Object.keys(preview.approvals).length + "개"
                    : ""}
                </summary>
                {Object.entries(preview.inputs).map(([key, i]) => (
                  <pre key={key}>{content(i.value).slice(0, 8000)}</pre>
                ))}
                {Object.entries(preview.approvals).map(([key, i]) => (
                  <pre key={key}>{i.text.slice(0, 8000)}</pre>
                ))}
                <details>
                  <summary>실행 계획 원문</summary>
                  <pre>{JSON.stringify(preview, null, 2)}</pre>
                </details>
              </details>
            ) : null}
            {preview?.program.nodes.some((n) => n.op === "build") ? (
              <p>
                연결된 TypeScript를 QuickJS에서 실행하고 main의 반환값을
                검사합니다.
              </p>
            ) : null}
            <div className="ade-row ade-flow-actions">
              {busy ? (
                <button onClick={() => task.current?.abort()}>
                  <Square size={14} />
                  중단
                </button>
              ) : (
                <>
                  {preview ? (
                    <button
                      className="ade-primary"
                      disabled={!enabled}
                      onClick={() => void execute(repeat)}
                    >
                      {repeat ? (
                        <>
                          <RotateCcw size={14} />
                          다시 실행
                        </>
                      ) : (
                        <>
                          <Play size={14} />
                          실행
                        </>
                      )}
                    </button>
                  ) : null}
                  <Guard
                    title="입력 검토"
                    primary={!preview}
                    disabled={
                      !enabled ||
                      !draft.program ||
                      reviewers.some(
                        (n) => !(responses[n.id] ?? n.params.responseId),
                      )
                    }
                    report={report}
                    run={async () => {
                      check(undefined);
                      check(
                        await review(
                          actual(),
                          session.snapshot().objects,
                          session.canvasId,
                          bindings,
                        ),
                      );
                      result(undefined);
                      trace([]);
                    }}
                  >
                    <FileSearch size={15} />
                    {preview ? (
                      <span className="flow-a11y">입력 검토</span>
                    ) : (
                      "입력 검토"
                    )}
                  </Guard>
                </>
              )}
              {prior ? (
                <button
                  title="실행 이력"
                  aria-label="실행 이력"
                  onClick={() => revealObject(prior.id, true, true)}
                >
                  <History size={16} />
                </button>
              ) : null}
            </div>
            {output?.output ? <Result value={output.output} /> : null}
            {progress.length ? (
              passed ? (
                <details>
                  <summary>{progress.length}단계 통과</summary>
                  <Trace steps={progress} />
                </details>
              ) : (
                <Trace steps={progress} />
              )
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
