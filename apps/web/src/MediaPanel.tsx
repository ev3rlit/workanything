import { useEffect, useState } from "react";
import { api, fetchApi } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import "./media.css";

type Provider = {
  id: string;
  label: string;
  kind: "worker" | "external";
  operations: string[];
  engine: string;
  device: string;
  usageCost: string;
};
type Job = {
  id: string;
  operation: string;
  status: string;
  input: { provider: Provider; source: { objectId?: string }; prompt: string };
  result: {
    bytes?: number;
    sha256?: string;
    inspection?: {
      width: number;
      height: number;
      vectorPaths: number;
      transparentPixels: number;
    };
  };
  resultUrl?: string;
  currentRevision?: string;
};
const labels: Record<string, string> = {
  "remove-background": "배경 제거",
  vectorize: "벡터화",
  generate: "이미지 생성",
};
const statuses: Record<string, string> = {
  queued: "장치 도구 대기",
  running: "장치에서 가공 중",
  "awaiting-external": "외부 도구 생성 파일 대기",
  ready: "미리 보기 준비",
  applied: "문서에 적용됨",
  failed: "도구 실패",
  stopped: "중단됨",
  interrupted: "서버 재시작으로 중단됨",
};
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "미디어 요청을 완료하지 못했습니다.";
export default function MediaPanel({
  session,
  object,
  readOnly = false,
}: {
  session: DocumentSession;
  object?: CanvasObject;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false),
    [providers, setProviders] = useState<Provider[]>([]),
    [jobs, setJobs] = useState<Job[]>([]),
    [provider, setProvider] = useState(""),
    [operation, setOperation] = useState("generate"),
    [prompt, setPrompt] = useState(""),
    [dimension, setDimension] = useState(512),
    [colorMode, setColorMode] = useState("color"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<Job>(),
    [preview, setPreview] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const token = session.auth.token,
    canWrite = session.editable && !readOnly;
  const refresh = async () => {
    const [p, j] = await Promise.all([
      api<{ providers: Provider[] }>("/media/providers", token),
      api<{ jobs: Job[] }>(
        `/media/jobs?canvas=${encodeURIComponent(session.canvasId)}`,
        token,
      ),
    ]);
    setProviders(p.providers);
    setJobs(j.jobs);
    setProvider((old) =>
      p.providers.some((p) => p.id === old) ? old : (p.providers[0]?.id ?? ""),
    );
    setSelected((old) =>
      old ? j.jobs.find((j) => j.id === old.id) : undefined,
    );
  };
  useEffect(() => {
    if (!open) return;
    let active = true;
    const load = () => {
      void refresh().catch((error) => {
        if (active) setError(errorText(error));
      });
    };
    load();
    const timer = setInterval(load, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open, token, session.canvasId]); // Open panel polls only private job metadata.
  useEffect(() => {
    setPreview("");
    setConfirmed(false);
    if (!selected?.resultUrl) return;
    let active = true,
      url = "";
    const controller = new AbortController();
    void fetchApi(selected.resultUrl, token, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error("미디어 미리 보기를 읽지 못했습니다.");
        url = URL.createObjectURL(await response.blob());
        if (active) setPreview(url);
        else URL.revokeObjectURL(url);
      })
      .catch((error) => {
        if (active && !controller.signal.aborted) setError(errorText(error));
      });
    return () => {
      active = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [selected?.id, selected?.status, selected?.resultUrl, token]);
  const invoke = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const selectedProvider = providers.find((p) => p.id === provider),
    operations = selectedProvider?.operations ?? [];
  const effectiveOperation = operations.includes(operation)
    ? operation
    : (operations[0] ?? "generate");
  return (
    <section className="inspector-section media-panel" aria-label="미디어 가공">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        미디어 가공 · 생성
      </button>
      {open && (
        <>
          <p>
            원본 첨부를 보존합니다. 결과는 개인 미리 보기로 준비되며 승인할 때만
            캔버스에 추가됩니다.
          </p>
          <p>
            로컬 도구는 CLI에서 연결합니다. AI 연결 없이도 수동 편집·협업을
            사용할 수 있습니다.
          </p>
          <code>
            wa media register --profile …<br />
            wa media worker --profile …
          </code>
          <button
            type="button"
            disabled={busy || !canWrite}
            onClick={() =>
              void invoke(async () => {
                const entry = {
                  id: "external-image-tool",
                  label: "내 외부 이미지 생성 도구",
                  kind: "external",
                  operations: ["generate"],
                  engine: "사용자가 선택한 기존 도구",
                  device: "사용자 장치",
                  usageCost: "existing-tool",
                };
                const bytes = new TextEncoder().encode(JSON.stringify(entry));
                const digest = Array.from(
                  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
                )
                  .map((x) => x.toString(16).padStart(2, "0"))
                  .join("");
                await api("/media/providers", token, "POST", {
                  ...entry,
                  configDigest: digest,
                });
                setProvider(entry.id);
              })
            }
          >
            내 외부 생성 도구 연결
          </button>
          <label>
            미디어 도구
            <select
              aria-label="미디어 도구"
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} · {p.device}
                </option>
              ))}
            </select>
          </label>
          {selectedProvider && (
            <p>
              {selectedProvider.usageCost === "local-compute"
                ? "사용자 장치 CPU·메모리를 사용합니다."
                : selectedProvider.usageCost === "provider-defined"
                  ? "선택한 도구의 별도 비용·한도를 확인하세요."
                  : "기존 도구의 구독·API 요금·한도가 적용될 수 있습니다."}{" "}
              WorkAnything은 AI 요금을 중개하지 않으며 다른 유료 공급자로 자동
              전환하지 않습니다.
            </p>
          )}
          <label>
            가공 작업
            <select
              aria-label="가공 작업"
              value={effectiveOperation}
              onChange={(event) => setOperation(event.target.value)}
            >
              {operations.map((op) => (
                <option key={op} value={op}>
                  {labels[op]}
                </option>
              ))}
            </select>
          </label>
          {effectiveOperation === "generate" ? (
            <label>
              생성 요청
              <textarea
                aria-label="생성 요청"
                maxLength={4000}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
              />
            </label>
          ) : (
            <p>
              {object?.kind === "image"
                ? `원본 전체 첨부: ${object.title}`
                : "가공할 자체 첨부 이미지 오브젝트를 선택하세요."}{" "}
              잘라낸 화면 대신 첨부 원문을 처리합니다.
            </p>
          )}
          <label>
            최대 가공 크기
            <select
              aria-label="최대 가공 크기"
              value={dimension}
              onChange={(event) => setDimension(Number(event.target.value))}
            >
              {[256, 512, 1024, 2048].map((n) => (
                <option key={n} value={n}>
                  {n}px
                </option>
              ))}
            </select>
          </label>
          {effectiveOperation === "vectorize" && (
            <label>
              벡터 색상
              <select
                aria-label="벡터 색상"
                value={colorMode}
                onChange={(event) => setColorMode(event.target.value)}
              >
                <option value="color">컬러</option>
                <option value="binary">흑백</option>
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={
              busy ||
              !canWrite ||
              !provider ||
              (effectiveOperation !== "generate" && object?.kind !== "image") ||
              (effectiveOperation === "generate" && !prompt.trim())
            }
            onClick={() =>
              void invoke(async () => {
                const value = await api<{ job: Job }>(
                  "/media/jobs",
                  token,
                  "POST",
                  {
                    canvasId: session.canvasId,
                    providerId: provider,
                    operation: effectiveOperation,
                    sourceObjectId: object?.id,
                    prompt,
                    options: { maxDimension: dimension, colorMode },
                  },
                );
                setSelected(value.job);
              })
            }
          >
            개인 가공 작업 준비
          </button>
          <ul className="media-jobs">
            {jobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  aria-pressed={selected?.id === job.id}
                  onClick={() => setSelected(job)}
                >
                  {labels[job.operation]} · {statuses[job.status] ?? job.status}
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <div className="media-preview" aria-label="미디어 개인 미리 보기">
              <p>{statuses[selected.status] ?? selected.status}</p>
              {selected.status === "awaiting-external" && (
                <>
                  <p>
                    기존 에이전트가 요청에 따라 이미지를 생성한 뒤 실제 파일을
                    제출하세요. 자동 모델 호출은 없습니다.
                  </p>
                  <code>
                    wa media show {selected.id}
                    <br />
                    wa media result {selected.id} --input 생성파일.png --mime
                    image/png --engine 사용도구
                  </code>
                </>
              )}
              {preview && <img src={preview} alt="개인 미디어 가공 결과" />}
              {selected.result?.inspection && (
                <p>
                  {selected.result.inspection.width} ×{" "}
                  {selected.result.inspection.height} ·{" "}
                  {selected.result.inspection.vectorPaths}개 벡터 경로 · 완전
                  투명 {selected.result.inspection.transparentPixels}픽셀
                </p>
              )}
              {selected.status === "ready" && (
                <>
                  <label className="media-consent">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    이 결과를 확인했으며 새 이미지로 문서에 추가합니다.
                  </label>
                  <button
                    type="button"
                    disabled={busy || !canWrite || !confirmed}
                    onClick={() =>
                      void invoke(async () => {
                        const current = await api<{ job: Job }>(
                          `/media/jobs/${selected.id}`,
                          token,
                        );
                        await api(
                          `/media/jobs/${selected.id}/apply`,
                          token,
                          "POST",
                          {
                            confirm: true,
                            expectedRevision: current.job.currentRevision,
                            idempotencyKey: crypto.randomUUID(),
                          },
                        );
                      })
                    }
                  >
                    미리 본 결과 문서에 적용
                  </button>
                </>
              )}
              {!["applied", "stopped"].includes(selected.status) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void invoke(async () => {
                      await api(
                        `/media/jobs/${selected.id}/stop`,
                        token,
                        "POST",
                      );
                    })
                  }
                >
                  이 가공 작업 중단
                </button>
              )}
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
