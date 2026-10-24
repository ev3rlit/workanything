import { useEffect, useState, useSyncExternalStore, useRef } from "react";
import { Download, ExternalLink, FileText, RefreshCw } from "lucide-react";
import { Dialog } from "./App";
import { api, readAuth, writeAuth, normalizeServerUrl } from "./api";
import AccountSettings from "./AccountSettings";
import type { CanvasObject, DocumentSession } from "./document";
import {
  bounds,
  downloadFile,
  renderHtml,
  validateImport,
} from "./importExport";
import { resolveCanvasObjects } from "./design";
import "./transfer.css";

type Snapshot = {
  id: string;
  generation: number;
  sourceRevision: string;
  title: string;
  visibility: "members" | "ticket";
  revoked?: boolean;
  createdAt: number;
};
type Published = {
  snapshot: Snapshot;
  objects: CanvasObject[];
  readOnly: boolean;
  schemaVersion: number;
};
type History = {
  revision: string;
  name: string;
  reason: string;
  createdAt: number;
};
type Preview = {
  sourceRevision: string;
  currentRevision: string;
  changes: unknown[];
  command: { operations: { confirm: boolean; reason: string }[] };
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const link = (snapshot: Snapshot, ticket?: string, serverUrl?: string) =>
  `${normalizeServerUrl(serverUrl)}/#${new URLSearchParams({ snapshot: snapshot.id, generation: String(snapshot.generation), ...(ticket ? { ticket } : {}) })}`;

function changeSummary(raw: unknown, objects: CanvasObject[]) {
  const change = raw as { op?: string; path?: string; value?: unknown },
    parts = String(change.path ?? "")
      .split("/")
      .slice(1)
      .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~")),
    object = objects.find((item) => item.id === parts[0]);
  let current: unknown = object;
  for (const key of parts.slice(1))
    current =
      current &&
      typeof current === "object" &&
      Object.prototype.hasOwnProperty.call(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined;
  const describe = (value: unknown) => {
    if (value === undefined) return "없음";
    if (
      value &&
      typeof value === "object" &&
      "authorName" in value &&
      "text" in value
    )
      return `${String(value.authorName)}: ${String(value.text)}`.slice(0, 240);
    return (typeof value === "string" ? value : JSON.stringify(value)).slice(
      0,
      240,
    );
  };
  const review = object?.data.review as { namespace?: string } | undefined;
  const field =
    review?.namespace === "workanything.review.v1" &&
    parts[1] === "data" &&
    parts[2] === "review"
      ? parts[3] === "comments"
        ? "검토 의견"
        : parts[3] === "votes"
          ? "투표"
          : "검토 정보"
      : ((
          {
            title: "제목",
            text: "본문",
            x: "가로 위치",
            y: "세로 위치",
            width: "너비",
            height: "높이",
            data: "오브젝트 데이터",
          } as Record<string, string>
        )[parts[1]] ?? "오브젝트");
  return {
    title: object?.title || parts[0] || "문서",
    field,
    action:
      change.op === "remove" ? "삭제" : change.op === "add" ? "추가" : "변경",
    before: describe(current),
    after: describe(change.op === "remove" ? undefined : change.value),
  };
}

export function HistoryPanel({
  session,
  title,
  onClose,
}: {
  session: DocumentSession;
  title: string;
  onClose: () => void;
}) {
  const versionsHeading = useRef<HTMLHeadingElement>(null),
    sharesHeading = useRef<HTMLHeadingElement>(null);
  const [history, setHistory] = useState<History[]>([]),
    [snapshots, setSnapshots] = useState<Snapshot[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [reason, setReason] = useState("검토한 버전으로 복원"),
    [confirmed, setConfirmed] = useState(false),
    [visibility, setVisibility] = useState("members"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [createdLink, setCreatedLink] = useState("");
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const admin = state.role === "admin" && session.editable;
  const saved =
    state.connection === "online" &&
    state.pending === 0 &&
    Boolean(state.revision);
  const stale = Boolean(preview && preview.currentRevision !== state.revision);
  const refresh = async () => {
    const [versions, shares] = await Promise.all([
      api<{ history: History[] }>(
        `/canvases/${session.canvasId}/history`,
        session.auth.token,
      ),
      api<{ snapshots: Snapshot[] }>(
        `/canvases/${session.canvasId}/snapshots`,
        session.auth.token,
      ),
    ]);
    setHistory(versions.history);
    setSnapshots(shares.snapshots);
  };
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void act(refresh);
  }, [session]);
  return (
    <Dialog title="버전 이력과 고정 공유" onClose={onClose}>
      <section
        className="transfer-panel history-panel"
        aria-label="버전 이력과 고정 공유"
        aria-busy={busy}
      >
        <nav aria-label="이력과 공유 빠른 이동">
          <button
            onClick={() =>
              versionsHeading.current?.scrollIntoView({ block: "start" })
            }
            aria-controls="history-versions-heading"
          >
            최근 버전
          </button>
          <button
            onClick={() =>
              sharesHeading.current?.scrollIntoView({ block: "start" })
            }
            aria-controls="history-shares-heading"
          >
            고정 공유 관리
          </button>
        </nav>
        <h3>{title}</h3>
        <p>
          버전 복원은 새 변경으로 기록됩니다. 고정 공유는 게시 당시 내용이며
          공동 편집 문서와 구분됩니다.
        </p>
        {error && <p role="alert">{error}</p>}
        {!admin && (
          <p className="history-notice">
            버전은 비교할 수 있습니다. 복원과 공유 발행은 프로젝트 관리자가
            진행합니다.
          </p>
        )}
        <button disabled={busy} onClick={() => void act(refresh)}>
          목록 새로고침
        </button>
        <h3 ref={versionsHeading} id="history-versions-heading">
          최근 버전
        </h3>
        <label>
          복원 이유
          <input
            aria-label="복원 이유"
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <div className="history-list">
          {history.map((item) => (
            <article key={item.revision} data-revision={item.revision}>
              <strong>{item.name}</strong>
              <time dateTime={new Date(item.createdAt * 1000).toISOString()}>
                {new Date(item.createdAt * 1000).toLocaleString("ko-KR")}
              </time>
              <code>{item.revision.slice(0, 8)}</code>
              <span>{item.reason}</span>
              <button
                disabled={busy || !reason.trim()}
                onClick={() =>
                  void act(async () => {
                    setPreview(
                      await api<Preview>(
                        `/canvases/${session.canvasId}/history/${item.revision}/preview`,
                        session.auth.token,
                        "POST",
                        { reason },
                      ),
                    );
                    setConfirmed(false);
                  })
                }
              >
                이 버전 비교
              </button>
            </article>
          ))}
          {!history.length && !busy && (
            <p>
              저장된 변경 이력이 없습니다. 첫 변경을 저장하면 여기에 나타납니다.
            </p>
          )}
        </div>
        {preview && (
          <section className="transfer-report">
            <h3>복원 변경 {preview.changes.length}개</h3>
            <ul className="history-diff-summary" aria-label="복원 변경 요약">
              {preview.changes.map((change, index) => {
                const item = changeSummary(change, state.objects);
                return (
                  <li key={index}>
                    <strong>
                      {item.title} · {item.field} {item.action}
                    </strong>
                    <p>현재: {item.before}</p>
                    <p>복원 후: {item.after}</p>
                  </li>
                );
              })}
            </ul>
            <details>
              <summary>원본 변경 JSON 보기</summary>
              <pre aria-label="복원 변경 diff">
                {JSON.stringify(preview.changes, null, 2)}
              </pre>
            </details>
            {stale && (
              <p role="alert">
                비교한 뒤 문서가 바뀌었습니다. 목록에서 최신 문서와 다시
                비교하세요.
              </p>
            )}
            <label className="transfer-check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={!admin || busy || stale}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              현재 공동 편집 문서에 이 변경을 적용합니다
            </label>
            <button
              disabled={
                busy ||
                !admin ||
                !confirmed ||
                !saved ||
                stale ||
                !reason.trim() ||
                !preview.changes.length
              }
              onClick={() =>
                void act(async () => {
                  const command = structuredClone(preview.command);
                  command.operations[0].confirm = true;
                  command.operations[0].reason = reason;
                  await api(
                    `/canvases/${session.canvasId}/commands`,
                    session.auth.token,
                    "POST",
                    command,
                  );
                  setPreview(null);
                  await refresh();
                })
              }
            >
              검토한 버전으로 복원
            </button>
          </section>
        )}
        <h3 ref={sharesHeading} id="history-shares-heading">
          고정 버전 공유
        </h3>
        <p>
          공유 링크를 받은 사람은 게시된 내용과 포함된 첨부를 볼 수 있습니다.
        </p>
        <p className="history-notice">
          새 버전을 게시해도 이전 링크의 내용은 유지됩니다. 링크 회수는 이미
          다운로드한 사본을 삭제하지 않습니다.
        </p>
        <label>
          공유 대상
          <select
            aria-label="스냅샷 공유 대상"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
          >
            <option value="members">현재 프로젝트 팀원</option>
            <option value="ticket">링크를 가진 사람</option>
          </select>
        </label>
        <button
          disabled={busy || !admin || !saved}
          onClick={() =>
            void act(async () => {
              const result = await api<{ snapshot: Snapshot; ticket?: string }>(
                `/canvases/${session.canvasId}/snapshots`,
                session.auth.token,
                "POST",
                { revision: session.snapshot().revision, title, visibility },
              );
              setCreatedLink(
                link(result.snapshot, result.ticket, session.auth.serverUrl),
              );
              await refresh();
            })
          }
        >
          현재 버전 게시
        </button>
        {createdLink && (
          <div className="transfer-report">
            <label>
              고정 공유 링크
              <input
                aria-label="고정 공유 링크"
                type={createdLink.includes("ticket=") ? "password" : "url"}
                autoComplete="off"
                readOnly
                value={createdLink}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            {createdLink.includes("ticket=") && (
              <p className="history-notice">
                읽기 권한이 포함되어 주소를 가렸습니다. 필요한 사람에게만
                전달하세요.
              </p>
            )}
            <button
              disabled={busy}
              onClick={() =>
                void act(async () => navigator.clipboard.writeText(createdLink))
              }
            >
              링크 복사
            </button>
            <a
              href={createdLink}
              aria-disabled={busy}
              onClick={(event) => {
                if (busy) event.preventDefault();
              }}
              target="_blank"
              rel="noreferrer"
            >
              고정 버전 열기
            </a>
          </div>
        )}
        <div className="history-list">
          {snapshots.map((snapshot) => (
            <article key={snapshot.id} data-snapshot-id={snapshot.id}>
              <strong>
                {snapshot.title} · 버전 {snapshot.generation}
              </strong>
              <span>
                {snapshot.revoked
                  ? "회수됨"
                  : snapshot.visibility === "members"
                    ? "팀원 전용"
                    : "링크 공유"}
              </span>
              {!snapshot.revoked && (
                <>
                  <a
                    href={link(snapshot, undefined, session.auth.serverUrl)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    열기
                  </a>
                  <button
                    disabled={busy || !admin || !saved}
                    onClick={() =>
                      void act(async () => {
                        const result = await api<{ snapshot: Snapshot }>(
                          `/snapshots/${snapshot.id}`,
                          session.auth.token,
                          "PATCH",
                          {
                            revision: session.snapshot().revision,
                            expectedGeneration: snapshot.generation,
                          },
                        );
                        setCreatedLink((current) => {
                          if (!current) return current;
                          const query = new URLSearchParams(
                            new URL(current).hash.slice(1),
                          );
                          return query.get("snapshot") === snapshot.id
                            ? link(
                                result.snapshot,
                                query.get("ticket") ?? undefined,
                                session.auth.serverUrl,
                              )
                            : current;
                        });
                        await refresh();
                      })
                    }
                  >
                    현재 문서로 새 버전 게시
                  </button>
                  {snapshot.visibility === "ticket" && (
                    <button
                      disabled={busy || !admin}
                      onClick={() =>
                        void act(async () => {
                          const value = await api<{ ticket: string }>(
                            `/snapshots/${snapshot.id}/ticket`,
                            session.auth.token,
                            "POST",
                            {},
                          );
                          setCreatedLink(
                            link(
                              snapshot,
                              value.ticket,
                              session.auth.serverUrl,
                            ),
                          );
                        })
                      }
                    >
                      기존 링크 회수하고 새 링크 발급
                    </button>
                  )}
                  <button
                    disabled={busy || !admin}
                    onClick={() =>
                      void act(async () => {
                        await api(
                          `/snapshots/${snapshot.id}`,
                          session.auth.token,
                          "DELETE",
                        );
                        setCreatedLink("");
                        await refresh();
                      })
                    }
                  >
                    공유 회수
                  </button>
                </>
              )}
            </article>
          ))}
        </div>
        {!snapshots.length && !busy && (
          <p className="history-notice">아직 게시한 고정 버전이 없습니다.</p>
        )}
      </section>
    </Dialog>
  );
}

export default function SnapshotView() {
  const [accountOpen, setAccountOpen] = useState(() =>
    new URLSearchParams(location.search).has("oidc"),
  );
  const query = new URLSearchParams(location.hash.slice(1)),
    id = query.get("snapshot") ?? "",
    generation = String(Number(query.get("generation") ?? "1")),
    ticket = query.get("ticket");
  const [document, setDocument] = useState<Published | null>(null),
    [html, setHtml] = useState(""),
    [warnings, setWarnings] = useState<string[]>([]),
    [error, setError] = useState(""),
    [scale, setScale] = useState(1),
    [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(true),
    [downloading, setDownloading] = useState(false);
  const endpoint = `/api/snapshots/${encodeURIComponent(id)}/versions/${encodeURIComponent(generation)}`;
  const headers = () => {
    const auth = readAuth();
    return {
      ...(ticket ? { "X-Snapshot-Ticket": ticket } : {}),
      ...(auth && normalizeServerUrl(auth.serverUrl) === location.origin
        ? { Authorization: `Bearer ${auth.token}` }
        : {}),
    };
  };
  useEffect(() => {
    let active = true,
      checking = false,
      renderedOnce = false;
    const abort = new AbortController();
    setDocument(null);
    setHtml("");
    setWarnings([]);
    setError("");
    setLoading(true);
    const refresh = async () => {
      if (checking) return;
      checking = true;
      try {
        if (
          !/^[a-zA-Z0-9-]{1,128}$/.test(id) ||
          !Number.isInteger(Number(generation)) ||
          Number(generation) < 1 ||
          Number(generation) > 100 ||
          (ticket?.length ?? 0) > 256
        )
          throw new Error("공유 주소의 문서 ID와 버전 번호를 확인하세요.");
        const response = await fetch(endpoint, {
          headers: headers(),
          redirect: "error",
          signal: abort.signal,
        });
        const value = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(
            value.message ?? "공유가 회수됐거나 접근 권한이 없습니다.",
          );
        if (
          value.schemaVersion !== 1 ||
          value.readOnly !== true ||
          value.snapshot?.id !== id ||
          value.snapshot?.generation !== Number(generation) ||
          typeof value.snapshot?.title !== "string"
        )
          throw new Error(
            "지원하지 않거나 손상된 고정 문서입니다. 설치 버전을 확인하세요.",
          );
        validateImport(value.objects);
        if (renderedOnce) {
          if (active) setError("");
          return;
        }
        const source = value as Published;
        const rendered = resolveCanvasObjects(source.objects).length
          ? await renderHtml(source.objects, {
              title: source.snapshot.title,
              objects: source.objects,
              signal: abort.signal,
              loadAsset: async (ref) => {
                if (
                  !ref.startsWith(`${endpoint}/assets/`) ||
                  !/^[-a-zA-Z0-9]+$/.test(
                    ref.slice(`${endpoint}/assets/`.length),
                  )
                )
                  throw new Error("공유 범위 밖의 첨부입니다.");
                const response = await fetch(ref, {
                  headers: headers(),
                  redirect: "error",
                  signal: abort.signal,
                });
                if (!response.ok)
                  throw new Error("공유 첨부를 읽을 수 없습니다.");
                return response.blob();
              },
            })
          : { html: "", warnings: [] };
        if (active) {
          setDocument(source);
          setHtml(rendered.html);
          setWarnings(rendered.warnings);
          setError("");
          renderedOnce = true;
        }
      } catch (error) {
        if (active && !abort.signal.aborted) {
          renderedOnce = false;
          setDocument(null);
          setHtml("");
          setError(message(error));
        }
      } finally {
        checking = false;
        if (active) setLoading(false);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30000);
    return () => {
      active = false;
      abort.abort();
      clearInterval(timer);
    };
  }, [endpoint, attempt, ticket, id, generation]);
  useEffect(() => {
    const refresh = () => setAttempt((value) => value + 1);
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const visible = document ? resolveCanvasObjects(document.objects) : [];
  const size = visible.length ? bounds(visible) : { width: 640, height: 360 };
  const download = async () => {
    setDownloading(true);
    try {
      const response = await fetch(`${endpoint}/download`, {
        headers: headers(),
        redirect: "error",
      });
      if (!response.ok) throw new Error("다운로드 권한을 확인하세요.");
      const value = await response.json();
      if (
        value.schemaVersion !== 1 ||
        value.snapshot?.id !== id ||
        value.snapshot?.generation !== Number(generation)
      )
        throw new Error("다운로드 문서의 버전을 확인하세요.");
      validateImport(value.objects);
      downloadFile(
        JSON.stringify(value, null, 2),
        `${(document?.snapshot.title ?? "snapshot").replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 90)}.snapshot.json`,
        "application/json",
      );
    } catch (error) {
      setError(message(error));
      setDocument(null);
      setHtml("");
    } finally {
      setDownloading(false);
    }
  };
  return (
    <main className="snapshot-view">
      <header>
        <div>
          <h1 title={document?.snapshot.title}>
            {document?.snapshot.title ?? "고정 공유"}
          </h1>
          <p>
            {Number.isInteger(Number(generation)) &&
            Number(generation) > 0 &&
            Number(generation) <= 100
              ? `게시 버전 ${generation}`
              : "공유 주소 확인 필요"}{" "}
            · 읽기 전용
          </p>
        </div>
        <a href="/">
          개인 작업으로
          <ExternalLink size={14} />
        </a>
        <button onClick={() => setAccountOpen(true)}>계정 및 협업</button>
        <button disabled={loading} onClick={() => setAttempt((v) => v + 1)}>
          <RefreshCw size={15} />
          접근 상태 확인
        </button>
        <button
          disabled={!document || downloading}
          onClick={() => void download()}
        >
          <Download size={15} />
          {downloading ? "다운로드 준비 중…" : "문서와 첨부 다운로드"}
        </button>
        <label>
          배율
          <select
            aria-label="스냅샷 배율"
            value={scale}
            onChange={(e) => setScale(Number(e.target.value))}
          >
            {[0.25, 0.5, 0.75, 1, 1.5, 2].map((n) => (
              <option key={n} value={n}>
                {n * 100}%
              </option>
            ))}
          </select>
        </label>
      </header>
      {loading && (
        <p className="snapshot-status" role="status">
          고정 문서와 첨부를 불러오는 중…
        </p>
      )}
      {error && (
        <section className="snapshot-error" role="alert">
          <h2>이 고정 버전을 열 수 없습니다</h2>
          <p>{error}</p>
          <p>
            팀원 전용 공유라면 같은 설치에 로그인한 뒤 접근 상태를 다시
            확인하세요.
          </p>
        </section>
      )}
      {warnings.length > 0 && document && (
        <details>
          <summary>이 버전의 정적 표시 안내</summary>
          <ul>
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      {document && !visible.length && (
        <section className="snapshot-empty">
          <FileText size={30} />
          <h2>표시할 캔버스 오브젝트가 없습니다</h2>
          <p>
            게시 당시 빈 캔버스이거나 문서 설정만 포함된 버전입니다. 원본은
            다운로드할 수 있습니다.
          </p>
        </section>
      )}
      {html && (
        <div
          className="snapshot-surface"
          role="region"
          aria-label="고정 캔버스 탐색"
          tabIndex={0}
        >
          <div
            style={{ width: size.width * scale, height: size.height * scale }}
          >
            <iframe
              title="고정 캔버스"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={html}
              style={{
                width: size.width,
                height: size.height,
                transform: `scale(${scale})`,
                transformOrigin: "0 0",
                border: 0,
              }}
            />
          </div>
        </div>
      )}
      {accountOpen ? (
        <AccountSettings
          auth={readAuth()}
          initialServer={location.origin}
          onAuth={(value) => {
            writeAuth(value);
            setAttempt((current) => current + 1);
          }}
          onClose={() => setAccountOpen(false)}
          onTeam={() => {
            location.href = "/";
          }}
        />
      ) : null}
    </main>
  );
}
