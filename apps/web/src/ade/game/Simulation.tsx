import { versions, referenceIndex, compareVersions } from "../versions";
import { useOutdated } from "../freshness";
import { approvedResult } from "../agent/output";
import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Square, ArrowUpRight } from "lucide-react";
import { revealObject } from "../../objectSearch";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  configure,
  current,
  edges,
  errorText,
  link,
  record,
  sha256,
} from "../model";
import type { SurfaceProps } from "../types";
import { Select, Tabs } from "../widgets";
import { buildGame, sourceFor, versionOf } from "./binding";
import { bounds, sides, stats, type Balance } from "./garden";
import { experiment, runArms, summary, type Variant } from "./experiment";
import { Review } from "./TrialReview";
import { comparisonLabels, propose, proposals, readPlan } from "./proposals";
import { trialPlan, initialTrialPlan } from "./trialPlan";
import "./simulation.css";

export default function Simulation(props: SurfaceProps) {
  const {
    object: sim,
    objects,
    session,
    data,
    editing,
    readOnly,
    report,
  } = props;
  const games = objects.filter((o) => ade(o)?.tool === "game");
  const game = games.find((o) => o.id === data.targetId);
  const input = useMemo(() => {
    try {
      return {
        source: sourceFor(objects, game),
        plan: trialPlan(data.trialPlan),
      };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [game, objects, data.trialPlan]);
  const source = input.source;
  const plan = input.plan ?? initialTrialPlan();
  const planKey = canonical(data.trialPlan ?? null);
  const [count, rounds] = useState(plan.count);
  const [lower, low] = useState(plan.lower),
    [upper, high] = useState(plan.upper);
  const [progress, setProgress] = useState<number[]>([]),
    [running, setRunning] = useState(false);
  const [plans, setPlans] = useState<Variant[]>(),
    [selected, show] = useState("");
  const [tab, go] = useState<"run" | "results">("run");
  const [proposal, pick] = useState("");
  const [automatic, agent] = useState<keyof typeof comparisonLabels>("domain");
  const job = useRef<AbortController | null>(null),
    mounted = useRef(true);
  const allowed =
    !readOnly &&
    (session.personal || session.snapshot().connection === "online");
  const saved = objects
    .filter((o) => ade(o)?.kind === "trials" && ade(o)?.sourceId === sim.id)
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const item = saved.find((o) => o.id === selected) ?? saved[0];
  const result = useMemo(() => {
    if (!item) return {};
    try {
      return { exp: experiment(ade(item)?.experiment) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [item?.id, JSON.stringify(ade(item)?.experiment)]);
  const received = useMemo(
    () =>
      automatic === "agent"
        ? [...referenceIndex(objects).values()].flatMap((o) => {
            const row = ade(o);
            if (
              row?.tool !== "record" ||
              !row.runId ||
              row.status !== "complete"
            )
              return [];
            const plan = readPlan(o.text);
            return plan ? [{ object: o, plan }] : [];
          })
        : [],
    [objects, automatic],
  );
  const selectedPlan = received.find((r) => r.object.id === proposal);
  const brief =
    selectedPlan && !Array.isArray(selectedPlan.plan)
      ? selectedPlan.plan
      : undefined;
  const n = brief?.count ?? count;
  const stale = useOutdated(objects, selectedPlan?.object);
  const original = source ? versionOf(source) : "";
  useEffect(() => setPlans(undefined), [game?.id, original, planKey]);
  useEffect(() => {
    rounds(plan.count);
    low(plan.lower);
    high(plan.upper);
  }, [planKey]);
  const preview = useMemo(() => {
    if (!source) return { arms: [] };
    if (automatic !== "agent") {
      try {
        return {
          arms: plans ?? propose(automatic, source.binding.balance, plan),
        };
      } catch (error) {
        return { arms: [], error: errorText(error) };
      }
    }
    if (!selectedPlan)
      return {
        arms: [],
        error: proposal ? "제안이 변경되었거나 접근할 수 없습니다." : undefined,
      };
    if (!stale) return { arms: [] };
    if (stale.length)
      return {
        arms: [],
        error: "제안을 만든 뒤 원본이 바뀌었습니다. 새 입력으로 요청하세요.",
      };
    try {
      return {
        arms: proposals(selectedPlan.plan, source.binding.balance, source.seed),
      };
    } catch (error) {
      return { arms: [], error: errorText(error) };
    }
  }, [automatic, source, stale, selectedPlan, proposal, plans, planKey]);
  const arms = preview.arms;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      job.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!allowed) job.current?.abort();
  }, [allowed]);
  function edit(index: number, key: keyof Balance["keeper"], value: number) {
    const next = structuredClone(arms);
    next[index].balance.keeper[key] = value;
    setPlans(next);
  }
  async function run(multi: boolean) {
    if (
      !game ||
      !source ||
      running ||
      job.current ||
      (multi && arms.length !== 3)
    )
      return;
    const controller = new AbortController();
    const signal = controller.signal;
    const condition = versionOf(source);
    const variants = multi ? arms : [];
    const counts = Array(1 + variants.length).fill(0) as number[];
    job.current = controller;
    setRunning(true);
    setProgress([...counts]);
    report("");
    const start = Date.now();
    const progress = (i: number, count: number) => {
      counts[i] = count;
      if (mounted.current) setProgress([...counts]);
    };
    try {
      assertExecution(session, sim.id);
      assertExecution(session, game.id);
      if (
        !Number.isInteger(n) ||
        n < 1 ||
        n > 100000 ||
        !Number.isFinite(lower) ||
        !Number.isFinite(upper) ||
        lower < 0 ||
        upper > 100 ||
        lower > upper
      )
        throw Error("1~100,000회와 목표 승률 범위를 확인하세요.");
      const extra =
        multi && automatic === "agent" ? selectedPlan?.object : undefined;
      const approved = extra ? await approvedResult(session, extra) : undefined;
      if (multi && automatic === "agent" && !approved)
        throw Error("실험에 사용할 제안을 다시 선택하세요.");
      const original = [
        game,
        source.table,
        ...(source.entry ? [source.entry] : []),
        ...(extra ? [extra] : []),
      ];
      const sourceVersions = await versions(original);
      signal.throwIfAborted();
      const build = await buildGame(source, signal);
      const runs = await runArms(build.settings, n, variants, signal, progress);
      const hash = await sha256(condition);
      const index = referenceIndex(session.snapshot().objects);
      if ((await compareVersions(index, sourceVersions)).length)
        throw Error("실험 중 원본이 변경되었습니다. 새 조건으로 실행하세요.");
      approved?.check();
      if (signal.aborted) throw new DOMException("실험 중단", "AbortError");
      const live = assertExecution(session, sim.id);
      const target = assertExecution(session, game.id);
      if (
        ade(live)?.targetId !== target.id ||
        canonical(ade(live)?.trialPlan ?? null) !== planKey ||
        versionOf(sourceFor(session.snapshot().objects, target)) !== condition
      )
        throw Error("실험 중 연결 또는 조건이 변경되었습니다.");
      const value = experiment({
        gameId: game.id,
        binding: source.binding,
        entryId: source.entry?.id ?? "",
        source: source.source,
        sourceVersion: hash,
        compiler: build.artifact,
        arms: runs,
        lower: lower / 100,
        upper: upper / 100,
        mode: "nearest-light/1",
        actor: session.auth.user.id,
        at: start,
      });
      const refs = original.filter((o) => session.objects.has(o.id));
      const items = record(
        session,
        live,
        "전투 · " + n.toLocaleString() + " × " + runs.length,
        summary(value),
        {
          kind: "trials",
          sourceVersions,
          experiment: value,
          status: "complete",
          ...(approved ? { proposal: approved.receipt } : {}),
          author: multi ? comparisonLabels[automatic] : "기준",
          duration: Date.now() - start,
        },
        refs,
      );
      items[0].width = 650;
      items[0].height = 578;
      commit(session, items);
      show(items[0].id);
      go("results");
    } catch (e) {
      const error = errorText(e);
      if (!signal.aborted) report(error);
      if (mounted.current && session.editable && session.objects.has(sim.id)) {
        try {
          const status = signal.aborted ? "cancelled" : "failed";
          const live = assertExecution(session, sim.id);
          commit(
            session,
            record(
              session,
              live,
              status === "cancelled" ? "전투 실험 중단" : "전투 실험 실패",
              error.slice(0, 1500),
              {
                kind: "trial-error",
                status,
                n,
                counts,
                variants,
                seed: source.seed,
                conditions: JSON.parse(condition),
                actor: session.auth.user.id,
                started: start,
              },
              [game],
            ),
          );
        } catch {
          /* Revoked access also prevents writing error records. */
        }
      }
    } finally {
      if (mounted.current) {
        setRunning(false);
        setProgress([]);
      }
      job.current = null;
    }
  }
  function bind(id: string) {
    try {
      const live = assertExecution(session, sim.id),
        target = current(session, id);
      const added = edges(objects).some(
        (e) =>
          e.from === target.id && e.to === sim.id && e.relation === "validate",
      )
        ? []
        : [link(target, live, "validate")];
      commit(session, added, () =>
        configure(session, sim.id, {
          targetId: id,
          sourceId: ade(target)?.sourceId,
        }),
      );
      setPlans(undefined);
      pick("");
    } catch (e) {
      report(errorText(e));
    }
  }
  return (
    <>
      <Tabs
        labels={{ run: "조건", results: "비교 · 리플레이" }}
        current={tab}
        select={go}
      >
        {running ? (
          <button className="ade-status" onClick={() => job.current?.abort()}>
            <Square size={14} />
            중단
          </button>
        ) : (
          <small className="ade-status">{saved.length}개 실험</small>
        )}
      </Tabs>
      <div className="ade-body">
        {running ? (
          <>
            <progress
              aria-label="전투 진행률"
              max={Math.max(1, n * progress.length)}
              value={progress.reduce((sum, v) => sum + v, 0)}
            />
            <small>{progress.map((v) => v.toLocaleString()).join(" / ")}</small>
          </>
        ) : null}
        {tab === "run" ? (
          <fieldset disabled={!allowed || running}>
            <div className="ade-row">
              <label>
                프로젝트
                <select
                  value={game?.id ?? ""}
                  onChange={(e) => bind(e.target.value)}
                >
                  <option disabled value="">
                    게임
                  </option>
                  {games.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                횟수
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={n || ""}
                  readOnly={!!brief}
                  onChange={(e) => rounds(e.target.valueAsNumber)}
                />
              </label>
              <label>
                목표 하한 (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Number.isNaN(lower) ? "" : lower}
                  onChange={(e) => low(e.target.valueAsNumber)}
                />
              </label>
              <label>
                상한 (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Number.isNaN(upper) ? "" : upper}
                  onChange={(e) => high(e.target.valueAsNumber)}
                />
              </label>
            </div>
            {input.error ? <p role="alert">{input.error}</p> : null}
            {source ? (
              <>
                <div className="ade-row">
                  <small>
                    시드 {String(source.seed)} · 가까운 별빛 → 정화 · 최대 60 s
                  </small>
                  <button onClick={() => void run(false)}>
                    <Play size={14} />
                    기준만 실행
                  </button>
                </div>
                <div className="ade-row">
                  <Select
                    choices={comparisonLabels}
                    name="개선안 출처"
                    value={automatic}
                    change={(v) => {
                      agent(v);
                      setPlans(undefined);
                      pick("");
                    }}
                  />
                  {automatic === "agent" ? (
                    <select
                      aria-label="에이전트 제안"
                      value={proposal}
                      onChange={(e) => {
                        pick(e.target.value);
                        report("");
                      }}
                    >
                      <option disabled value="">
                        {received.length ? "제안 선택" : "일치하는 실험안 없음"}
                      </option>
                      {received.map(({ object: o }) => (
                        <option key={o.id} value={o.id}>
                          {o.title} ·{" "}
                          {new Date(Number(ade(o)?.at)).toLocaleTimeString()}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
                {preview.error ? <p role="alert">{preview.error}</p> : null}
                {automatic === "agent" && !received.length ? (
                  <details>
                    <summary>실험안 형식</summary>
                    <p>
                      시드 seed, 횟수 count, 세 가지 비교값 hp·atk·def를 담은
                      JSON 객체 또는 label과 balance를 담은 세 항목의 배열을
                      받습니다.
                    </p>
                  </details>
                ) : null}
                {brief?.reason ? <p>{brief.reason}</p> : null}
                {arms.length ? (
                  <>
                    <div className="ade-trial-editor">
                      <table>
                        <thead>
                          <tr>
                            <th>루미</th>
                            {stats.map((k) => (
                              <th key={k}>{k.toUpperCase()}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>기준</td>
                            {stats.map((k) => (
                              <td key={k}>
                                {source.binding.balance.keeper[k]}
                              </td>
                            ))}
                          </tr>
                          {arms.map((plan, i) => (
                            <tr key={i}>
                              <td>{plan.label}</td>
                              {stats.map((key) => {
                                const [min, max, step] = bounds[key],
                                  value = plan.balance.keeper[key];
                                return (
                                  <td
                                    key={key}
                                    data-diff={
                                      value !==
                                      source.binding.balance.keeper[key]
                                    }
                                  >
                                    {automatic !== "domain" ? (
                                      value
                                    ) : (
                                      <input
                                        type="number"
                                        aria-label={"ABC"[i] + " " + key}
                                        {...{ min, max, step }}
                                        value={
                                          Number.isFinite(value) ? value : ""
                                        }
                                        onChange={(e) =>
                                          edit(i, key, e.target.valueAsNumber)
                                        }
                                      />
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button
                      className="ade-primary"
                      onClick={() => void run(true)}
                    >
                      <Play size={14} />
                      기준 + 세 안 병렬 실행
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
          </fieldset>
        ) : item ? (
          <>
            <div className="ade-row">
              <select
                aria-label="실험 이력"
                value={item.id}
                onChange={(e) => show(e.target.value)}
              >
                {saved.map((o) => (
                  <option value={o.id} key={o.id}>
                    {o.title} · {new Date(Number(ade(o)?.at)).toLocaleString()}
                  </option>
                ))}
              </select>
              <button
                aria-label="기록 열기"
                onClick={() => revealObject(item.id)}
              >
                <ArrowUpRight size={14} />
              </button>
            </div>
            {result.exp ? (
              <Review
                key={item.id}
                props={props}
                item={item}
                exp={result.exp}
              />
            ) : (
              <p role="alert">{result.error}</p>
            )}
          </>
        ) : (
          <small>아직 실행되지 않음</small>
        )}
      </div>
    </>
  );
}
