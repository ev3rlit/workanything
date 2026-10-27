import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CanvasObject, DocumentSession } from "./document";
import { scopedLocalKey } from "./api";
import {
  readUiDesign,
  resolveUiDesign,
  validateUiDesign,
  type UiDesign,
} from "./uiDesign";

export default function UiDesignSourceEditor({
  object,
  session,
  onClose,
}: {
  object: CanvasObject;
  session: DocumentSession;
  onClose: () => void;
}) {
  const draftKey = scopedLocalKey(
    "ui-design-source-draft",
    session.auth,
    session.canvasId,
    object.id,
  );
  const [restored] = useState(() => {
    try {
      const value = JSON.parse(localStorage.getItem(draftKey) ?? "null");
      return typeof value?.baseline === "string" &&
        typeof value?.source === "string"
        ? (value as { baseline: string; source: string })
        : null;
    } catch {
      return null;
    }
  });
  const [baseline, setBaseline] = useState(
    () => restored?.baseline ?? JSON.stringify(object.data.uiDesign),
  );
  const [source, setSource] = useState(
    () => restored?.source ?? JSON.stringify(object.data.uiDesign, null, 2),
  );
  const dirty = source !== JSON.stringify(JSON.parse(baseline), null, 2);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const stash = (value: string) => {
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ baseline, source: value }),
      );
      return true;
    } catch {
      setError(
        "임시 원문을 저장할 공간이 없습니다. 입력은 편집기에 유지했습니다. 원문을 복사하거나 문서에 저장한 뒤 닫으세요.",
      );
      return false;
    }
  };
  const close = () => {
    if (!dirty || stash(source)) onClose();
  };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      previous?.focus();
    };
  }, []);
  const save = () => {
    try {
      const current = session
        .snapshot()
        .objects.find((item) => item.id === object.id);
      if (!current || !session.editable || current.data.locked)
        throw Error(
          "현재 시안의 편집 권한이 없습니다. 입력한 원문은 유지됩니다.",
        );
      if (JSON.stringify(current.data.uiDesign) !== baseline)
        throw Error(
          "다른 작성자가 원문을 수정했습니다. 입력을 복사해 보관하고 최신 원문과 비교하세요.",
        );
      const design = JSON.parse(source) as UiDesign;
      const issues = validateUiDesign(design);
      if (issues.length) throw Error(issues.join("\n"));
      const candidate = {
        ...current,
        data: { ...current.data, uiDesign: design },
      };
      resolveUiDesign(
        candidate,
        session
          .snapshot()
          .objects.map((item) => (item.id === current.id ? candidate : item)),
      );
      session.undoManager.stopCapturing();
      session.replaceData(object.id, candidate.data);
      session.undoManager.stopCapturing();
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* The committed document remains saved even if optional draft storage is unavailable. */
      }
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const design = readUiDesign(object);
  const connections = Object.entries({
    ...design?.elements,
    ...design?.overrides,
  }).flatMap(([id, element]) =>
    Object.entries(element.on ?? {}).flatMap(([event, actions]) =>
      (actions ?? [])
        .filter((action) => action.type === "navigate")
        .map((action) => ({ id, event, target: action.target })),
    ),
  );
  return createPortal(
    <dialog
      className="ui-design-source"
      ref={dialog}
      aria-label="시안 원문과 연결"
      onCancel={(event) => {
        event.preventDefault();
        if (dirty) {
          if (stash(source))
            setError(
              "저장 전 원문을 이 기기에 보관했습니다. 계속 편집하거나 임시 보관하고 닫을 수 있습니다.",
            );
        } else onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <header>
        <div>
          <h2>시안 원문과 연결</h2>
          <p>
            Tailwind 반응형 원문을 편집합니다. 상태 변형의 공통 화면과 전환
            대상도 여기에서 복구할 수 있습니다.
          </p>
        </div>
        <button onClick={close} aria-label="시안 원문 닫기">
          {dirty ? "임시 보관하고 닫기" : "닫기"}
        </button>
      </header>
      <div className="ui-design-source-body">
        <section aria-label="화면 연결 목록">
          <h3>화면 연결</h3>
          {design?.baseId ? (
            <p>
              공통 화면:{" "}
              {session
                .snapshot()
                .objects.find((item) => item.id === design.baseId)?.title ??
                "삭제된 화면"}{" "}
              · {design.baseId}
            </p>
          ) : null}
          {connections.length ? (
            <ul>
              {connections.map((connection, index) => (
                <li key={index}>
                  {connection.id} · {connection.event} →{" "}
                  {session
                    .snapshot()
                    .objects.find((item) => item.id === connection.target)
                    ?.title ?? "연결 대상 없음"}
                  <code>{connection.target}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p>아직 화면 이동 연결이 없습니다.</p>
          )}
          <h3>사용 가능한 화면</h3>
          <ul>
            {session
              .snapshot()
              .objects.filter((item) => item.kind === "ui-design")
              .map((item) => (
                <li key={item.id}>
                  {item.title}
                  <code>{item.id}</code>
                </li>
              ))}
          </ul>
        </section>
        <label>
          원문 JSON
          <textarea
            aria-label="UI 시안 원문 JSON"
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              stash(event.target.value);
            }}
            spellCheck={false}
            readOnly={!session.editable || Boolean(object.data.locked)}
          />
        </label>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <footer>
        {dirty ? (
          <button
            onClick={() => {
              const current = session
                .snapshot()
                .objects.find((item) => item.id === object.id);
              if (!current) return;
              try {
                localStorage.removeItem(draftKey);
                setBaseline(JSON.stringify(current.data.uiDesign));
                setSource(JSON.stringify(current.data.uiDesign, null, 2));
                setError("");
              } catch {
                setError("임시 원문 정리에 실패했습니다. 입력을 유지합니다.");
              }
            }}
          >
            임시 원문 버리고 다시 읽기
          </button>
        ) : null}
        <span>저장한 변경은 실행 취소할 수 있습니다.</span>
        <button
          onClick={save}
          disabled={!session.editable || Boolean(object.data.locked)}
        >
          원문 저장
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
