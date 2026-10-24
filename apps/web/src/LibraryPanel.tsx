import { useState } from "react";
import { api, type Project, type Canvas } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import {
  applyLibrary,
  clearLibraryConnection,
  collectLibrary,
  insertLibraryComponent,
  libraryComponents,
  libraryRecord,
  libraryMember,
  libraryOrigins,
  loadLibraryCanvas,
  previewLibrary,
  readLibraryPackage,
  type LibraryPreview,
  type LibrarySource,
} from "./libraries";
import { downloadFile } from "./importExport";
type CatalogEntry = {
  id: string;
  title: string;
  status: string;
  scope: string;
  package?: string;
  sha256?: string;
  license?: string;
  version?: string;
};

export default function LibraryPanel({
  session,
  objects,
  projectId,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
  projectId: string;
}) {
  const [projects, setProjects] = useState<Project[]>([]),
    [canvases, setCanvases] = useState<Canvas[]>([]),
    [sourceProject, setSourceProject] = useState(""),
    [sourceCanvas, setSourceCanvas] = useState("");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [source, setSource] = useState<LibrarySource>(),
    [namespace, setNamespace] = useState(""),
    [existingId, setExistingId] = useState<string>(),
    [preview, setPreview] = useState<LibraryPreview>();
  const [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [overwrite, setOverwrite] = useState(false),
    [disconnect, setDisconnect] = useState("");
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const run = async (action: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const selectSource = (next: LibrarySource) => {
    setSource(next);
    setPreview(undefined);
    if (!existingId)
      setNamespace(next.title.replace(/[^\p{L}\p{N}_-]/gu, "-").slice(0, 48));
  };
  const installed = objects.filter(
    (o) => o.kind === "library" && libraryRecord(o)?.schemaVersion === 1,
  );
  return (
    <section className="design-document-section library-panel">
      <h3>UI 라이브러리</h3>
      {objects
        .filter((object) => object.kind === "library" && !libraryRecord(object))
        .map((object) => (
          <p className="field-error" key={object.id}>
            지원하지 않는 라이브러리 기록: {object.title}. 원문을 보존했으며
            버전을 확인한 뒤 다시 가져오세요.
          </p>
        ))}
      <p className="fine-print">
        컴포넌트·변수·테마·폰트를 버전에 고정해 이 문서에 가져옵니다. 원본
        갱신은 diff를 확인한 뒤 적용합니다. 원본 권한이 회수되어도 복제한 고정
        버전과 첨부는 남습니다.
      </p>
      <button
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const response = await fetch("/libraries/catalog.json");
            if (!response.ok)
              throw Error("기본 라이브러리 목록을 읽을 수 없습니다.");
            const value = await response.json();
            if (value.schemaVersion !== 1 || !Array.isArray(value.libraries))
              throw Error("지원하지 않는 라이브러리 목록입니다.");
            setCatalog(value.libraries);
          })
        }
      >
        기본 라이브러리 보기
      </button>
      {catalog.map((entry) => (
        <div className="library-catalog-entry" key={entry.id}>
          <strong>{entry.title}</strong>
          <p className="fine-print">{entry.scope}</p>
          {entry.status === "available" ? (
            <button
              disabled={busy || !session.editable}
              onClick={() =>
                void run(async () => {
                  if (
                    !entry.package ||
                    !/^\/libraries\/[\w-]+\.json$/.test(entry.package)
                  )
                    throw Error("잘못된 라이브러리 package 경로입니다.");
                  const response = await fetch(entry.package);
                  if (!response.ok)
                    throw Error("라이브러리 package를 읽을 수 없습니다.");
                  const text = await response.text();
                  const hash = [
                    ...new Uint8Array(
                      await crypto.subtle.digest(
                        "SHA-256",
                        new TextEncoder().encode(text),
                      ),
                    ),
                  ]
                    .map((b) => b.toString(16).padStart(2, "0"))
                    .join("");
                  if (hash !== entry.sha256)
                    throw Error("라이브러리 package 무결성이 맞지 않습니다.");
                  const next = await readLibraryPackage(text);
                  setExistingId(undefined);
                  setNamespace(entry.id);
                  setSource(next);
                  setPreview(await previewLibrary(session, next, entry.id));
                })
              }
            >
              {entry.title} 설치 diff
            </button>
          ) : (
            <small>원본 확인 대기</small>
          )}
        </div>
      ))}
      <label className="field-label">
        라이브러리 자산 검색
        <input
          aria-label="라이브러리 자산 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {installed.map((object) => {
        const record = libraryRecord(object)!,
          components = libraryComponents(objects, object.id).filter((o) =>
            o.title.toLowerCase().includes(query.toLowerCase()),
          );
        return (
          <article className="library-installed" key={object.id}>
            <header>
              <strong>{record.namespace}</strong>
              <small title={record.source.revision}>
                고정 버전 {record.source.revision.slice(0, 12)}
              </small>
            </header>
            <p className="fine-print">
              {record.source.title} ·{" "}
              {record.source.canvasId
                ? "자체 서버 문서 연결"
                : "파일에서 가져온 버전"}
            </p>
            {record.source.provenance ? (
              <p className="fine-print">
                출처 {record.source.provenance.name} ·{" "}
                {record.source.provenance.version} ·{" "}
                {record.source.provenance.license}
              </p>
            ) : null}
            {components.map((component) => (
              <div className="library-entry" key={component.id}>
                <span>{component.title}</span>
                <button
                  disabled={!session.editable || busy}
                  onClick={() =>
                    void run(() => {
                      insertLibraryComponent(session, component.id);
                      setMessage(
                        "라이브러리 원본을 참조하는 인스턴스를 배치했습니다.",
                      );
                    })
                  }
                  aria-label={`${component.title} 연결 인스턴스`}
                >
                  연결 삽입
                </button>
                <button
                  disabled={!session.editable || busy}
                  onClick={() =>
                    void run(() => {
                      insertLibraryComponent(session, component.id, true);
                      setMessage(
                        "현재 표현을 독립 프레임으로 복사했습니다. 원본·변수 갱신을 따르지 않습니다.",
                      );
                    })
                  }
                  aria-label={`${component.title} 독립 복사`}
                >
                  독립 복사
                </button>
              </div>
            ))}
            <p className="fine-print">
              변수{" "}
              {objects
                .filter(
                  (o) =>
                    o.kind === "variable" &&
                    libraryMember(o)?.libraryId === object.id,
                )
                .map((o) => o.title)
                .join(", ") || "없음"}{" "}
              · 누락 정의 {record.removed.length}개
            </p>
            <div className="library-actions">
              {record.source.canvasId ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const next = await loadLibraryCanvas(
                        session,
                        record.source.canvasId!,
                      );
                      setExistingId(object.id);
                      setNamespace(record.namespace);
                      setSource(next);
                      setOverwrite(false);
                      setPreview(
                        await previewLibrary(
                          session,
                          next,
                          record.namespace,
                          object.id,
                        ),
                      );
                    })
                  }
                >
                  원본 갱신 확인
                </button>
              ) : null}
              <button
                disabled={!session.editable || busy}
                onClick={() => {
                  setExistingId(object.id);
                  setNamespace(record.namespace);
                  setSource(undefined);
                  setPreview(undefined);
                  setMessage(
                    "아래에서 새 원본 문서 또는 파일을 선택하세요. 원본 ID가 달라진 정의는 추가·누락으로 표시합니다.",
                  );
                }}
              >
                원본 다시 연결
              </button>
              <button
                disabled={!session.editable || busy}
                onClick={() => setDisconnect(object.id)}
              >
                연결 해제
              </button>
            </div>
            {disconnect === object.id ? (
              <div className="library-confirm">
                <p>
                  고정 정의를 이 문서의 컴포넌트·변수로 유지하고 원격 갱신
                  연결을 제거합니다. 인스턴스는 로컬 원본을 계속 참조합니다.
                </p>
                <button
                  onClick={() =>
                    void run(() => {
                      clearLibraryConnection(session, object.id);
                      setDisconnect("");
                      setMessage("정의를 보존하고 연결을 해제했습니다.");
                    })
                  }
                >
                  정의 보존 후 연결 해제
                </button>
                <button onClick={() => setDisconnect("")}>취소</button>
              </div>
            ) : null}
          </article>
        );
      })}
      <details className="design-subdetails" open={!!existingId}>
        <summary>
          {existingId ? "라이브러리 원본 다시 연결" : "라이브러리 가져오기"}
        </summary>
        {existingId ? (
          <button
            onClick={() => {
              setExistingId(undefined);
              setSource(undefined);
              setPreview(undefined);
              setNamespace("");
            }}
          >
            새 라이브러리로 가져오기
          </button>
        ) : null}
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setProjects(
                (
                  await api<{ projects: Project[] }>(
                    "/projects",
                    session.auth.token,
                  )
                ).projects,
              );
              if (sourceProject)
                setCanvases(
                  (
                    await api<{ canvases: Canvas[] }>(
                      `/projects/${sourceProject}/canvases`,
                      session.auth.token,
                    )
                  ).canvases,
                );
            })
          }
        >
          접근 가능한 프로젝트 조회
        </button>
        <label className="field-label">
          원본 프로젝트
          <select
            aria-label="라이브러리 원본 프로젝트"
            value={sourceProject}
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              setSourceProject(id);
              setSourceCanvas("");
              setCanvases([]);
              if (id)
                void run(async () =>
                  setCanvases(
                    (
                      await api<{ canvases: Canvas[] }>(
                        `/projects/${id}/canvases`,
                        session.auth.token,
                      )
                    ).canvases,
                  ),
                );
            }}
          >
            <option value="">프로젝트 선택</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          원본 캔버스
          <select
            aria-label="라이브러리 원본 캔버스"
            value={sourceCanvas}
            onChange={(event) => setSourceCanvas(event.target.value)}
          >
            <option value="">캔버스 선택</option>
            {canvases
              .filter((c) => c.id !== session.canvasId)
              .map((canvas) => (
                <option key={canvas.id} value={canvas.id}>
                  {canvas.title}
                </option>
              ))}
          </select>
        </label>
        <button
          disabled={!sourceCanvas || busy}
          onClick={() =>
            void run(async () =>
              selectSource(await loadLibraryCanvas(session, sourceCanvas)),
            )
          }
        >
          라이브러리 문서 읽기
        </button>
        <label className="field-label">
          라이브러리 파일
          <input
            aria-label="UI 라이브러리 파일"
            type="file"
            accept=".json,.wa-library"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file)
                void run(async () => {
                  if (file.size > 16_000_000)
                    throw Error("라이브러리 파일이 16 MB를 넘습니다.");
                  selectSource(await readLibraryPackage(await file.text()));
                });
            }}
          />
        </label>
        {source ? (
          <>
            <p className="fine-print">
              {source.title} · {source.objects.length}개 정의 ·{" "}
              {source.revision.slice(0, 12)}. 원본 댓글·개인 투표는 재사용
              정의에 포함하지 않습니다.
            </p>
            <label className="field-label">
              라이브러리 이름
              <input
                aria-label="라이브러리 이름"
                value={namespace}
                disabled={!!existingId}
                onChange={(event) => {
                  setNamespace(event.target.value);
                  setPreview(undefined);
                }}
              />
            </label>
            <button
              disabled={!session.editable || busy}
              onClick={() =>
                void run(async () => {
                  setOverwrite(false);
                  setPreview(
                    await previewLibrary(
                      session,
                      source,
                      namespace,
                      existingId,
                    ),
                  );
                })
              }
            >
              라이브러리 diff 확인
            </button>
          </>
        ) : null}
      </details>
      {preview ? (
        <div className="library-preview">
          <h4>
            {preview.beforeRecord ? "고정 버전 갱신" : "새 라이브러리 설치"}
          </h4>
          {preview.warnings.map((warning) => (
            <p className="fine-print" key={warning}>
              {warning}
            </p>
          ))}
          {!preview.changes.length ? (
            <p>정의 변경이 없습니다. 원본 위치·버전 정보만 갱신합니다.</p>
          ) : null}
          {preview.changes.map((change) => (
            <details key={change.id}>
              <summary>
                {change.kind === "added"
                  ? "추가"
                  : change.kind === "updated"
                    ? "변경"
                    : "누락"}{" "}
                · {change.title}
                {change.localModified ? " · 로컬 수정 있음" : ""}
              </summary>
              <pre>
                {JSON.stringify(change.diff ?? { preserved: true }, null, 2)}
              </pre>
            </details>
          ))}
          {preview.changes.some((c) => c.localModified) ? (
            <label className="library-overwrite">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(event) => setOverwrite(event.target.checked)}
              />
              현재 문서에서 수정한 정의를 위 버전으로 덮어쓰기
            </label>
          ) : null}
          <button
            className="primary"
            disabled={
              !session.editable ||
              busy ||
              (preview.changes.some((c) => c.localModified) && !overwrite)
            }
            onClick={() =>
              void run(async () => {
                await applyLibrary(session, projectId, preview, overwrite);
                setPreview(undefined);
                setSource(undefined);
                setExistingId(undefined);
                setMessage(
                  "라이브러리 정의와 첨부를 고정했습니다. 실행 취소로 되돌릴 수 있습니다.",
                );
              })
            }
          >
            확인한 라이브러리 적용
          </button>
          <button disabled={busy} onClick={() => setPreview(undefined)}>
            미리보기 닫기
          </button>
        </div>
      ) : null}
      <button
        className="secondary"
        disabled={busy}
        onClick={() =>
          void run(() => {
            const source: LibrarySource = {
              format: "workanything.library.v1",
              title: "문서 디자인 라이브러리",
              revision: session.snapshot().revision,
              canvasId: session.canvasId,
              projectId,
              objects: collectLibrary(objects),
              dependencies: libraryOrigins(objects),
            };
            downloadFile(
              JSON.stringify(source, null, 2),
              "workanything.wa-library.json",
              "application/json",
            );
            setMessage(
              "라이브러리 JSON을 내보냈습니다. 다른 서버로 옮길 때는 첨부를 포함한 portable bundle을 함께 사용하세요.",
            );
          })
        }
      >
        이 문서의 라이브러리 정의 내보내기
      </button>
      {busy ? <p role="status">라이브러리 확인 중…</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="fine-print" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}
