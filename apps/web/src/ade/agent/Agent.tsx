import { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  Pause,
  Play,
  Square,
  ExternalLink,
  ClipboardCopy,
  Check,
  GitFork,
  MessageSquarePlus,
} from "lucide-react";
import { readLocal, scopedLocalKey, writeLocal, type Canvas } from "../../api";
import { revealObject } from "../../objectSearch";
import { referenceIndex } from "../access";
import {
  ade,
  assertExecution,
  canonical,
  checkSize,
  commit,
  configure,
  current,
  download,
  edges,
  errorText,
} from "../model";
import type { SurfaceProps } from "../types";
import {
  candidates,
  prepare,
  receipt,
  scopes,
  selectedInputs,
  type Scope,
  type Direction,
  type Rights,
  type Request,
  type ProjectSource,
  type Settings,
  type Run,
} from "./context";
import { loadSource, projectCanvases, readForRelease } from "./sources";
import { runs, transition, attach } from "./run";
import { checkedComparison, type Batch } from "./parallel";
import { ParallelPlan, Results } from "./ComparisonView";
import Permissions from "./Permissions";
import Review from "./Review";
import { illustrate, confirmImages } from "./illustrations";
import { captions } from "../captions";
import { sessionLink } from "./sessionLink";
import "./agent.css";

const states = {
  waiting: "외부 응답 대기",
  paused: "수신 일시정지",
  stopped: "중단",
  complete: "결과 연결됨",
  failed: "실패",
};
function title(run: Run, now: number) {
  return ["paused", "waiting"].includes(run.state) && now >= run.expires
    ? "기한 만료"
    : states[run.state];
}
export default function Agent({
  session,
  object,
  data,
  objects,
  projectId,
  readOnly,
  report,
  active,
  editing,
}: SurfaceProps) {
  const canvas = session.canvasId,
    agent = object.id,
    actor = session.auth.user.id;
  const canRun =
    !readOnly &&
    (session.personal || session.snapshot().connection === "online");
  const [scope, setScope] = useState<Scope>("selection");
  const [anchors, setAnchors] = useState<string[]>(() =>
    edges([...referenceIndex(objects).values()])
      .filter(
        (e) => e.to === agent && ["input", "reference"].includes(e.relation),
      )
      .map((e) => e.from),
  );
  const [direction, setDirection] = useState<Direction>("both"),
    [depth, setDepth] = useState(1);
  const [grants, setGrants] = useState(new Map<string, Rights>()),
    [preview, setPreview] = useState<Request>();
  const bound = useRef("");
  const [parallel, compare] = useState(false);
  const [pending, setPending] = useState(false),
    [raw, setRaw] = useState("");
  const [other, setOther] = useState<ProjectSource[]>([]),
    [list, setList] = useState<Canvas[]>([]);
  const [now, setNow] = useState(Date.now);
  const [step, setStep] = useState<"inputs" | "settings" | "runs">("inputs");
  const [selected, setSelected] = useState("");
  const [url, setUrl] = useState(() =>
    readLocal<string>(
      scopedLocalKey("ade-session", session.auth, canvas, agent),
      "",
    ),
  );
  const link = sessionLink(url);
  const options = { canvas, scope, anchors, depth, direction };
  const settings: Settings = {
    role: String(data.role ?? "검토자"),
    goal: String(data.goal ?? object.text),
    criteria: String(
      data.criteria ?? "선택한 자료에 근거해 결과와 미확인 항목을 구분한다.",
    ),
    instructions: String(data.instructions ?? ""),
    model: String(data.model ?? "외부 채팅"),
    skills: String(data.skills ?? ""),
    memory: String(data.memory ?? ""),
    minutes: Number(data.minutes ?? 30),
    budget: Number(data.budget ?? 0),
  };
  const sources = [{ canvas, objects }, ...other];
  const titles = useMemo(
    () =>
      new Map(
        [{ canvas, objects }, ...other].map((s) => [
          s.canvas,
          captions(s.objects),
        ]),
      ),
    [objects, other, canvas],
  );
  const caption = (page: string, id: string, fallback: string) =>
    (page === canvas
      ? ""
      : (list.find((c) => c.id === page)?.title ?? "다른 캔버스") + " / ") +
    (titles.get(page)?.get(id) ?? fallback);
  const rows = useMemo(
    () =>
      candidates([{ canvas, objects }, ...other], {
        canvas,
        scope,
        anchors,
        direction,
        depth,
      }).filter((r) => r.object.id !== agent),
    [objects, other, canvas, scope, anchors, direction, depth, agent],
  );
  const allRuns = Object.values(runs(data)).sort(
    (a, b) => b.started - a.started,
  );
  const run = allRuns.find((r) => r.id === selected) ?? allRuns[0];
  const live = useRef(false);
  const epoch = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const jobsTab = useRef<HTMLButtonElement>(null);
  const submitted = useRef("");
  useEffect(() => {
    if (step !== "runs" || !selected || submitted.current !== selected) return;
    submitted.current = "";
    if (active && editing) {
      panel.current?.scrollTo(0, 0);
      jobsTab.current?.focus({ preventScroll: true });
    }
  }, [step, selected, active, editing]);
  useEffect(() => {
    live.current = active && editing && canRun;
    if (!live.current) {
      setPreview(undefined);
      setGrants(new Map());
      setOther([]);
      setList([]);
      setRaw("");
    }
    return () => {
      live.current = false;
      epoch.current++;
    };
  }, [active, editing, canRun, session, agent]);
  useEffect(() => {
    if (
      !active ||
      !editing ||
      !run ||
      !["waiting", "paused"].includes(run.state)
    )
      return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, editing, run?.id, run?.state]);
  useEffect(() => {
    if (scope !== "project" || !active || !editing || !projectId || !canRun)
      return;
    let abandoned = false;
    projectCanvases(session, projectId)
      .then((items) => {
        if (!abandoned) setList(items);
      })
      .catch((e) => {
        if (!abandoned) report(errorText(e));
      });
    return () => {
      abandoned = true;
    };
  }, [scope, session, projectId, active, editing, canRun, report]);
  function reset() {
    compare(false);
    setPreview(undefined);
    setGrants(new Map());
    epoch.current++;
  }
  function update(key: keyof Settings, value: string | number) {
    setPreview(undefined);
    epoch.current++;
    configure(session, agent, { [key]: value });
  }
  async function attempt(fn: () => Promise<void> | void) {
    if (pending) return;
    report("");
    setPending(true);
    try {
      await fn();
    } catch (e) {
      report(errorText(e));
    } finally {
      setPending(false);
    }
  }
  function grant(key: string, name: keyof Rights, value: boolean) {
    setPreview(undefined);
    const next = new Map(grants);
    const r = {
      read: false,
      send: false,
      write: false,
      execute: false,
      ...next.get(key),
      [name]: value,
    };
    if (!r.read) r.send = r.write = r.execute = r.picture = false;
    if (!r.send) r.write = r.execute = r.picture = false;
    epoch.current++;
    next.set(key, r);
    setGrants(next);
  }
  async function build() {
    assertExecution(session, agent);
    const start = epoch.current;
    const reviewed = await prepare(
      agent,
      options,
      settings,
      selectedInputs(sources, options, grants),
    );
    if (!panel.current || !live.current || start !== epoch.current) return;
    await illustrate(session, reviewed, grants, panel.current);
    if (live.current && start === epoch.current) {
      compare(false);
      bound.current = canonical(settings);
      setPreview(reviewed);
    }
  }
  async function release(copy: boolean, batch?: Batch) {
    if (!preview) return;
    const start = epoch.current;
    const packets = batch?.requests ?? [preview];
    const receipts = Object.fromEntries(
      await Promise.all(
        packets.map(async (p) => [p.id, await receipt(p, actor)] as const),
      ),
    );
    const received = receipts[packets[0].id];
    const [saved, ...extra] = await Promise.all([
      readForRelease(session),
      ...other.map((o) => loadSource(session, projectId!, o.canvas)),
    ]);
    await confirmImages(session, preview, saved.objects);
    const savedAgent = referenceIndex(saved.objects).get(agent);
    if (
      !savedAgent ||
      savedAgent.data.locked ||
      canonical(ade(savedAgent)) !== canonical(data)
    )
      throw Error(
        "저장된 설정 또는 권한이 변경되었습니다. 동기화 후 다시 검토하세요.",
      );
    const committed = selectedInputs([saved, ...extra], options, grants);
    await confirmImages(session, preview);
    const liveAgent = assertExecution(session, agent);
    if (
      !live.current ||
      start !== epoch.current ||
      Date.now() >= received.expires ||
      bound.current !== canonical(settings) ||
      canonical(ade(liveAgent)) !== canonical(data)
    )
      throw Error("전달 기한 또는 설정이 변경되었습니다.");
    const actual = selectedInputs(
      [{ canvas, objects: session.snapshot().objects }, ...extra],
      options,
      grants,
    );
    const inputs = preview.inputs.map(({ digest: _, ...input }) => input);
    if (
      canonical(committed) !== canonical(actual) ||
      canonical({ inputs, edges: preview.edges }) !== canonical(actual)
    ) {
      reset();
      throw Error("검토한 입력이 변경되었습니다. 다시 선택하세요.");
    }
    const next = { ...runs(data), ...receipts };
    checkSize({ ...object.data, ade: { ...data, runs: next } });
    const file = canonical(batch ?? preview);
    if (!batch) checkSize(file);
    if (copy) await navigator.clipboard.writeText(file);
    else download("ade-" + (batch?.id ?? preview.id) + ".json", file);
    assertExecution(session, agent);
    commit(session, [], () => configure(session, agent, { runs: receipts }));
    submitted.current = received.id;
    setSelected(received.id);
    setStep("runs");
    setNow(Date.now());
    reset();
    setOther([]);
  }
  const updateState = (state: Run["state"]) =>
    attempt(() => transition(session, agent, run.id, state));
  const inputCount = Array.from(grants.values()).filter(
    (g) => g.read && g.send,
  ).length;
  const comparison = run && checkedComparison(run);
  const assigned =
    run && run.actor === actor && run.agent === agent && run.canvas === canvas;
  return (
    <>
      <div className="ade-tabs">
        <button
          aria-pressed={step === "inputs"}
          onClick={() => setStep("inputs")}
        >
          입력 {inputCount}
        </button>
        <button
          aria-pressed={step === "settings"}
          onClick={() => setStep("settings")}
        >
          역할 · 한도
        </button>
        <button
          ref={jobsTab}
          aria-pressed={step === "runs"}
          onClick={() => setStep("runs")}
        >
          작업 {allRuns.length}
        </button>
        {run ? <span className="ade-status">{title(run, now)}</span> : null}
      </div>
      <div className="ade-body ade-agent" ref={panel}>
        {step === "settings" ? (
          <>
            <fieldset disabled={readOnly} className="ade-form">
              {(
                [
                  ["role", "역할"],
                  ["model", "모델 · 외부 도구"],
                  ["goal", "목표"],
                  ["criteria", "완료 조건"],
                  ["instructions", "지침"],
                  ["skills", "스킬"],
                  ["memory", "공유 메모리"],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  {["goal", "criteria", "instructions", "memory"].includes(
                    key,
                  ) ? (
                    <textarea
                      maxLength={4000}
                      rows={2}
                      value={settings[key]}
                      onChange={(e) => update(key, e.target.value)}
                    />
                  ) : (
                    <input
                      maxLength={200}
                      value={settings[key]}
                      onChange={(e) => update(key, e.target.value)}
                    />
                  )}
                </label>
              ))}
              <div className="ade-row">
                <label>
                  유효 시간(분)
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    value={settings.minutes}
                    onChange={(e) => update("minutes", Number(e.target.value))}
                  />
                </label>
                <label>
                  비용 한도(USD)
                  <input
                    type="number"
                    min="0"
                    step=".01"
                    value={settings.budget}
                    onChange={(e) => update("budget", Number(e.target.value))}
                  />
                </label>
              </div>
            </fieldset>
            <label>
              이 기기의 외부 세션 주소
              <input
                type="url"
                placeholder="https://"
                maxLength={2048}
                autoComplete="off"
                value={url}
                aria-invalid={!!url && !link}
                onChange={(e) => {
                  setUrl(e.target.value);
                  writeLocal(
                    scopedLocalKey("ade-session", session.auth, canvas, agent),
                    sessionLink(e.target.value) ?? "",
                  );
                }}
              />
            </label>
            {link ? (
              <a href={link} target="_blank" rel="noreferrer noopener">
                외부 세션 열기 <ExternalLink size={13} />
              </a>
            ) : url ? (
              <small role="alert">
                로그인 정보가 없는 HTTPS 주소 또는 로컬 주소를 입력하세요.
              </small>
            ) : null}
            <p>
              외부 채팅의 진행률·요금은 직접 측정할 수 없습니다. 외부 도구의
              실행과 결제 한도는 해당 도구에서 제어하세요.
            </p>
          </>
        ) : step === "runs" ? (
          <>
            {run ? (
              <>
                <select
                  aria-label="작업 이력"
                  value={run.id}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setRaw("");
                  }}
                >
                  {allRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {new Date(r.started).toLocaleString()} ·{" "}
                      {checkedComparison(r)?.name ?? r.model} · {title(r, now)}
                    </option>
                  ))}
                </select>
                <strong>{run.goal}</strong>
                {comparison ? (
                  <Results
                    key={comparison.id}
                    {...{ session, objects, report, active }}
                    enabled={canRun}
                    selected={run}
                    all={allRuns}
                  />
                ) : null}
                <p>
                  {run.model} · {scopes[run.scope]} · 입력 {run.inputs.length} ·
                  출력 {run.output ? 1 : 0}
                </p>
                <div className="ade-row">
                  {run.inputs.map((i) =>
                    i.canvas === canvas ? (
                      <button key={i.id} onClick={() => revealObject(i.id)}>
                        {caption(canvas, i.id, "원본 없음")}
                      </button>
                    ) : (
                      <span key={i.canvas + i.id}>
                        다른 캔버스 · {i.digest.slice(0, 8)}
                      </span>
                    ),
                  )}
                </div>
                {run.output ? (
                  <div className="ade-row">
                    <button
                      onClick={() => revealObject(run.output!, true, true)}
                    >
                      결과 열기
                    </button>
                    {run.state === "complete" && canRun ? (
                      <button
                        onClick={() => {
                          reset();
                          setOther([]);
                          setScope("selection");
                          setAnchors([run.output!]);
                          setStep("inputs");
                          requestAnimationFrame(() =>
                            panel.current
                              ?.querySelector("textarea")
                              ?.focus({ preventScroll: true }),
                          );
                        }}
                      >
                        <MessageSquarePlus size={14} />
                        이어서 요청
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {assigned && ["waiting", "paused"].includes(run.state) ? (
                  <>
                    <div className="ade-row">
                      <button
                        disabled={!canRun || run.expires <= now}
                        onClick={() =>
                          updateState(
                            run.state === "waiting" ? "paused" : "waiting",
                          )
                        }
                      >
                        {run.state === "waiting" ? (
                          <Pause size={14} />
                        ) : (
                          <Play size={14} />
                        )}
                        {run.state === "waiting"
                          ? "수신 일시정지"
                          : "수신 재개"}
                      </button>
                      <button
                        disabled={readOnly}
                        onClick={() => updateState("stopped")}
                      >
                        <Square size={14} />
                        수신 중단
                      </button>
                    </div>
                    <small>
                      받은 요청 파일과 외부 도구 실행은 회수되지 않습니다. 수신
                      기한 {new Date(run.expires).toLocaleTimeString()}
                    </small>
                    <details>
                      <summary>개별 응답</summary>
                      <label>
                        응답 JSON
                        <textarea
                          rows={3}
                          value={raw}
                          onChange={(e) => setRaw(e.target.value)}
                        />
                      </label>
                      <input
                        aria-label="응답 파일"
                        type="file"
                        accept=".json"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f)
                            void attempt(async () => {
                              if (f.size > 1000000)
                                throw Error("응답 파일이 큽니다.");
                              setRaw(await f.text());
                            });
                        }}
                      />
                      <button
                        className="ade-primary"
                        disabled={
                          pending ||
                          !canRun ||
                          run.state !== "waiting" ||
                          run.expires <= now ||
                          !raw
                        }
                        onClick={() =>
                          attempt(async () => {
                            await attach(session, agent, run.id, raw);
                            setRaw("");
                          })
                        }
                      >
                        <Check size={15} />
                        검토한 결과 연결
                      </button>
                    </details>
                  </>
                ) : null}
              </>
            ) : (
              <p>전달한 작업이 없습니다.</p>
            )}
          </>
        ) : preview && parallel ? (
          <ParallelPlan
            packet={preview}
            caption={caption}
            pending={pending || !canRun}
            back={() => {
              report("");
              compare(false);
            }}
            send={(batch) => void attempt(() => release(false, batch))}
          />
        ) : preview ? (
          <>
            <Review packet={preview} caption={caption} />
            <div className="ade-row agent-actions">
              <button onClick={() => setPreview(undefined)}>돌아가기</button>
              {!preview.inputs.some((row) => row.write || row.execute) ? (
                <button
                  disabled={pending || !canRun}
                  onClick={() => {
                    compare(true);
                    panel.current?.scrollTo(0, 0);
                  }}
                  title="대안 비교"
                  aria-label="대안 비교"
                >
                  <GitFork size={15} />
                </button>
              ) : null}
              <button
                disabled={pending || !canRun}
                onClick={() => attempt(() => release(true))}
                title="복사"
                aria-label="복사"
              >
                <ClipboardCopy size={15} />
              </button>
              <button
                className="ade-primary"
                disabled={pending || !canRun}
                onClick={() => attempt(() => release(false))}
              >
                <Download size={14} />
                요청 파일
              </button>
            </div>
          </>
        ) : (
          <>
            <textarea
              data-ade-autofocus
              aria-label="목표"
              placeholder="어떤 결과가 필요한가요?"
              rows={2}
              disabled={readOnly}
              maxLength={4000}
              value={settings.goal}
              onChange={(e) => update("goal", e.target.value)}
            />
            <div className="ade-row">
              <select
                aria-label="문맥 범위"
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value as Scope);
                  reset();
                  setOther([]);
                }}
              >
                {Object.entries(scopes).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value}
                  </option>
                ))}
              </select>
              {scope === "connected" ? (
                <>
                  <select
                    aria-label="추적 방향"
                    value={direction}
                    onChange={(e) => {
                      reset();
                      setDirection(e.target.value as Direction);
                    }}
                  >
                    <option value="both">양방향</option>
                    <option value="up">상류</option>
                    <option value="down">하류</option>
                  </select>
                  <input
                    aria-label="탐색 깊이"
                    type="number"
                    min={1}
                    max={16}
                    value={depth}
                    onChange={(e) => {
                      reset();
                      setDepth(Number(e.target.value));
                    }}
                  />
                </>
              ) : null}
            </div>
            {scope === "project" ? (
              <div className="ade-row">
                {list.map((c) => (
                  <button
                    key={c.id}
                    aria-pressed={other.some((o) => o.canvas === c.id)}
                    disabled={pending || !canRun}
                    onClick={() =>
                      attempt(async () => {
                        reset();
                        const rest = other.filter((o) => o.canvas !== c.id);
                        if (other.length !== rest.length) {
                          setOther(rest);
                          return;
                        }
                        const start = epoch.current;
                        const extra = await loadSource(
                          session,
                          projectId!,
                          c.id,
                        );
                        if (live.current && start === epoch.current)
                          setOther([...other, extra]);
                      })
                    }
                  >
                    {c.title}
                  </button>
                ))}
              </div>
            ) : null}
            <Permissions
              key={scope}
              {...{
                rows,
                objects,
                canvas,
                agent,
                scope,
                list,
                anchors,
                grants,
                canRun,
                grant,
                caption,
              }}
              change={(ids) => {
                reset();
                setAnchors(ids);
              }}
            />
            <button
              className="ade-primary agent-review"
              disabled={
                pending || !canRun || !inputCount || !settings.goal.trim()
              }
              onClick={() => attempt(build)}
            >
              <Eye size={15} />
              전달 내용 검토
            </button>
          </>
        )}
      </div>
    </>
  );
}
