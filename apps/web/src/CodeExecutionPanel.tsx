import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { codeReference } from "./objectViews";
import "./code-execution.css";
type Run = {
  id: string;
  status: string;
  source: string;
  language: string;
  workspaceId: string;
  sourceRevision: string;
  digest: string;
  timeoutMs: number;
  stdout: string;
  stderr: string;
  exitCode?: number;
  truncated: boolean;
  durationMs?: number;
  message?: string;
};
type Caps = {
  enabled: boolean;
  serverOperator: boolean;
  deviceOwned?: boolean;
  localOwner?: boolean;
  languages: { id: string; available: boolean }[];
  processSandbox: false;
};
const labels: Record<string, string> = {
  preview: "실행 전 검토",
  running: "실행 중",
  succeeded: "완료",
  failed: "실패",
  cancelled: "중지됨",
  timed_out: "제한 시간 종료",
  revoked: "실행 권한 회수",
  output_limit: "출력 제한 종료",
  disconnected: "연결 끊김 · 자동 재실행하지 않음",
};
export default function CodeExecutionPanel({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [caps, setCaps] = useState<Caps>(),
    [workspaces, setWorkspaces] = useState<{ workspaceId: string }[]>([]),
    [workspace, setWorkspace] = useState(""),
    [language, setLanguage] = useState(() => {
      const id = codeReference(object).language;
      return ["javascript", "python", "bash"].includes(id) ? id : "";
    }),
    [timeout, setTimeoutMs] = useState(10000),
    [run, setRun] = useState<Run>(),
    [confirm, setConfirm] = useState(false),
    [publishConfirm, setPublishConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [published, setPublished] = useState(""),
    [connectionAttempt, setConnectionAttempt] = useState(0);
  const path = `/canvases/${session.canvasId}/runtime/code`,
    editable = session.editable && !readOnly,
    operator =
      (caps?.deviceOwned === true && caps.localOwner === true) ||
      (!session.personal &&
        editable &&
        state.role === "admin" &&
        caps?.serverOperator === true),
    ready =
      !session.viewOnly &&
      (session.personal
        ? state.localReady && state.localStored && !state.localError
        : state.connection === "online") &&
      !state.pending,
    publishable = operator && editable && ready;
  useEffect(() => {
    let active = true;
    setCaps(undefined);
    setWorkspaces([]);
    setWorkspace("");
    void api<Caps>("/runtime/code", session.auth.token)
      .then((value) => {
        if (active) setCaps(value);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    void api<{ workspaces: { workspaceId: string }[] }>(
      `/canvases/${session.canvasId}/runtime/workspaces`,
      session.auth.token,
    )
      .then((value) => {
        if (active) {
          setWorkspaces(value.workspaces);
          setWorkspace(value.workspaces[0]?.workspaceId ?? "");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [session, connectionAttempt]);
  useEffect(() => {
    if (!run || run.status !== "running") return;
    let active = true;
    const timer = window.setInterval(() => {
      void api<{ run: Run }>(`${path}/${run.id}`, session.auth.token)
        .then((value) => {
          if (active) setRun(value.run);
        })
        .catch((e) => {
          if (active) {
            setError(e.message);
            setRun((current) =>
              current?.id === run.id
                ? { ...current, status: "disconnected", message: e.message }
                : current,
            );
            window.clearInterval(timer);
          }
        });
    }, 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [run?.id, run?.status, path, session]);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "실행 요청을 확인할 수 없습니다",
      );
    } finally {
      setBusy(false);
    }
  };
  const stale =
      !!run &&
      (run.source !== object.text || run.sourceRevision !== state.revision),
    finished = !!run && !["preview", "running"].includes(run.status);
  return (
    <section
      className="inspector-section code-execution"
      aria-label="코드 블록 직접 실행"
    >
      <h3>코드 직접 실행</h3>
      <p>
        운영자가 연결한 신뢰 실행 호스트의 별도 프로세스입니다. OS sandbox가
        아니며 호스트 권한으로 파일·네트워크를 사용할 수 있습니다. WorkAnything
        인증정보는 전달하지 않습니다.
      </p>
      {!caps?.enabled ? (
        <p>
          운영자 실행 호스트·설치된 Bash guardian이 필요합니다. Windows 실행은
          아직 지원하지 않습니다.
        </p>
      ) : null}
      {!operator ? (
        <p>
          {session.personal
            ? "연결 설정에서 이 기기의 실행을 승인한 뒤 연결을 다시 확인하세요."
            : "이 기기 소유자의 실행 승인이 필요합니다. 서버 실행 호스트는 서버·프로젝트 관리자만 사용할 수 있습니다."}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy || run?.status === "running"}
        onClick={() => {
          setError("");
          setConnectionAttempt((value) => value + 1);
        }}
      >
        실행 연결 다시 확인
      </button>
      <label className="field-label">
        실행 작업 공간
        <select
          aria-label="코드 실행 작업 공간"
          disabled={!operator || busy}
          value={workspace}
          onChange={(e) => setWorkspace(e.target.value)}
        >
          <option value="">연결된 작업 공간 선택</option>
          {workspaces.map((w) => (
            <option key={w.workspaceId} value={w.workspaceId}>
              {w.workspaceId}
            </option>
          ))}
        </select>
      </label>
      {!workspaces.length ? (
        <p>
          먼저 작업 공간 오브젝트에서 실행 호스트 root 안 디렉터리를 연결하세요.
          경로는 공유 문서에 저장하지 않습니다.
        </p>
      ) : null}
      <label className="field-label">
        실행 언어
        <select
          aria-label="코드 실행 언어"
          disabled={!operator || busy}
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        >
          <option value="">언어를 명시적으로 선택</option>
          {caps?.languages.map((item) => (
            <option key={item.id} value={item.id} disabled={!item.available}>
              {item.id}
              {item.available ? "" : " · 실행기 없음"}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        제한 시간(ms)
        <input
          aria-label="코드 제한 시간"
          type="number"
          min={1000}
          max={30000}
          value={timeout}
          disabled={!operator || busy}
          onChange={(e) => setTimeoutMs(Number(e.target.value))}
        />
      </label>
      <button
        className="secondary"
        disabled={
          !operator ||
          !ready ||
          busy ||
          !caps?.enabled ||
          !workspace ||
          !language ||
          run?.status === "running"
        }
        onClick={() =>
          void perform(async () => {
            const value = await api<{ run: Run }>(
              `${path}/preview`,
              session.auth.token,
              "POST",
              {
                objectId: object.id,
                language,
                workspaceId: workspace,
                expectedRevision: state.revision,
                timeoutMs: timeout,
              },
            );
            setRun(value.run);
            setConfirm(false);
            setPublishConfirm(false);
            setPublished("");
          })
        }
      >
        현재 소스·버전 검토
      </button>
      {busy ? <p role="status">실행 요청을 처리하는 중…</p> : null}
      {!ready ? (
        <p role="status">
          {session.viewOnly
            ? "프레임 보기에서는 실행을 시작할 수 없습니다. 캔버스로 돌아가 다시 검토하세요."
            : "현재 소스가 저장되고 연결이 확인되면 새 실행을 검토할 수 있습니다."}
        </p>
      ) : null}
      {!editable && operator && !session.viewOnly ? (
        <p>
          읽기 전용 문서의 소스를 이 기기에서 개인 실행할 수 있습니다. 결과를
          문서에 고정하려면 쓰기 권한이 필요합니다.
        </p>
      ) : null}
      {run ? (
        <>
          <p role="status">
            개인 실행 · {labels[run.status] ?? run.status}
            {run.exitCode !== undefined ? ` · 종료 ${run.exitCode}` : ""}
          </p>
          <small>
            고정 언어 {run.language} · 작업 공간 {run.workspaceId} · 제한{" "}
            {run.timeoutMs}ms
            <br />
            소스 버전 {run.sourceRevision}
            <br />
            소스 SHA-256 {run.digest}
          </small>
          <details open={run.status === "preview"}>
            <summary>이번 실행의 고정 소스</summary>
            <pre>{run.source}</pre>
          </details>
          {run.status === "preview" ? (
            <>
              {stale ? (
                <p role="note">
                  문서가 바뀌었습니다. 현재 소스·버전으로 새 검토를 만드세요.
                </p>
              ) : null}
              <label>
                <input
                  type="checkbox"
                  aria-label="고정 소스 실행 확인"
                  checked={confirm}
                  onChange={(e) => setConfirm(e.target.checked)}
                  disabled={!operator}
                />
                위 소스·언어·작업 공간을 확인했고 호스트 실행을 승인합니다.
              </label>
              <button
                className="primary"
                disabled={!operator || !ready || busy || stale || !confirm}
                onClick={() =>
                  void perform(async () =>
                    setRun(
                      (
                        await api<{ run: Run }>(
                          `${path}/${run.id}/start`,
                          session.auth.token,
                          "POST",
                          {
                            confirm: true,
                            expectedRevision: run.sourceRevision,
                            digest: run.digest,
                          },
                        )
                      ).run,
                    ),
                  )
                }
              >
                확인한 코드 실행
              </button>
            </>
          ) : null}
          {run.status === "running" ? (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await api(
                    `${path}/${run.id}/cancel`,
                    session.auth.token,
                    "POST",
                    {},
                  );
                })
              }
            >
              코드 실행 중지
            </button>
          ) : null}
          {finished ? (
            <>
              <p>
                {run.durationMs ?? 0}ms ·{" "}
                {run.truncated
                  ? "출력 제한으로 중지"
                  : published
                    ? session.personal
                      ? "개인 문서에 결과 사본을 고정했습니다. 이후 상태는 문서 이력에서 확인하세요."
                      : "개인 기록 유지 · 결과 사본을 팀 문서에 공유했습니다. 이후 상태는 문서 이력에서 확인하세요."
                    : "개인 실행 기록 · 문서 고정은 별도 확인이 필요합니다"}
              </p>
              {run.message ? <p>{run.message}</p> : null}
              <label>
                표준 출력
                <pre aria-label="코드 표준 출력">{run.stdout || "(없음)"}</pre>
              </label>
              <label>
                표준 오류
                <pre aria-label="코드 표준 오류">{run.stderr || "(없음)"}</pre>
              </label>
              <label>
                <input
                  type="checkbox"
                  aria-label="실행 결과 공유 확인"
                  checked={publishConfirm}
                  disabled={!publishable || run.status === "disconnected"}
                  onChange={(e) => setPublishConfirm(e.target.checked)}
                />
                {session.personal
                  ? "고정 소스와 출력 원문을 이 개인 문서에 저장합니다."
                  : "고정 소스와 출력 원문을 프로젝트 참여자에게 공유합니다."}
              </label>
              <button
                className="secondary"
                disabled={
                  !publishable ||
                  busy ||
                  !publishConfirm ||
                  !!published ||
                  run.status === "disconnected"
                }
                onClick={() =>
                  void perform(async () => {
                    const value = await api<{ objectId: string }>(
                      `${path}/${run.id}/publish`,
                      session.auth.token,
                      "POST",
                      {
                        confirm: true,
                        expectedRevision: state.revision,
                        idempotencyKey: crypto.randomUUID(),
                      },
                    );
                    setPublished(value.objectId);
                  })
                }
              >
                {session.personal
                  ? "개인 문서에 실행 결과 고정"
                  : "실행 결과 공유 고정"}
              </button>
              {published ? (
                <p role="status">
                  {session.personal
                    ? "개인 문서에 실행 결과를 고정했습니다."
                    : "팀 공유 오브젝트에 고정했습니다."}
                </p>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <p>
        실행 결과는 이 서버 프로세스의 개인 기록이며 재시작하면 연결이 끊깁니다.
        실패·중지·재시작 후 자동 재실행하지 않습니다. SQL은 DB 오브젝트의 읽기
        전용 편집기를 사용하세요.
      </p>
    </section>
  );
}
