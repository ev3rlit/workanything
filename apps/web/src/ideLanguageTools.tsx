import {
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { EditorActivity } from "./EditorActivity";
import type { CanvasObject, DocumentSession } from "./document";
import { createIdeView, readIdeFile } from "./canvasIde";
import { ideLanguageClient, ideLanguagePosition } from "./ideLanguageClient";
import { applyIdeLanguageRename } from "./ideLanguageModel";
import type {
  LanguageLocation,
  LanguageQuery,
  LanguageResult,
} from "./ideLanguageProtocol";
import "./ide-language.css";

export type IdeLanguageNavigate = (location: LanguageLocation) => void;
function locationCurrent(
  session: DocumentSession,
  projectId: string,
  location: LanguageLocation,
) {
  const file = session
      .snapshot()
      .objects.find((item) => item.id === location.fileId),
    metadata = readIdeFile(file);
  return (
    file &&
    metadata?.projectId === projectId &&
    !metadata.deleted &&
    file.text === location.source
  );
}
export function openIdeLanguageLocation(
  session: DocumentSession,
  ownerId: string,
  projectId: string,
  location: LanguageLocation,
  navigate?: IdeLanguageNavigate,
) {
  if (!locationCurrent(session, projectId, location))
    throw Error(
      "위치를 조회한 뒤 원문이 바뀌었습니다. 오래된 위치로 이동하지 않았습니다.",
    );
  if (navigate) {
    navigate(location);
    return;
  }
  if (!session.editable)
    throw Error("새 코드 보기를 만들 편집 권한이 없습니다.");
  const owner = session.snapshot().objects.find((item) => item.id === ownerId),
    view = createIdeView(
      projectId,
      location.fileId,
      "code",
      `${location.path}:${location.line}`,
    );
  view.x = (owner?.x ?? 80) + (owner?.width ?? 600) + 32;
  view.y = owner?.y ?? 100;
  session.add(view);
  setTimeout(
    () =>
      window.dispatchEvent(
        new CustomEvent("workanything:ide-location", {
          detail: {
            fileId: location.fileId,
            viewId: view.id,
            line: location.line,
            column: location.column,
            sourceText: location.source,
          },
        }),
      ),
    100,
  );
}
export default function IdeLanguageTools({
  session,
  file,
  viewId,
  onNavigate,
}: {
  session: DocumentSession;
  file: CanvasObject;
  viewId: string;
  onNavigate?: IdeLanguageNavigate;
}) {
  const active = useContext(EditorActivity),
    metadata = readIdeFile(file)!;
  const client = useMemo(
    () => ideLanguageClient(session, metadata.projectId),
    [session, metadata.projectId],
  );
  const state = useSyncExternalStore(client.subscribe, client.snapshot);
  const documentState = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
  );
  const [result, setResult] = useState<LanguageResult | null>(null),
    [error, setError] = useState(""),
    [newName, setNewName] = useState("");
  useEffect(() => client.acquire(), [client]);
  useEffect(() => {
    if (!active || !session.editable)
      client.stop("비활성 보기 또는 권한 변경으로 언어 도구를 종료했습니다.");
  }, [
    client,
    active,
    documentState.role,
    documentState.connection,
    session.editable,
  ]);
  useEffect(() => {
    if (!state.enabled) setResult(null);
  }, [state.enabled]);
  const run = async (action: LanguageQuery["action"]) => {
    setError("");
    try {
      const response = await client.query({
        action,
        fileId: file.id,
        position: ideLanguagePosition(session, viewId, file.id),
        ...(action === "rename" ? { newName } : {}),
      });
      setResult(response.result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "언어 요청 실패");
    }
  };
  const navigate = (location: LanguageLocation) => {
    try {
      openIdeLanguageLocation(
        session,
        viewId,
        metadata.projectId,
        location,
        onNavigate,
      );
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "위치 이동 실패");
    }
  };
  return (
    <section
      className="ide-language-tools"
      aria-label={`${metadata.path} 언어 도구`}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="ide-language-heading">
        <strong>JS/TS 언어 도구</strong>
        <button
          className="secondary"
          disabled={!active || !session.editable}
          onClick={() => (state.enabled ? client.stop() : client.start())}
        >
          {state.enabled ? "언어 도구 끄기" : "언어 도구 켜기"}
        </button>
      </div>
      <p role="status">
        {state.message}
        {state.enabled
          ? ` · TypeScript 6.0.3 · ${state.elapsedMs.toFixed(0)}ms 분석`
          : ""}
      </p>
      {state.enabled ? (
        <>
          <div className="ide-language-actions">
            <button
              className="secondary"
              disabled={!!state.busy}
              onClick={() => void run("definition")}
            >
              정의로 이동
            </button>
            <button
              className="secondary"
              disabled={!!state.busy}
              onClick={() => void run("references")}
            >
              참조 찾기
            </button>
            <button
              className="secondary"
              disabled={!!state.busy}
              onClick={() => void run("diagnostics")}
            >
              진단 새로고침
            </button>
          </div>
          <p className="ide-language-help">
            코드에서 심벌을 선택한 뒤 조회하세요. 자동완성은 입력 또는
            Ctrl+Space. JS/TS·상대 모듈·ES2022/DOM 기본 선언을 지원합니다.
            JSX·npm 유형 자동 설치·프로젝트 플러그인은 지원하지 않습니다.
          </p>
          <form
            className="ide-language-rename"
            onSubmit={(event) => {
              event.preventDefault();
              void run("rename");
            }}
          >
            <input
              aria-label={`${metadata.path} 새 식별자 이름`}
              placeholder="새 식별자 이름"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              maxLength={128}
            />
            <button className="secondary" disabled={!!state.busy || !newName}>
              이름 변경 검토
            </button>
          </form>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : null}
      {result && state.enabled ? (
        <div
          className="ide-language-results"
          data-stale={state.stale || undefined}
        >
          {state.stale ? (
            <p>소스가 바뀐 이전 결과입니다. 새로 조회하거나 다시 검토하세요.</p>
          ) : null}
          {result.kind === "definition" || result.kind === "references" ? (
            <>
              <strong>
                {result.kind === "definition" ? "정의" : "참조"}{" "}
                {result.locations.length}곳
                {result.truncated ? " · 앞 500곳 표시" : ""}
              </strong>
              <ul>
                {result.locations.map((location, index) => (
                  <li key={index}>
                    <button
                      disabled={state.stale}
                      onClick={() => navigate(location)}
                    >
                      {location.path}:{location.line}:{location.column}
                    </button>
                  </li>
                ))}
              </ul>
              {!result.locations.length ? (
                <p>
                  관리형 프로젝트 안의 위치를 찾지 못했습니다. 기본 선언·외부
                  패키지 정의는 이 보기에서 열지 않습니다.
                </p>
              ) : null}
            </>
          ) : null}
          {result.kind === "diagnostics" ? (
            <>
              <strong>
                진단 {result.diagnostics.length}개
                {result.truncated ? " · 앞 100개 표시" : ""}
              </strong>
              <ul>
                {result.diagnostics.map((diagnostic, index) => (
                  <li key={index}>
                    <button
                      disabled={state.stale}
                      onClick={() => navigate(diagnostic)}
                    >
                      {diagnostic.path}:{diagnostic.line}:{diagnostic.column} ·
                      TS{diagnostic.code} · {diagnostic.message}
                    </button>
                  </li>
                ))}
              </ul>
              {!result.diagnostics.length ? (
                <p>선택한 파일에 진단이 없습니다.</p>
              ) : null}
            </>
          ) : null}
          {result.kind === "rename" ? (
            <>
              <strong>
                {result.displayName} → {result.newName} ·{" "}
                {new Set(result.edits.map((edit) => edit.fileId)).size}파일{" "}
                {result.edits.length}곳
              </strong>
              <p>
                선택한 별칭·선언에 따라 TypeScript가 계산한 범위입니다. 문자열과
                주석은 바꾸지 않습니다.
              </p>
              <ul>
                {result.edits.map((edit, index) => (
                  <li key={index}>
                    <code>
                      {edit.path} · UTF-16 {edit.start}:{" "}
                      {result.sources
                        .find((source) => source.id === edit.fileId)
                        ?.text.slice(
                          edit.start,
                          edit.start + Math.min(edit.length, 160),
                        )}
                      {edit.length > 160 ? "…" : ""} → {edit.text}
                    </code>
                  </li>
                ))}
              </ul>
              <button
                className="secondary"
                disabled={!session.editable || state.stale}
                onClick={() => {
                  try {
                    applyIdeLanguageRename(session, result);
                    setResult(null);
                    setError("");
                  } catch (failure) {
                    setError(
                      failure instanceof Error
                        ? failure.message
                        : "이름 변경 실패",
                    );
                  }
                }}
              >
                검토한 이름 변경 적용
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
