import { useState } from "react";
import {
  applyCssTokens,
  exportCssTokens,
  previewCssTokens,
  type TokenPreview,
} from "./cssTokens";
import type { CanvasObject, DocumentSession } from "./document";
import type { Variable, VariableValue } from "./design";

export default function TokenPanel({
  session,
  objects,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
}) {
  const [css, setCss] = useState("");
  const [preview, setPreview] = useState<TokenPreview>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const attempt = (action: () => void) => {
    setError("");
    setMessage("");
    try {
      action();
    } catch (error) {
      setError((error as Error).message);
    }
  };
  const brief = (variable?: Variable) => {
    if (!variable) return "없음";
    const show = (value: VariableValue) =>
      typeof value === "object"
        ? `→ ${preview?.changes.find((c) => c.id === value.alias)?.name ?? (objects.find((o) => o.id === value.alias)?.data.variable as Variable | undefined)?.name ?? "누락된 변수"}`
        : String(value);
    return [
      `기본: ${show(variable.value)}`,
      ...Object.values(variable.values ?? {}).map(
        (v) =>
          `${Object.entries(v.when)
            .map(([axis, choice]) => `${axis}=${choice}`)
            .join(", ")}: ${show(v.value)}`,
      ),
    ].join("\n");
  };
  return (
    <section className="design-document-section token-panel">
      <h3>CSS 토큰 연결</h3>
      <p className="fine-print">
        CSS custom properties와 디자인 변수를 비교하고 선택한 변경을 적용합니다.
        파일을 자동 수정하거나 계속 동기화하지 않습니다.
      </p>
      <button
        className="secondary"
        onClick={() =>
          attempt(() => {
            const output = exportCssTokens(objects),
              url = URL.createObjectURL(
                new Blob([output], { type: "text/css;charset=utf-8" }),
              );
            const a = document.createElement("a");
            a.href = url;
            a.download = "workanything-tokens.css";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setMessage("현재 변수·테마를 CSS로 내보냈습니다.");
          })
        }
      >
        CSS 토큰 내보내기
      </button>
      <details className="design-subdetails">
        <summary>CSS 가져오기·diff</summary>
        <label className="field-label">
          CSS 파일
          <input
            aria-label="CSS 토큰 파일"
            type="file"
            accept=".css,text/css"
            disabled={!session.editable}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 1_000_000) {
                setError("CSS 입력은 1 MB 이하로 제한합니다.");
                return;
              }
              void file
                .text()
                .then((value) => {
                  setCss(value);
                  setPreview(undefined);
                  setError("");
                })
                .catch(() => setError("CSS 파일을 읽을 수 없습니다."));
            }}
          />
        </label>
        <label className="field-label">
          CSS custom properties
          <textarea
            aria-label="CSS custom properties"
            spellCheck={false}
            rows={8}
            value={css}
            disabled={!session.editable}
            onChange={(event) => {
              setCss(event.target.value);
              setPreview(undefined);
            }}
            placeholder={
              ":root { --brand: #2559d6; --space: 16; }\n.dark { --brand: #a3c3ff; }"
            }
          />
        </label>
        <p className="fine-print">
          :root, .dark, [data-theme="dark"], [data-wa-theme-mode="dark"] 및 여러
          테마 축을 지원합니다. 단위·calc는 String으로 보존하며 @import와 임의
          선택자는 실행하지 않습니다.
        </p>
        <button
          className="secondary"
          disabled={!session.editable || !css.trim()}
          onClick={() =>
            attempt(() => {
              const next = previewCssTokens(css, objects);
              setPreview(next);
              setSelected(
                new Set(next.changes.filter((c) => c.changed).map((c) => c.id)),
              );
            })
          }
        >
          토큰 diff 확인
        </button>
        {preview ? (
          <div className="token-preview">
            {preview.warnings.map((warning) => (
              <p className="fine-print" key={warning}>
                {warning}
              </p>
            ))}
            {preview.changes.map((change) => (
              <article key={change.id}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={`${change.name} 적용`}
                    disabled={!session.editable || !change.changed}
                    checked={selected.has(change.id)}
                    onChange={(event) =>
                      setSelected((previous) => {
                        const next = new Set(previous);
                        if (event.target.checked) next.add(change.id);
                        else next.delete(change.id);
                        return next;
                      })
                    }
                  />
                  <strong>{change.name}</strong> ·{" "}
                  {change.before ? (change.changed ? "변경" : "같음") : "추가"}{" "}
                  · {change.after.type}
                </label>
                <div className="token-diff-values">
                  <pre aria-label={`${change.name} 이전 값`}>
                    {brief(change.before)}
                  </pre>
                  <span aria-hidden="true">→</span>
                  <pre aria-label={`${change.name} 적용 후 값`}>
                    {brief(change.after)}
                  </pre>
                </div>
              </article>
            ))}
            {preview.missing.length ? (
              <p className="fine-print">
                입력 CSS에 없는 변수는 유지합니다: {preview.missing.join(", ")}
              </p>
            ) : null}
            <button
              className="primary"
              disabled={!session.editable || !selected.size}
              onClick={() =>
                attempt(() => {
                  const count = applyCssTokens(session, preview, selected);
                  setPreview(undefined);
                  setMessage(
                    `${count}개 토큰 변경을 적용했습니다. 실행 취소로 되돌릴 수 있습니다.`,
                  );
                })
              }
            >
              선택한 토큰 적용
            </button>
          </div>
        ) : null}
      </details>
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
