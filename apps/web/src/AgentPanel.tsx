import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowRight,
  Check,
  CircleAlert,
  FileText,
  RefreshCw,
  Square,
} from "lucide-react";
import { api } from "./api";
import { desktopPersonalCall, hasDesktopPersonalStore } from "./personalStore";
import type { CanvasObject, DocumentSession } from "./document";
import { Dialog } from "./App";
import { METADATA_KINDS, isLibraryDefinition } from "./design";
import { ideAgentFileChoices } from "./canvasIdeAgentScope";
import { readIdeFile } from "./canvasIde";
import "./agent.css";
type Adapter = {
  id: string;
  label: string;
  model: string;
  device: string;
  transport: string;
  vision: boolean;
  reasoning: boolean;
  inputRate?: number;
  outputRate?: number;
};
type Skill = {
  id: string;
  name: string;
  body: string;
  digest: string;
  projectId?: string;
  owner: string;
};
type Operation = {
  type: string;
  id?: string;
  object?: CanvasObject;
  changes?: Record<string, unknown>;
  text?: string;
  index?: number;
  length?: number;
};
type Run = {
  id: string;
  canvasId: string;
  sessionId?: string;
  sessionName?: string;
  taskRole?: string;
  prompt: string;
  mode: string;
  reasoning?: string;
  status: string;
  baseline: string;
  adapter: Adapter;
  alternativeGroup?: string;
  createdAt: number;
  updatedAt: number;
  appliedGroups?: string[];
  context?: {
    objects: CanvasObject[];
    files: { name: string; text: string; sha256: string }[];
    images: { id: string; mime: string; sha256: string }[];
    skill?: Skill;
  };
  proposal?: {
    summary?: string;
    operations?: Operation[];
    errorCode?: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    events?: Record<string, unknown>[];
  };
};
type Preview = {
  revision: string;
  groups: string[];
  changes: { op: string; path: string; value?: unknown }[];
  command: { operations: Operation[] };
  previewHash: string;
};
type Scope = {
  revision: string;
  selectedIds: string[];
  editableIds: string[];
  objects: CanvasObject[];
  dependencies: { id: string; reason: string; editable: boolean }[];
  missingDependencies: { id: string; reason: string }[];
  assetRefs: string[];
  assets: {
    id?: string;
    ref: string;
    name?: string;
    mime?: string;
    bytes?: number;
    available: boolean;
  }[];
};
const dependencyNames: Record<string, string> = {
  "ide-source-file": "IDE 보기의 파일 정본 · 읽기 전용",
  "ide-project-source": "선택한 IDE 프로젝트의 파일 · 읽기 전용",
  "ide-project-metadata": "IDE entry·profile 정의",
  "ide-entry-source": "실행 entry의 HTML 정본 · 읽기 전용",
  "ide-lock": "IDE 의존성 lock · 읽기 전용",
  "selected-descendant": "선택 영역의 하위 오브젝트",
  "instance-source": "인스턴스 원본",
  "component-descendant": "컴포넌트 하위 정의",
  "library-metadata": "라이브러리 출처·고정 revision",
  "variable-binding": "변수 바인딩",
  "variable-alias": "변수 별칭",
  "scoped-font": "같은 범위의 폰트 정의",
  font: "사용 폰트",
  theme: "테마",
};
const statusNames: Record<string, string> = {
  queued: "장치 worker 대기",
  running: "선택한 모델 실행 중",
  review: "변경안 검토",
  partial: "선택한 일부 적용됨",
  applied: "적용됨",
  stopped: "중지됨",
  interrupted: "연결 중단 · 재실행 안 함",
  failed: "실패 · 모델 전환 안 함",
};
const errors: Record<string, string> = {
  MODEL_UNAVAILABLE: "선택한 모델에 연결할 수 없습니다.",
  MODEL_LIMIT: "선택한 제공자의 한도에 도달했습니다.",
  MODEL_TIMEOUT: "모델 실행 시간이 초과되었습니다.",
  MODEL_OUTPUT_LIMIT:
    "선택한 모델이 출력 한도 안에 JSON을 끝내지 못했습니다. 요청 범위·프로필 한도를 직접 검토하세요.",
  INVALID_PROPOSAL: "모델 결과가 명령 형식·구문 검사를 통과하지 못했습니다.",
  MODEL_FAILED: "선택한 모델이 요청을 완료하지 못했습니다.",
  LOCAL_PERMISSION: "장치의 명시적 실행 권한 또는 설정이 필요합니다.",
};
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const display = (v: unknown) =>
  v === undefined ? "없음" : typeof v === "string" ? v : JSON.stringify(v);
function groupId(operation: Operation) {
  return operation.object?.id ?? operation.id ?? "";
}
function estimatedCost(run: Run) {
  const usage = run.proposal?.usage,
    adapter = run.adapter;
  if (
    !usage ||
    adapter.inputRate == null ||
    adapter.outputRate == null ||
    usage.prompt_tokens == null ||
    usage.completion_tokens == null
  )
    return "외부 비용 미확인 · WorkAnything AI 중개료 없음";
  const cost =
    (usage.prompt_tokens * adapter.inputRate +
      usage.completion_tokens * adapter.outputRate) /
    1_000_000;
  return `입력 ${usage.prompt_tokens} · 출력 ${usage.completion_tokens} tokens / 개인 설정 요율 추정 $${cost.toFixed(6)} USD`;
}
export default function AgentPanel({
  session,
  selected,
  projectId,
  onClose,
}: {
  session: DocumentSession;
  selected: string[];
  projectId: string;
  onClose: () => void;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    token = session.auth.token;
  const [adapters, setAdapters] = useState<Adapter[]>([]),
    [skills, setSkills] = useState<Skill[]>([]),
    [runs, setRuns] = useState<Run[]>([]),
    [adapter, setAdapter] = useState(""),
    [comparison, setComparison] = useState(""),
    [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID()),
    [sessionName, setSessionName] = useState("새 캔버스 작업"),
    [taskRole, setTaskRole] = useState("작성자"),
    [comparisonRole, setComparisonRole] = useState("검토자"),
    [alternatives, setAlternatives] = useState<Run[]>([]),
    [prompt, setPrompt] = useState(""),
    [mode, setMode] = useState("edit"),
    [reasoning, setReasoning] = useState(""),
    [ids, setIds] = useState<string[]>(() => selected),
    [images, setImages] = useState(false),
    [scope, setScope] = useState<Scope | null>(null),
    [scopeSelection, setScopeSelection] = useState(""),
    [files, setFiles] = useState<{ name: string; text: string }[]>([]),
    [skillId, setSkillId] = useState(""),
    [skillName, setSkillName] = useState(""),
    [skillBody, setSkillBody] = useState(""),
    [projectSkill, setProjectSkill] = useState(false),
    [active, setActive] = useState<Run | null>(null),
    [groups, setGroups] = useState<string[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const live = useRef(true),
    activeId = active?.id;
  const model = adapters.find((a) => a.id === adapter),
    writable = session.editable,
    ready =
      writable &&
      (session.personal
        ? state.localReady && state.localStored && !state.localError
        : state.connection === "online") &&
      !state.pending;
  const chosen = state.objects.filter((o) => ids.includes(o.id));
  const ideFileChoices = ideAgentFileChoices(state.objects, ids);
  const selectionKey = chosen
    .map((o) => o.id)
    .sort()
    .join(",");
  const composeReady =
    ready &&
    scope?.revision === state.revision &&
    scopeSelection === selectionKey;
  const imageIds = images
    ? (scope?.assets ?? [])
        .filter(
          (asset) =>
            asset.available &&
            asset.id &&
            ["image/png", "image/jpeg", "image/webp"].includes(
              asset.mime ?? "",
            ),
        )
        .map((asset) => asset.id!)
    : [];
  useEffect(() => {
    let canceled = false;
    if (!ready) {
      return;
    }
    const timer = setTimeout(() => {
      void api<Scope>("/agents/context", token, "POST", {
        canvasId: session.canvasId,
        ids: selectionKey ? selectionKey.split(",") : [],
      })
        .then((value) => {
          if (!canceled) {
            setScope(value);
            setScopeSelection(selectionKey);
          }
        })
        .catch((e) => {
          if (!canceled) {
            setScope(null);
            setError(err(e));
          }
        });
    }, 150);
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [selectionKey, state.revision, ready, token, session.canvasId]);
  const load = useCallback(async () => {
    const [a, s, r] = await Promise.all([
      api<{ adapters: Adapter[] }>("/agents/adapters", token),
      api<{ skills: Skill[] }>(
        `/agents/skills?projectId=${encodeURIComponent(projectId)}`,
        token,
      ),
      api<{ runs: Run[] }>(
        `/agents/runs?canvasId=${encodeURIComponent(session.canvasId)}`,
        token,
      ),
    ]);
    if (!live.current) return;
    const direct = a.adapters.filter(
      (adapter) => adapter.transport !== "external",
    );
    setAdapters(direct);
    setSkills(s.skills);
    setRuns(r.runs);
    setAdapter((old) =>
      direct.some((a) => a.id === old) ? old : (direct[0]?.id ?? ""),
    );
  }, [token, projectId, session.canvasId]);
  useEffect(() => {
    live.current = true;
    let polling = false;
    const refresh = async () => {
      if (polling) return;
      polling = true;
      try {
        await load();
      } catch (e) {
        if (live.current) setError(err(e));
      } finally {
        polling = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 3000);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false,
      running = false;
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        const value = await api<Run>(
          `/agents/runs/${encodeURIComponent(activeId)}`,
          token,
        );
        if (!cancelled) {
          setActive(value);
          setRuns((old) =>
            old.map((run) =>
              run.id === value.id
                ? { ...run, status: value.status, updatedAt: value.updatedAt }
                : run,
            ),
          );
        }
      } catch (e) {
        if (!cancelled) setError(err(e));
      } finally {
        running = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeId, token]);
  const alternativeIds = runs
    .filter(
      (run) =>
        active?.alternativeGroup &&
        run.alternativeGroup === active.alternativeGroup,
    )
    .map((run) => run.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (!alternativeIds) {
      setAlternatives([]);
      return;
    }
    let canceled = false;
    void Promise.all(
      alternativeIds
        .split(",")
        .map((id) => api<Run>(`/agents/runs/${encodeURIComponent(id)}`, token)),
    )
      .then((values) => {
        if (!canceled) setAlternatives(values);
      })
      .catch(() => {
        if (!canceled) setAlternatives([]);
      });
    return () => {
      canceled = true;
    };
  }, [
    alternativeIds,
    token,
    runs.map((run) => `${run.id}:${run.status}`).join(","),
  ]);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      if (live.current) setError(err(e));
    } finally {
      if (live.current) setBusy(false);
    }
  }
  function choose(run: Run) {
    setActive(run);
    setGroups([]);
    setPreview(null);
    setConfirm(false);
  }
  async function create(compare: boolean) {
    await action(async () => {
      if (!composeReady || imageIds.length > 4)
        throw Error(
          "현재 전달 범위를 확인하세요. 이미지 원본은 4개까지 선택할 수 있습니다.",
        );
      if (!model) throw Error("먼저 이 장치의 모델을 연결하세요.");
      const group = compare ? crypto.randomUUID() : undefined,
        targets = compare ? [adapter, comparison] : [adapter];
      if (compare && (!comparison || comparison === adapter))
        throw Error("비교할 다른 모델을 선택하세요.");
      const created = await Promise.all(
        targets.map((adapterId, index) =>
          api<Run>("/agents/runs", token, "POST", {
            id: crypto.randomUUID(),
            canvasId: session.canvasId,
            adapterId,
            prompt,
            mode,
            reasoning: reasoning || undefined,
            ids: chosen.map((o) => o.id),
            imageIds,
            files,
            skillId: skillId || undefined,
            alternativeGroup: group,
            sessionId,
            sessionName: sessionName.trim() || "캔버스 작업",
            taskRole:
              (index === 1 ? comparisonRole : taskRole).trim() || "작업자",
          }),
        ),
      );
      choose(created[0]);
      await load();
      setNotice(
        "개인 작업을 저장했습니다. 이 장치에서 표시된 worker를 실행하면 선택한 모델에 한 번 전달합니다.",
      );
    });
  }
  async function getPreview() {
    if (!active) return;
    await action(async () => {
      const value = await api<Preview>(
        `/agents/runs/${active.id}/preview`,
        token,
        "POST",
        { groups },
      );
      setPreview(value);
      setConfirm(false);
    });
  }
  async function apply() {
    if (!active || !preview) return;
    await action(async () => {
      await api(`/agents/runs/${active.id}/apply`, token, "POST", {
        groups: preview.groups,
        expectedRevision: preview.revision,
        previewHash: preview.previewHash,
        idempotencyKey: crypto.randomUUID(),
        confirm,
      });
      if (session.personal) await session.refreshPersonal();
      setPreview(null);
      setConfirm(false);
      setGroups([]);
      setActive(await api<Run>(`/agents/runs/${active.id}`, token));
      await load();
      setNotice(
        session.personal
          ? "선택한 변경을 개인 문서에 적용했습니다. 이 기기에 저장되며 내 실행 취소에 포함됩니다."
          : "선택한 변경을 적용했습니다. 열려 있는 참여자에게 동기화되며 이 사용자의 실행 취소에 포함됩니다.",
      );
    });
  }
  async function attach(list: FileList | null) {
    if (!list) return;
    await action(async () => {
      if (files.length + list.length > 8)
        throw Error("파일은 8개까지 선택할 수 있습니다.");
      const additions = await Promise.all(
        [...list].map(async (file) => {
          if (file.size > 65536)
            throw Error("파일은 각각 64KiB 이하 UTF-8 텍스트만 지원합니다.");
          const bytes = await file.arrayBuffer();
          let text: string;
          try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            throw Error("선택한 파일은 UTF-8 텍스트가 아닙니다.");
          }
          return { name: file.name, text };
        }),
      );
      setFiles((old) => [...old, ...additions]);
    });
  }
  const currentGroups = active?.proposal?.operations
    ? [...new Set(active.proposal.operations.map(groupId))].filter(
        (id) => !active.appliedGroups?.includes(id),
      )
    : [];
  const canReview = active && ["review", "partial"].includes(active.status);
  const stale = !!active && active.baseline !== state.revision;
  const groupNames = new Map(
    (active?.context?.objects ?? state.objects).map((o) => [
      o.id,
      o.title || o.id,
    ]),
  );
  return (
    <Dialog title="내 에이전트 작업" onClose={onClose}>
      <div className="agent-panel">
        <p className="agent-lead">
          사용 중인 도구와 계정으로 캔버스를 연결하세요. 작업과 문맥은 나에게만
          보이며, 변경은 검토 후 적용합니다.
        </p>
        {session.personal && hasDesktopPersonalStore() ? (
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void action(async () => {
                const result = await desktopPersonalCall<{
                  registered?: boolean;
                }>("registerAgentProfile", {});
                if (result.registered) {
                  await load();
                  setNotice(
                    "개인 모델 프로필을 연결했습니다. 작업을 요청한 뒤 실행 버튼에서 모델 호출을 시작하세요.",
                  );
                }
              })
            }
          >
            개인 모델 프로필 연결
          </button>
        ) : null}
        <details className="agent-connect" open={!adapters.length}>
          <summary>기존 에이전트·로컬 모델 연결</summary>
          <p>
            기존 외부 에이전트는 제공한 Agent Skills와{" "}
            <code>wa context --canvas {session.canvasId}</code>로 시작할 수
            있습니다. 해당 도구의 계정과 구독을 그대로 사용합니다.
          </p>
          <p>
            앱에서 작업을 요청하려면 이 장치에서{" "}
            <code>wa agent adapter-register --input 개인-profile.json</code>으로
            등록하고 <code>wa agent worker --adapter 어댑터ID</code>를
            실행하세요. endpoint·모델 키·실행 경로는 장치의 0600 설정에만
            저장합니다.
          </p>
          <p>
            WorkAnything의 AI 구독·크레딧·중개료는 없습니다. 외부 제공자의
            구독·API 요금·한도와 서버 운영비는 별개이며, 구독의 API 포함 여부는
            해당 도구에서 확인하세요. 장애 시 유료 모델로 자동 전환하지
            않습니다.
          </p>
        </details>
        {error ? (
          <p className="agent-error" role="alert">
            <CircleAlert size={16} />
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="agent-notice" role="status">
            {notice}
          </p>
        ) : null}
        <section aria-labelledby="agent-compose">
          <h3 id="agent-compose">새 작업</h3>
          {!adapters.length ? (
            <p className="agent-empty">
              연결된 개인 모델이 없습니다. 위의 CLI 연결 절차를 사용하세요. 수동
              편집과 협업은 계속 사용할 수 있습니다.
            </p>
          ) : (
            <>
              <div className="agent-fields">
                <label>
                  작업 세션
                  <select
                    value={sessionId}
                    onChange={(e) => {
                      setSessionId(e.target.value);
                      setSessionName(
                        runs.find((run) => run.sessionId === e.target.value)
                          ?.sessionName ?? "새 캔버스 작업",
                      );
                    }}
                  >
                    <option value={sessionId}>{sessionName}</option>
                    {[
                      ...new Map(
                        runs
                          .filter(
                            (run) =>
                              run.sessionId && run.sessionId !== sessionId,
                          )
                          .map((run) => [run.sessionId, run]),
                      ).values(),
                    ].map((run) => (
                      <option key={run.sessionId} value={run.sessionId}>
                        {run.sessionName ?? run.sessionId}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  세션 이름
                  <input
                    value={sessionName}
                    maxLength={100}
                    onChange={(e) => setSessionName(e.target.value)}
                  />
                </label>
                <label>
                  작업 역할
                  <input
                    value={taskRole}
                    maxLength={80}
                    onChange={(e) => setTaskRole(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setSessionId(crypto.randomUUID());
                    setSessionName("새 캔버스 작업");
                    setActive(null);
                  }}
                >
                  새 작업 세션
                </button>
                <label>
                  연결된 모델
                  <select
                    value={adapter}
                    onChange={(e) => {
                      setAdapter(e.target.value);
                      setReasoning("");
                      setImages(false);
                    }}
                  >
                    {adapters.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} · {a.model} ({a.device})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  작업 종류
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="edit">캔버스 변경</option>
                    <option value="designToCode">디자인 → 코드</option>
                    <option value="codeToDesign">코드 → 디자인</option>
                  </select>
                </label>
                <label>
                  Reasoning
                  <select
                    value={reasoning}
                    disabled={!model?.reasoning}
                    onChange={(e) => setReasoning(e.target.value)}
                  >
                    <option value="">
                      {model?.reasoning
                        ? "모델 기본값"
                        : "이 어댑터는 지원하지 않음"}
                    </option>
                    <option value="low">낮음</option>
                    <option value="medium">보통</option>
                    <option value="high">높음</option>
                  </select>
                </label>
                <label>
                  등록한 skill
                  <select
                    value={skillId}
                    onChange={(e) => setSkillId(e.target.value)}
                  >
                    <option value="">사용 안 함</option>
                    {skills.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} · {s.projectId ? "프로젝트" : "개인"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button
                type="button"
                className="text-button danger"
                disabled={busy || !adapter}
                onClick={() =>
                  void action(async () => {
                    await api(
                      `/agents/adapters/${encodeURIComponent(adapter)}`,
                      token,
                      "DELETE",
                    );
                    await load();
                    setNotice(
                      "서버 목록에서 연결을 제거했습니다. 장치의 개인 profile은 해당 장치의 CLI로 관리합니다.",
                    );
                  })
                }
              >
                이 연결을 서버 목록에서 제거
              </button>
              <fieldset className="agent-context">
                <legend>모델에 보낼 문맥</legend>
                <p>
                  선택한 오브젝트의 본문·속성·의견을 전달합니다. 전체 문서를
                  자동으로 보내지 않습니다.
                </p>
                <div className="agent-context-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setIds(selected)}
                  >
                    현재 선택 가져오기 ({selected.length})
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setIds([])}
                  >
                    선택 해제
                  </button>
                </div>
                <div className="agent-object-list">
                  {state.objects
                    .filter(
                      (o) =>
                        !METADATA_KINDS.has(o.kind) && !isLibraryDefinition(o),
                    )
                    .slice(0, 200)
                    .map((o) => (
                      <label key={o.id}>
                        <input
                          type="checkbox"
                          checked={ids.includes(o.id)}
                          onChange={(e) =>
                            setIds((old) =>
                              e.target.checked
                                ? [...old, o.id]
                                : old.filter((id) => id !== o.id),
                            )
                          }
                        />
                        <span>
                          {o.title || o.id}
                          <small>{o.kind}</small>
                        </span>
                      </label>
                    ))}
                </div>
                {ideFileChoices.length ? (
                  <fieldset className="agent-context">
                    <legend>IDE 파일 변경 제안 범위</legend>
                    <p>
                      보기의 연결 파일은 기본으로 읽기 전용 문맥입니다. 변경을
                      제안받을 파일 정본을 직접 선택하세요. 실행 권한은 추가되지
                      않습니다.
                    </p>
                    <div className="agent-object-list">
                      {ideFileChoices.map((file) => (
                        <label key={file.id}>
                          <input
                            type="checkbox"
                            aria-label={`${readIdeFile(file)!.path} 변경 제안 허용`}
                            checked={ids.includes(file.id)}
                            onChange={(event) =>
                              setIds((old) =>
                                event.target.checked
                                  ? [...new Set([...old, file.id])]
                                  : old.filter((id) => id !== file.id),
                              )
                            }
                          />
                          <span>
                            {readIdeFile(file)!.path}
                            <small>파일 정본 · {file.id}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : null}
                {!composeReady ? (
                  <p className="agent-note" role="status">
                    현재 선택의 전달 범위를 확인하는 중…
                  </p>
                ) : null}
                {scope?.dependencies.length ? (
                  <details open className="agent-dependencies">
                    <summary>
                      추가 문맥 {scope.dependencies.length}개 · 원본·변수·폰트
                    </summary>
                    <p>
                      선택한 영역의 하위는 편집 범위에 포함합니다. 원본
                      컴포넌트·라이브러리·변수·폰트 의존성은 읽기 전용으로
                      전달합니다.
                    </p>
                    {scope.dependencies.map((dependency) => {
                      const object = scope.objects.find(
                        (o) => o.id === dependency.id,
                      );
                      return (
                        <details key={dependency.id}>
                          <summary>
                            {object?.title || dependency.id} ·{" "}
                            {dependencyNames[dependency.reason] ??
                              dependency.reason}{" "}
                            ·{" "}
                            {dependency.editable
                              ? "선택 하위·편집 가능"
                              : "읽기 전용"}
                          </summary>
                          <pre>{JSON.stringify(object, null, 2)}</pre>
                        </details>
                      );
                    })}
                  </details>
                ) : null}
                {scope?.missingDependencies.length ? (
                  <p className="agent-error">
                    찾을 수 없는 의존성:{" "}
                    {scope.missingDependencies.map((d) => d.id).join(", ")}.
                    원문 참조를 보존하며 완전한 디자인 문맥으로 간주하지
                    않습니다.
                  </p>
                ) : null}
                {scope?.assets.length ? (
                  <details>
                    <summary>
                      참조 첨부 {scope.assets.length}개 (원본 미전달)
                    </summary>
                    {scope.assets.map((asset) => (
                      <p key={asset.ref}>
                        {asset.name ?? asset.ref} · {asset.mime ?? "접근 불가"}{" "}
                        · {asset.bytes ?? 0} bytes
                      </p>
                    ))}
                  </details>
                ) : null}
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={images}
                    disabled={!model?.vision}
                    onChange={(e) => setImages(e.target.checked)}
                  />
                  선택한 오브젝트의 첨부 이미지 원본도 전달 (
                  {model?.vision
                    ? "PNG/JPEG/WebP, 4개·각 2MiB 이하"
                    : "선택한 모델은 이미지 미지원"}
                  )
                </label>
                <label className="agent-file">
                  텍스트 파일 추가 (논리 이름·내용만, 경로 제외)
                  <input
                    type="file"
                    multiple
                    onChange={(e) => {
                      void attach(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
                {files.map((file, index) => (
                  <details key={`${index}-${file.name}`}>
                    <summary>
                      <FileText size={14} />
                      {file.name} · {new TextEncoder().encode(file.text).length}{" "}
                      bytes
                    </summary>
                    <pre>{file.text}</pre>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() =>
                        setFiles((old) => old.filter((_, i) => i !== index))
                      }
                    >
                      이 문맥 제거
                    </button>
                  </details>
                ))}
                <small>
                  전달 범위: 선택 {chosen.length}개 · 의존성 포함{" "}
                  {scope?.objects.length ?? chosen.length}개 · 파일{" "}
                  {files.length}개 · 이미지 {imageIds.length}개
                  {skillId ? " · 선택한 skill 원문 포함" : ""}
                </small>
              </fieldset>
              <label className="agent-prompt">
                요청 내용
                <textarea
                  value={prompt}
                  maxLength={20000}
                  rows={4}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="변경 목적과 유지할 내용을 적어주세요. 코드 생성은 선택한 코드 오브젝트에 제안합니다."
                />
              </label>
              {mode === "designToCode" ? (
                <p className="agent-note">
                  생성 코드는 선택한 코드 오브젝트의 본문으로 제안합니다.
                  JavaScript는 장치 worker에서 node --check 구문 검사 후
                  검토하며, 실행·프로젝트 파일 쓰기는 자동으로 하지 않습니다.
                </p>
              ) : null}
              <div className="agent-compose-actions">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !composeReady ||
                    imageIds.length > 4 ||
                    !prompt.trim() ||
                    (!chosen.length && !files.length)
                  }
                  onClick={() => void create(false)}
                >
                  이 모델로 변경안 요청 <ArrowRight size={15} />
                </button>
                <label>
                  대안 비교
                  <select
                    value={comparison}
                    onChange={(e) => setComparison(e.target.value)}
                  >
                    <option value="">다른 모델 선택</option>
                    {adapters
                      .filter((a) => a.id !== adapter)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label} · {a.model}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  비교 대안의 역할
                  <input
                    value={comparisonRole}
                    maxLength={80}
                    onChange={(e) => setComparisonRole(e.target.value)}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={
                    busy ||
                    !composeReady ||
                    imageIds.length > 4 ||
                    !comparison ||
                    !prompt.trim() ||
                    (!chosen.length && !files.length)
                  }
                  onClick={() => void create(true)}
                >
                  두 모델에 각각 요청
                </button>
              </div>
              <p className="agent-note">
                각 요청은 선택한 제공자의 사용량에 포함될 수 있습니다. 적용 전
                문서가 바뀌면 이전 변경안을 보존하고 새 문맥의 요청을
                요구합니다.
              </p>
            </>
          )}
        </section>
        <details className="agent-skill">
          <summary>Skill 등록·공유 관리</summary>
          <p>
            장치의 skill 경로 등록과 별개로 이 서버에 원문을 명시적으로
            저장합니다. 비밀번호·token·API 키·절대 경로를 넣지 마세요.
          </p>
          <label>
            Skill 이름
            <input
              value={skillName}
              maxLength={120}
              onChange={(e) => setSkillName(e.target.value)}
            />
          </label>
          <label>
            Skill 원문
            <textarea
              rows={4}
              value={skillBody}
              maxLength={32768}
              onChange={(e) => setSkillBody(e.target.value)}
            />
          </label>
          <label className="agent-check">
            <input
              type="checkbox"
              checked={projectSkill}
              disabled={state.role !== "admin"}
              onChange={(e) => setProjectSkill(e.target.checked)}
            />
            이 프로젝트 팀원과 공유 (관리자)
          </label>
          <button
            className="secondary"
            disabled={busy || !skillName.trim() || !skillBody.trim()}
            onClick={() =>
              void action(async () => {
                await api("/agents/skills", token, "POST", {
                  name: skillName,
                  body: skillBody,
                  projectId: projectSkill ? projectId : undefined,
                });
                setSkillName("");
                setSkillBody("");
                await load();
              })
            }
          >
            원문을 확인하고 등록
          </button>
          {skills.map((s) => (
            <details key={s.id}>
              <summary>
                {s.name} · {s.projectId ? "팀 공유" : "나만"}
              </summary>
              <small>SHA-256 {s.digest}</small>
              <pre>{s.body}</pre>
              {!s.projectId || state.role === "admin" ? (
                <button
                  className="text-button danger"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await api(`/agents/skills/${s.id}`, token, "DELETE");
                      await load();
                    })
                  }
                >
                  등록 제거
                </button>
              ) : null}
            </details>
          ))}
        </details>
        <section aria-labelledby="agent-jobs">
          <div className="agent-section-heading">
            <h3 id="agent-jobs">내 작업</h3>
            <button
              className="icon-button"
              aria-label="에이전트 작업 새로고침"
              disabled={busy}
              onClick={() => void action(load)}
            >
              <RefreshCw size={16} />
            </button>
          </div>
          {!runs.length ? (
            <p className="agent-empty">
              아직 작업이 없습니다. 모델을 연결한 뒤 선택한 문맥으로 첫 변경안을
              요청하세요.
            </p>
          ) : (
            <div className="agent-job-list">
              {runs.map((run) => (
                <button
                  key={run.id}
                  className={`agent-job ${active?.id === run.id ? "active" : ""}`}
                  onClick={() => choose(run)}
                  aria-pressed={active?.id === run.id}
                >
                  <span className={`agent-state agent-state-${run.status}`}>
                    {statusNames[run.status] ?? run.status}
                  </span>
                  <strong>{run.prompt.slice(0, 140)}</strong>
                  <small>
                    {run.sessionName ?? "캔버스 작업"} ·{" "}
                    {run.taskRole ?? "작업자"}
                  </small>
                  <small>
                    {run.adapter.label} · {run.adapter.model} ·{" "}
                    {new Date(run.createdAt * 1000).toLocaleString()}
                    {run.alternativeGroup ? " · 비교 대안" : ""}
                  </small>
                </button>
              ))}
            </div>
          )}
        </section>
        {active ? (
          <section className="agent-review" aria-labelledby="agent-active">
            <h3 id="agent-active">
              선택한 작업 · {statusNames[active.status] ?? active.status}
            </h3>
            <p className="agent-note">
              {active.sessionName ?? "캔버스 작업"} ·{" "}
              {active.taskRole ?? "작업자"} · 모델 대화는 자동 재개하지 않으며
              선택한 문맥만 전달합니다.
            </p>
            <p className="agent-request-text">{active.prompt}</p>
            <p>
              {active.adapter.label} · {active.adapter.model}
              {active.reasoning ? ` · reasoning ${active.reasoning}` : ""}
            </p>
            {["queued", "running"].includes(active.status) ? (
              <>
                {session.personal &&
                hasDesktopPersonalStore() &&
                active.status === "queued" ? (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void action(async () => {
                        await desktopPersonalCall("startAgentWorker", {
                          adapterId: active.adapter.id,
                          runId: active.id,
                        });
                        setNotice(
                          "선택한 모델을 이 기기에서 실행합니다. 변경안은 검토 후 직접 적용하세요.",
                        );
                      })
                    }
                  >
                    이 기기에서 선택한 모델 실행
                  </button>
                ) : null}
                <p className="agent-note">
                  장치 worker 명령:{" "}
                  <code>
                    wa agent worker --adapter {active.adapter.id} --run{" "}
                    {active.id} --once
                  </code>
                </p>
                <button
                  className="secondary danger"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await api(
                        `/agents/runs/${active.id}/stop`,
                        token,
                        "POST",
                        {},
                      );
                      if (session.personal && hasDesktopPersonalStore())
                        await desktopPersonalCall("stopAgentWorker", {
                          adapterId: active.adapter.id,
                          runId: active.id,
                        });
                      setActive(
                        await api<Run>(`/agents/runs/${active.id}`, token),
                      );
                      await load();
                      setNotice(
                        "중지를 요청했습니다. 장치 worker는 다음 권한 확인에서 연결·자식 프로세스를 취소합니다. 제공자가 이미 처리한 사용량은 회수할 수 없습니다.",
                      );
                    })
                  }
                >
                  <Square size={14} />
                  실행 중지
                </button>
              </>
            ) : null}
            {alternatives.length > 1 ? (
              <div
                className="agent-alternatives"
                aria-label="에이전트 대안 비교"
              >
                {alternatives.map((run) => (
                  <article
                    key={run.id}
                    className={run.id === active.id ? "selected" : ""}
                  >
                    <strong>
                      {run.taskRole ?? "작업자"} · {run.adapter.label}
                    </strong>
                    <small>{statusNames[run.status] ?? run.status}</small>
                    <p>{run.proposal?.summary ?? "결과를 기다리는 중"}</p>
                    {run.proposal?.operations ? (
                      <details>
                        <summary>대안 변경 내용</summary>
                        <pre>
                          {JSON.stringify(run.proposal.operations, null, 2)}
                        </pre>
                      </details>
                    ) : null}
                    <button
                      className="secondary"
                      disabled={
                        busy ||
                        !["review", "partial"].includes(run.status) ||
                        run.baseline !== state.revision
                      }
                      onClick={() => choose(run)}
                    >
                      {run.id === active.id
                        ? "현재 검토 중"
                        : "이 대안 검토·채택"}
                    </button>
                    {run.baseline !== state.revision ? (
                      <p className="agent-note">
                        문서 변경으로 오래된 대안입니다. 원문을 보존하며
                        재요청이 필요합니다.
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : null}
            {active.context ? (
              <details>
                <summary>전달한 문맥 확인</summary>
                <p>
                  revision{" "}
                  {active.context.objects.length
                    ? active.baseline
                    : active.baseline}
                </p>
                {active.context.objects.map((o) => (
                  <details key={o.id}>
                    <summary>
                      {o.title || o.id} · {o.kind}
                    </summary>
                    <pre>{JSON.stringify(o, null, 2)}</pre>
                  </details>
                ))}
                {active.context.files.map((f, i) => (
                  <details key={i}>
                    <summary>
                      {f.name} · SHA-256 {f.sha256}
                    </summary>
                    <pre>{f.text}</pre>
                  </details>
                ))}
                {active.context.images.map((i) => (
                  <p key={i.id}>
                    이미지 {i.id} · {i.mime} · SHA-256 {i.sha256}
                  </p>
                ))}
                {active.context.skill ? (
                  <details>
                    <summary>Skill {active.context.skill.name}</summary>
                    <pre>{active.context.skill.body}</pre>
                  </details>
                ) : null}
              </details>
            ) : null}
            {active.proposal?.errorCode ? (
              <p role="status" className="agent-error">
                {errors[active.proposal.errorCode] ?? active.proposal.errorCode}{" "}
                문서는 변경되지 않았으며 자동 재시도·유료 전환하지 않았습니다.
              </p>
            ) : null}
            {active.proposal?.summary ? (
              <p className="agent-proposal-summary">
                {active.proposal.summary}
              </p>
            ) : null}
            {canReview ? (
              <>
                <fieldset className="agent-groups">
                  <legend>적용할 오브젝트 그룹</legend>
                  {currentGroups.map((id) => (
                    <label key={id}>
                      <input
                        type="checkbox"
                        checked={groups.includes(id)}
                        onChange={(e) => {
                          setGroups((old) =>
                            e.target.checked
                              ? [...old, id]
                              : old.filter((g) => g !== id),
                          );
                          setPreview(null);
                          setConfirm(false);
                        }}
                      />
                      {groupNames.get(id) ?? id}
                      <small>{id}</small>
                    </label>
                  ))}
                  <small>
                    같은 오브젝트의 텍스트 삭제·삽입은 한 그룹으로 함께
                    적용합니다.
                  </small>
                </fieldset>
                {stale ? (
                  <p className="agent-error">
                    요청 후 문서가 변경되었습니다. 변경안은 보존되며 새 문맥으로
                    다시 요청해야 적용할 수 있습니다.
                  </p>
                ) : null}
                <button
                  className="secondary"
                  disabled={busy || !ready || stale || !groups.length}
                  onClick={() => void getPreview()}
                >
                  선택한 변경 diff 검토
                </button>
              </>
            ) : null}
            {preview ? (
              <div className="agent-diff">
                <h4>적용 전 변경 확인</h4>
                {preview.changes.map((change, index) => {
                  const parts = change.path
                    .split("/")
                    .slice(1)
                    .map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"));
                  const object = state.objects.find((o) => o.id === parts[0]);
                  let before: unknown = object;
                  for (const key of parts.slice(1))
                    before =
                      before &&
                      typeof before === "object" &&
                      Object.prototype.hasOwnProperty.call(before, key)
                        ? (before as Record<string, unknown>)[key]
                        : undefined;
                  return (
                    <div className="agent-change" key={index}>
                      <strong>
                        {object?.title || parts[0]} ·{" "}
                        {parts.slice(1).join(" / ") || "오브젝트"} · {change.op}
                      </strong>
                      <div className="agent-before-after">
                        <div>
                          <small>현재</small>
                          <pre>{display(before)}</pre>
                        </div>
                        <div>
                          <small>변경안</small>
                          <pre>
                            {display(
                              change.op === "remove" ? undefined : change.value,
                            )}
                          </pre>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={confirm}
                    onChange={(e) => setConfirm(e.target.checked)}
                  />
                  선택한 {preview.groups.length}개 오브젝트의 diff를
                  확인했습니다.
                </label>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !ready ||
                    !confirm ||
                    preview.revision !== state.revision
                  }
                  onClick={() => void apply()}
                >
                  <Check size={15} />
                  검토한 부분 적용
                </button>
              </div>
            ) : null}
            <p className="agent-note">{estimatedCost(active)}</p>
            {active.proposal?.events ? (
              <details>
                <summary>
                  실제 작업 이력 · {active.proposal.events.length}단계
                </summary>
                <ol className="agent-events">
                  {active.proposal.events.map((event, index) => (
                    <li key={index}>
                      <strong>{String(event.stage ?? "작업")}</strong>
                      <pre>{JSON.stringify(event, null, 2)}</pre>
                    </li>
                  ))}
                </ol>
                <p className="agent-note">
                  장치 worker가 보고한 단계입니다. 구문 검사 통과는 런타임
                  동작·전체 테스트 성공을 뜻하지 않습니다.
                </p>
              </details>
            ) : null}
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
