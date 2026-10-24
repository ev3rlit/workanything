import { useCallback, useEffect, useState } from "react";
import { FileText, Grid2X2, List, RefreshCw, Search } from "lucide-react";
import {
  api,
  authScope,
  readLocal,
  writeLocal,
  type Auth,
  type Canvas,
  type Project,
} from "./api";
import type { CanvasObject } from "./document";
import {
  CANVAS_INFO_ID,
  CANVAS_INFO_NAMESPACE,
  canvasInfo,
  recoveryKey,
  recoveryLabel,
  type CanvasInfo,
  type Recovery,
} from "./teamModel";
import "./team.css";
type Document = {
  id: string;
  title: string;
  projectId: string;
  projectTitle: string;
  role: string;
  revision: string;
  updatedAt: number;
  summary: {
    status: string;
    category: string;
    description?: string;
    metadataConflict: boolean;
    objectCount: number;
    frameCount: number;
    preview: Pick<
      CanvasObject,
      "id" | "x" | "y" | "width" | "height" | "color"
    >[];
  };
};
type Page = {
  documents: Document[];
  total: number;
  index: { pending: number; processed: number };
};
type Undo = { canvas: string; revision: string; operations: unknown[] }[];
function Preview({ document }: { document: Document }) {
  const rects = document.summary.preview;
  const minX = Math.min(0, ...rects.map((r) => r.x)),
    minY = Math.min(0, ...rects.map((r) => r.y)),
    width = Math.max(400, ...rects.map((r) => r.x + r.width)) - minX,
    height = Math.max(260, ...rects.map((r) => r.y + r.height)) - minY;
  return (
    <svg
      viewBox={`${minX - 24} ${minY - 24} ${width + 48} ${height + 48}`}
      className="document-preview"
      aria-hidden="true"
    >
      {rects.map((r) => (
        <rect
          key={r.id}
          x={r.x}
          y={r.y}
          width={r.width}
          height={r.height}
          rx={5}
          fill={/^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : "#e7edfa"}
          stroke="#becbe2"
        />
      ))}
      {!rects.length ? (
        <text x="200" y="130" textAnchor="middle" fill="#718096">
          빈 캔버스
        </text>
      ) : null}
    </svg>
  );
}
export default function Dashboard({
  auth,
  projects,
  onOpen,
  onCreate,
}: {
  auth: Auth;
  projects: Project[];
  onOpen: (canvas: Canvas) => void;
  onCreate: (category: "board" | "design-system") => void;
}) {
  const [page, setPage] = useState<Page>({
      documents: [],
      total: 0,
      index: { pending: 0, processed: 0 },
    }),
    [status, setStatus] = useState("all"),
    [category, setCategory] = useState("all"),
    [project, setProject] = useState("all"),
    [search, setSearch] = useState(""),
    [sort, setSort] = useState("updated"),
    [layout, setLayout] = useState(() =>
      readLocal<"grid" | "list">("workanything.dashboard.layout", "grid"),
    ),
    [selected, setSelected] = useState<string[]>([]),
    [offset, setOffset] = useState(0),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [undo, setUndo] = useState<Undo>([]),
    [recent, setRecent] = useState(false);
  const records = readLocal<Record<string, Recovery>>(
    recoveryKey(authScope(auth)),
    {},
  );
  const recentIds = Object.entries(records)
    .filter(([, r]) => r && Number.isFinite(r.visitedAt))
    .sort((a, b) => b[1].visitedAt - a[1].visitedAt)
    .slice(0, 500)
    .map(([id]) => id)
    .join(",");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const q = new URLSearchParams({
        status,
        category,
        search,
        sort: recent ? "recent" : sort,
        ...(recent ? { ids: recentIds } : {}),
        offset: String(offset),
        limit: "36",
        ...(project !== "all" ? { projectId: project } : {}),
      });
      let value = await api<Page>(`/dashboard?${q}`, auth.token);
      if (signal?.aborted) return;
      // The bounded server rebuild advances old/restored indexes; no document bytes are replaced.
      for (let batch = 0; value.index.pending > 0 && batch < 16; batch++) {
        value = await api<Page>(`/dashboard?${q}`, auth.token);
        if (signal?.aborted) return;
      }
      setPage(value);
      setError("");
    },
    [
      status,
      category,
      search,
      sort,
      offset,
      project,
      auth.token,
      recent,
      recentIds,
    ],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        void load(controller.signal).catch((err) => {
          if (!controller.signal.aborted) setError(err.message);
        }),
      180,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load]);
  useEffect(() => {
    setOffset(0);
    setSelected([]);
  }, [status, category, search, sort, project, recent]);
  const documents = page.documents;
  const mutate = async (change: Partial<CanvasInfo>) => {
    setBusy(true);
    setError("");
    const inverse: Undo = [],
      failures: string[] = [];
    for (const id of selected) {
      const item = page.documents.find((d) => d.id === id);
      if (!item) continue;
      try {
        const doc = await api<{ objects: CanvasObject[]; revision: string }>(
            `/canvases/${id}`,
            auth.token,
          ),
          previous = doc.objects.find((o) => o.id === CANVAS_INFO_ID),
          info = canvasInfo(doc.objects);
        if (info.conflict) throw Error("예약 ID의 기존 원문 충돌");
        const data = {
            ...(previous?.data ?? {}),
            canvasInfo: { ...info.value, ...change },
          },
          operation = previous
            ? { type: "patch", id: CANVAS_INFO_ID, changes: { data } }
            : {
                type: "create",
                object: {
                  id: CANVAS_INFO_ID,
                  kind: "canvas-info",
                  title: "문서 분류",
                  x: 0,
                  y: 0,
                  width: 1,
                  height: 1,
                  data,
                },
              };
        const result = await api<{ revision: string }>(
          `/canvases/${id}/commands`,
          auth.token,
          "POST",
          {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: crypto.randomUUID(),
            expectedRevision: doc.revision,
            operations: [operation],
          },
        );
        inverse.push({
          canvas: id,
          revision: result.revision,
          operations: [
            previous
              ? {
                  type: "patch",
                  id: CANVAS_INFO_ID,
                  changes: { data: previous.data },
                }
              : { type: "delete", id: CANVAS_INFO_ID },
          ],
        });
      } catch (err) {
        failures.push(
          `${item.title}: ${err instanceof Error ? err.message : "변경 실패"}`,
        );
      }
    }
    setUndo(inverse);
    setNotice(
      `${inverse.length}개 문서 분류 변경. ${failures.length ? failures.join(" · ") : "공통 문서에 저장했습니다."}`,
    );
    setBusy(false);
    await load().catch((err) => setError(err.message));
  };
  const undoClassification = async () => {
    setBusy(true);
    const failures: string[] = [];
    let count = 0;
    for (const item of undo) {
      try {
        await api(`/canvases/${item.canvas}/commands`, auth.token, "POST", {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: crypto.randomUUID(),
          expectedRevision: item.revision,
          operations: item.operations,
        });
        count++;
      } catch {
        failures.push(item.canvas);
      }
    }
    setUndo([]);
    setBusy(false);
    setNotice(
      `${count}개 분류를 되돌렸습니다.${failures.length ? ` ${failures.length}개는 이후 변경/권한 때문에 보존했습니다.` : ""}`,
    );
    await load().catch((err) => setError(err.message));
  };
  return (
    <section className="team-dashboard" aria-label="문서함">
      <header className="dashboard-heading">
        <div>
          <p className="eyebrow">WORKSPACE</p>
          <h1>팀의 문서</h1>
          <p>최근 작업과 다음 아이디어를 이어 가세요.</p>
        </div>
        <div className="team-actions">
          <button
            className="secondary"
            onClick={() => onCreate("design-system")}
            disabled={!projects.some((p) => p.role !== "viewer")}
          >
            새 디자인 시스템
          </button>
          <button
            className="primary"
            onClick={() => onCreate("board")}
            disabled={!projects.some((p) => p.role !== "viewer")}
          >
            새 초안
          </button>
        </div>
      </header>
      <div className="dashboard-tabs" role="group" aria-label="문서 범위">
        {[
          ["all", "모든 문서"],
          ["recent", "이 기기 최근"],
          ["draft", "초안"],
          ["design-system", "디자인 시스템"],
          ["archived", "보관함"],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={
              value === "recent"
                ? recent
                : !recent &&
                  (value === "design-system"
                    ? category === "design-system"
                    : category === "all" && status === value)
            }
            onClick={() => {
              setRecent(value === "recent");
              setStatus(["draft", "archived"].includes(value) ? value : "all");
              setCategory(value === "design-system" ? value : "all");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="dashboard-filters">
        <label className="dashboard-search">
          <Search size={16} />
          <input
            aria-label="문서 제목 검색"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="문서 제목 검색"
          />
        </label>
        <select
          aria-label="문서 프로젝트"
          value={project}
          onChange={(e) => setProject(e.target.value)}
        >
          <option value="all">모든 프로젝트</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <select
          aria-label="문서 정렬"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="updated">최근 변경순</option>
          <option value="oldest">오래된 변경순</option>
          <option value="title">이름 오름차순</option>
          <option value="title-desc">이름 내림차순</option>
        </select>
        <button
          aria-label="격자 보기"
          aria-pressed={layout === "grid"}
          onClick={() => {
            setLayout("grid");
            writeLocal("workanything.dashboard.layout", "grid");
          }}
        >
          <Grid2X2 size={18} />
        </button>
        <button
          aria-label="목록 보기"
          aria-pressed={layout === "list"}
          onClick={() => {
            setLayout("list");
            writeLocal("workanything.dashboard.layout", "list");
          }}
        >
          <List size={18} />
        </button>
        <button
          aria-label="문서함 새로고침"
          onClick={() => void load().catch((err) => setError(err.message))}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      {error ? (
        <p className="error-banner" role="alert">
          {error}{" "}
          <button
            onClick={() => void load().catch((err) => setError(err.message))}
          >
            다시 연결
          </button>
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="team-notice">
          {notice}
          {undo.length ? (
            <button onClick={() => void undoClassification()} disabled={busy}>
              이번 분류 되돌리기
            </button>
          ) : null}
        </p>
      ) : null}
      <div className="dashboard-batch">
        <label>
          <input
            type="checkbox"
            aria-label="현재 목록 전체 선택"
            checked={
              documents.length > 0 &&
              documents.every((d) => selected.includes(d.id))
            }
            onChange={(e) =>
              setSelected(e.target.checked ? documents.map((d) => d.id) : [])
            }
          />
          {selected.length
            ? `${selected.length}개 선택`
            : `${page.total}개 문서`}
        </label>
        {selected.length ? (
          <>
            <button
              disabled={busy}
              onClick={() => void mutate({ status: "archived" })}
            >
              보관
            </button>
            <button
              disabled={busy}
              onClick={() => void mutate({ status: "active" })}
            >
              작업 중으로 복구
            </button>
            <button
              disabled={busy}
              onClick={() => void mutate({ status: "draft" })}
            >
              초안으로
            </button>
            <button
              disabled={busy}
              onClick={() => void mutate({ category: "design-system" })}
            >
              디자인 시스템으로
            </button>
          </>
        ) : null}
      </div>
      <div className={`document-collection document-${layout}`}>
        {documents.map((d) => (
          <article
            key={d.id}
            className={`document-card ${selected.includes(d.id) ? "selected" : ""}`}
          >
            <label className="document-check">
              <input
                type="checkbox"
                aria-label={`${d.title} 선택`}
                checked={selected.includes(d.id)}
                onChange={(e) =>
                  setSelected((v) =>
                    e.target.checked
                      ? [...v, d.id]
                      : v.filter((id) => id !== d.id),
                  )
                }
              />
            </label>
            <button
              className="document-open"
              aria-label={`${d.title} 열기`}
              aria-describedby={
                d.summary.description ? `canvas-description-${d.id}` : undefined
              }
              onClick={() =>
                onOpen({ id: d.id, title: d.title, projectId: d.projectId })
              }
            >
              <Preview document={d} />
              <div className="document-description">
                <h2>
                  <FileText size={17} />
                  {d.title}
                </h2>
                <p>
                  {d.projectTitle} ·{" "}
                  {d.summary.category === "design-system"
                    ? "디자인 시스템"
                    : d.summary.status === "draft"
                      ? "초안"
                      : d.summary.status === "archived"
                        ? "보관됨"
                        : "캔버스"}
                </p>
                <p>
                  {d.summary.objectCount}개 오브젝트 · {d.summary.frameCount}개
                  프레임
                </p>
                {d.summary.description ? (
                  <p
                    className="document-summary-description"
                    id={`canvas-description-${d.id}`}
                    title={d.summary.description}
                  >
                    {d.summary.description}
                  </p>
                ) : null}
                <small>
                  변경 {new Date(d.updatedAt * 1000).toLocaleString("ko-KR")}
                </small>
              </div>
            </button>
            <p
              className="document-recovery"
              title={
                records[d.id]
                  ? `이 기기 마지막 확인 ${new Date(records[d.id].checkedAt).toLocaleString("ko-KR")}`
                  : undefined
              }
            >
              {recoveryLabel(records[d.id], d.revision)}
            </p>
            {d.summary.metadataConflict ? (
              <p className="field-error">분류 충돌 · 원본 보존</p>
            ) : null}
          </article>
        ))}
      </div>
      {!documents.length ? (
        <div className="dashboard-empty">
          <FileText size={32} />
          <h2>
            {recent
              ? "이 기기에 열어 본 문서가 없습니다"
              : "해당하는 문서가 없습니다"}
          </h2>
          <p>다른 범위를 선택하거나 새 초안에서 시작하세요.</p>
        </div>
      ) : null}
      <footer className="dashboard-footer">
        <button
          disabled={!offset}
          onClick={() => setOffset(Math.max(0, offset - 36))}
        >
          이전
        </button>
        <span>
          {offset + 1}–{Math.min(offset + 36, page.total)} / {page.total}
        </span>
        <button
          disabled={offset + 36 >= page.total}
          onClick={() => setOffset(offset + 36)}
        >
          다음
        </button>
        <button
          onClick={() => {
            setBusy(true);
            void api("/dashboard/rebuild", auth.token, "POST")
              .then(() => load())
              .catch((err) => setError(err.message))
              .finally(() => setBusy(false));
          }}
          disabled={busy}
        >
          목록 색인 재생성
        </button>
      </footer>
      <p className="dashboard-footnote">
        복구 표시는 이 기기의 마지막 확인 기록입니다. 문서를 열면 현재 서버·기기
        저장과 권한을 다시 확인합니다. 색인 재생성은 원본 문서를 변경하지
        않습니다.
        {page.index.pending
          ? ` ${page.index.pending}개 색인 대기 · 새로고침으로 계속합니다.`
          : ""}
      </p>
    </section>
  );
}
