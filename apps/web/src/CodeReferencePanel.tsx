import { useEffect, useState } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import {
  CODE_LANGUAGES,
  CODE_REFERENCE,
  codeReference,
  validCodeReference,
  type CodeReference,
} from "./objectViews";

const labels: Record<string, string> = {
  plain: "일반 텍스트",
  javascript: "JavaScript",
  typescript: "TypeScript",
  json: "JSON",
  python: "Python",
  rust: "Rust",
  php: "PHP",
  sql: "SQL",
  html: "HTML",
  css: "CSS",
  bash: "Bash",
  csharp: "C#",
};
export default function CodeReferencePanel({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  const current = codeReference(object),
    [draft, setDraft] = useState<CodeReference>(current),
    [baseline, setBaseline] = useState(JSON.stringify(current)),
    [error, setError] = useState("");
  const foreign =
    object.data.codeReference !== undefined &&
    (object.data.codeReference as { namespace?: string })?.namespace !==
      CODE_REFERENCE;
  const changed = baseline !== JSON.stringify(current),
    editable = session.editable && !readOnly && !foreign;
  const currentKey = JSON.stringify(current);
  useEffect(() => {
    if (JSON.stringify(draft) === baseline) {
      setDraft(current);
      setBaseline(currentKey);
    }
    // Only external/current metadata changes reset a pristine form; typed drafts stay local.
  }, [currentKey]);
  const patch = <K extends keyof CodeReference>(
    key: K,
    value: CodeReference[K],
  ) => setDraft((previous) => ({ ...previous, [key]: value }));
  return (
    <section className="inspector-section" aria-label="코드 언어와 소스 참조">
      <h3>코드 언어·참조</h3>
      {foreign ? (
        <p>
          기존 확장 참조는 원형을 보존합니다. 새 코드 오브젝트에서 제품 참조를
          사용하세요.
        </p>
      ) : (
        <>
          <label className="field-label">
            코드 언어
            <select
              aria-label="코드 언어"
              disabled={!editable}
              value={draft.language}
              onChange={(event) => patch("language", event.target.value)}
            >
              {CODE_LANGUAGES.map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
          <p className="fine-print">
            JavaScript·TypeScript 구문 강조를 제공합니다. 다른 언어는 선택한
            언어를 표시하고 원문과 행 번호를 보존합니다.
          </p>
          <label className="field-label">
            저장소 식별자
            <input
              aria-label="코드 저장소 식별자"
              value={draft.repository}
              maxLength={300}
              disabled={!editable}
              placeholder="team/repository 또는 HTTPS 저장소 URL"
              onChange={(event) => patch("repository", event.target.value)}
            />
          </label>
          <label className="field-label">
            저장소 상대 파일
            <input
              aria-label="코드 상대 파일"
              value={draft.file}
              maxLength={500}
              disabled={!editable}
              placeholder="src/main.py"
              onChange={(event) => patch("file", event.target.value)}
            />
          </label>
          <div className="two-fields">
            <label className="field-label">
              시작 행
              <input
                aria-label="코드 시작 행"
                type="number"
                min={1}
                max={1000000}
                value={draft.startLine}
                disabled={!editable}
                onChange={(event) =>
                  patch("startLine", Number(event.target.value))
                }
              />
            </label>
            <label className="field-label">
              끝 행
              <input
                aria-label="코드 끝 행"
                type="number"
                min={draft.startLine}
                max={1000000}
                value={draft.endLine}
                disabled={!editable}
                onChange={(event) =>
                  patch("endLine", Number(event.target.value))
                }
              />
            </label>
          </div>
          <p className="fine-print">
            장치의 절대 경로·자격증명은 공유하지 않습니다. 이 참조는 파일을
            실행하거나 checkout을 덮어쓰지 않습니다.
          </p>
          {changed ? (
            <p role="status">
              다른 참여자가 참조를 바꿨습니다. 새 값을 읽고 변경 의도를 다시
              확인하세요.
            </p>
          ) : null}
          <div className="button-row">
            <button
              type="button"
              disabled={!editable || changed}
              onClick={() => {
                setError("");
                if (!validCodeReference(draft)) {
                  setError(
                    "언어·상대 파일·행 범위를 확인하세요. HTTPS URL에 로그인 정보/query/fragment를 넣을 수 없습니다.",
                  );
                  return;
                }
                session.undoManager.stopCapturing();
                session.update(object.id, { data: { codeReference: draft } });
                session.undoManager.stopCapturing();
                setBaseline(JSON.stringify(draft));
              }}
            >
              코드 참조 적용
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(current);
                setBaseline(JSON.stringify(current));
                setError("");
              }}
            >
              현재 참조 다시 읽기
            </button>
          </div>
          {error ? <p role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
