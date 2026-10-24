import { useState, useSyncExternalStore } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { createIdeView, readIdeFile, readIdeView } from "./canvasIde";
import { patchData, reviewData } from "./dataObjects";

/** Reuse the common review links; source bytes and historical snapshots stay intact. */
export function ideReferenceLabel(
  object: CanvasObject | undefined,
  id: string,
) {
  if (!object) return `찾을 수 없는 참조 · ${id}`;
  const file = readIdeFile(object);
  if (file) return `${file.path}${file.deleted ? " · 삭제됨 · 복원 가능" : ""}`;
  const view = readIdeView(object);
  if (view?.view === "runtime")
    return `실행 entry · ${view.targetId} · ${object.title}`;
  const result = object.data.ideResult as
    { namespace?: string; snapshotId?: string } | undefined;
  if (result?.namespace === "workanything.ide-result.v1")
    return `고정 결과 · snapshot ${String(result.snapshotId ?? "").slice(0, 12)} · ${object.title}`;
  return object.title;
}

export default function CanvasIdeReferences({
  session,
  file,
}: {
  session: DocumentSession;
  file: CanvasObject;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [selected, setSelected] = useState(""),
    [error, setError] = useState("");
  const metadata = readIdeFile(file);
  if (!metadata) return null;
  const legacy =
    file.data.review !== undefined &&
    (file.data.review as { namespace?: string } | null)?.namespace !==
      "workanything.review.v1";
  const related = Object.entries(reviewData(file).relatedIds ?? {})
    .filter(([, linked]) => linked)
    .map(([id]) => id);
  const candidates = state.objects.filter((object) => {
    if (object.id === file.id || related.includes(object.id)) return false;
    const target = readIdeFile(object),
      view = readIdeView(object);
    const result = object.data.ideResult as
      { namespace?: string; projectId?: string } | undefined;
    return (
      (target?.projectId === metadata.projectId && !target.deleted) ||
      (view?.projectId === metadata.projectId && view.view === "runtime") ||
      (result?.namespace === "workanything.ide-result.v1" &&
        result.projectId === metadata.projectId)
    );
  });
  const change = (id: string, value: boolean) => {
    try {
      const current = session
        .snapshot()
        .objects.find((object) => object.id === file.id);
      if (!session.editable || !current || readIdeFile(current)?.deleted)
        throw Error("문서의 현재 편집 권한과 상태를 확인하세요.");
      if (
        current.data.review !== undefined &&
        (current.data.review as { namespace?: string } | null)?.namespace !==
          "workanything.review.v1"
      )
        throw Error("기존 검토 형식은 원형을 보존합니다.");
      if (value && !candidates.some((object) => object.id === id))
        throw Error("대상이 변경되었습니다. 다시 선택하세요.");
      if (value && related.length >= 128)
        throw Error("한 문서에 최대 128개를 연결할 수 있습니다.");
      patchData(session, file.id, {
        ...(current.data.review === undefined
          ? { "review.namespace": "workanything.review.v1" }
          : {}),
        [`review.relatedIds.${id}`]: value ? true : undefined,
      });
      setSelected("");
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "연결 변경 실패");
    }
  };
  const open = (object: CanvasObject) => {
    const target = readIdeFile(object);
    let id = object.id;
    if (target) {
      const view = session.snapshot().objects.find((item) => {
        const link = readIdeView(item);
        return (
          link?.targetId === object.id &&
          link.projectId === metadata.projectId &&
          link.view !== "runtime"
        );
      });
      if (view) id = view.id;
      else {
        if (!session.editable) {
          setError(
            "프로젝트 파일 탐색에서 이 파일의 원문을 읽을 수 있습니다. 새 캔버스 보기는 편집 권한이 필요합니다.",
          );
          return;
        }
        const created = createIdeView(
          metadata.projectId,
          object.id,
          "code",
          target.path,
        );
        created.x = file.x + file.width + 40;
        created.y = file.y;
        created.z = Math.max(0, ...state.objects.map((item) => item.z)) + 1;
        session.add(created);
        id = created.id;
      }
    }
    window.dispatchEvent(
      new CustomEvent("workanything:reveal-object", { detail: { id } }),
    );
  };
  return (
    <details className="ide-document-references">
      <summary>관련 파일·실행·고정 결과 {related.length}</summary>
      <p>
        이름이 바뀌어도 같은 대상을 연결합니다. 실행 보기를 열어도 자동으로
        실행하지 않습니다.
      </p>
      <ul>
        {related.map((id) => {
          const object = state.objects.find((item) => item.id === id);
          return (
            <li key={id}>
              <button
                type="button"
                className="text-button"
                disabled={!object}
                onClick={() => object && open(object)}
              >
                {ideReferenceLabel(object, id)}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!session.editable || legacy}
                onClick={() => change(id, false)}
              >
                연결 해제
              </button>
            </li>
          );
        })}
      </ul>
      <div className="ide-reference-actions">
        <select
          aria-label="문서에 연결할 개발 대상"
          value={selected}
          disabled={!session.editable || legacy}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="">파일·실행·고정 결과 선택</option>
          {candidates.map((object) => (
            <option key={object.id} value={object.id}>
              {ideReferenceLabel(object, object.id)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!session.editable || legacy || !selected}
          onClick={() => change(selected, true)}
        >
          문서에 연결
        </button>
      </div>
      {legacy ? (
        <p>기존 검토 데이터는 보존하며 이 형식의 연결은 변경하지 않습니다.</p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </details>
  );
}
