import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { DocumentSession } from "./document";
import { readIdeFile, replaceIdeText, type IdeSnapshot } from "./canvasIde";
import {
  ideCssDeclarationEdit,
  ideCssPickRules,
  ideCssSources,
  type IdeCssRule,
} from "./canvasIdeCssSource";
import {
  clearIdeCellDraft,
  ideDraftKey,
  ideDraftSnapshot,
  restoreIdeDrafts,
  retryIdeDraftSave,
  saveIdeCellDraft,
  subscribeIdeDrafts,
} from "./canvasIdeDrafts";
import "./canvas-ide-css-inspector.css";

export type IdeStylePick = {
  requestId: string;
  matched: string[];
  computed: Record<string, string>;
  element: { tag: string; id: string; classes: string };
};
type Props = {
  session: DocumentSession;
  viewId: string;
  snapshot: IdeSnapshot;
  pick: IdeStylePick | null;
  picking: boolean;
  onPick: (rules: ReturnType<typeof ideCssPickRules>) => void;
  onCancel: () => void;
  onSource: (fileId: string, line: number, source: string) => void;
};
export default function CanvasIdeCssInspector({
  session,
  viewId,
  snapshot,
  pick,
  picking,
  onPick,
  onCancel,
  onSource,
}: Props) {
  const sources = useMemo(() => ideCssSources(snapshot), [snapshot.id]),
    [selected, setSelected] = useState("");
  const choices = sources.rules.filter((rule) =>
    pick?.matched.includes(rule.id),
  );
  const rule = choices.find((rule) => rule.id === selected) ?? choices[0];
  useEffect(() => setSelected(""), [snapshot.id, pick?.requestId]);
  return (
    <section className="ide-css-inspector" aria-label="CSS 소스 속성 편집">
      <div className="ide-css-heading">
        <strong>CSS 소스 속성</strong>
        <button
          disabled={!sources.rules.length}
          onClick={() => onPick(ideCssPickRules(sources))}
        >
          {picking ? "다시 선택" : "요소 선택"}
        </button>
        {picking ? <button onClick={onCancel}>선택 취소</button> : null}
      </div>
      <p>
        실행 화면의 요소를 고른 뒤 직접 연결한 CSS 파일의 선언을 검토합니다.
        동적 inline 스타일·JSX·중첩/컨테이너 규칙은 코드에서 편집하세요.
      </p>
      {picking ? (
        <p role="status">
          화면에서 요소를 클릭하세요. 앱의 클릭 동작은 실행하지 않습니다.
          Escape로 취소합니다.
        </p>
      ) : null}
      {pick ? (
        <p>
          선택: {pick.element.tag}
          {pick.element.id ? `#${pick.element.id}` : ""}{" "}
          {pick.element.classes ? `.${pick.element.classes}` : ""}
        </p>
      ) : null}
      {pick && !choices.length ? (
        <p role="status">
          직접 link한 CSS 원문과 연결되는 선언이 없습니다. 원문은 변경하지
          않았습니다.
        </p>
      ) : null}
      {rule ? (
        <>
          <label>
            소스 규칙
            <select
              aria-label="CSS 소스 규칙"
              value={rule.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {choices.map((rule) => (
                <option key={rule.id} value={rule.id}>
                  {rule.path}:{rule.line} · {rule.selector}
                  {rule.media.length ? ` · ${rule.media.join(" / ")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <RuleForm
            key={`${snapshot.id}:${rule.id}`}
            session={session}
            viewId={viewId}
            rule={rule}
            projectId={snapshot.projectId}
            computed={pick!.computed}
            onSource={onSource}
          />
        </>
      ) : null}
      {sources.warnings.length ? (
        <details>
          <summary>소스 연결 제한 · {sources.warnings.length}</summary>
          <ul>
            {sources.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
function RuleForm({
  session,
  viewId,
  rule,
  projectId,
  computed,
  onSource,
}: {
  session: DocumentSession;
  viewId: string;
  rule: IdeCssRule;
  projectId: string;
  computed: Record<string, string>;
  onSource: Props["onSource"];
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    [property, setProperty] = useState(rule.declarations[0].id);
  const declaration =
      rule.declarations.find((value) => value.id === property) ??
      rule.declarations[0],
    key = ideDraftKey(session, viewId + ".css-source", rule.fileId),
    cell = `${rule.ruleIndex}:${declaration.id}`;
  const drafts = useSyncExternalStore(
      (callback) => subscribeIdeDrafts(key, callback),
      () => ideDraftSnapshot(key),
    ),
    [value, setValue] = useState(declaration.value),
    [base, setBase] = useState(rule.source),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    void restoreIdeDrafts(key);
  }, [key]);
  useEffect(() => {
    const saved = drafts.drafts[cell];
    setValue(saved?.value ?? declaration.value);
    setBase(saved?.source ?? rule.source);
    setError("");
  }, [key, cell, drafts.loaded]);
  const current = state.objects.find((file) => file.id === rule.fileId),
    metadata = readIdeFile(current),
    stale =
      base !== rule.source ||
      current?.text !== rule.source ||
      metadata?.projectId !== projectId;
  const preview = useMemo(() => {
    try {
      return {
        source: ideCssDeclarationEdit(rule, declaration.id, value, base),
      };
    } catch (failure) {
      return {
        error:
          failure instanceof Error ? failure.message : "CSS 값을 확인하세요.",
      };
    }
  }, [rule, declaration.id, value, base]);
  return (
    <div className="ide-css-rule-form">
      <label>
        선언
        <select
          aria-label="CSS 속성"
          value={declaration.id}
          onChange={(event) => setProperty(Number(event.target.value))}
        >
          {rule.declarations.map((declaration) => (
            <option key={declaration.id} value={declaration.id}>
              {declaration.property}
            </option>
          ))}
        </select>
      </label>
      <p>
        현재 화면 값:{" "}
        <code>
          {String(computed[declaration.property] ?? "—").slice(0, 500)}
        </code>{" "}
        · 원문: <code>{declaration.value}</code>
      </p>
      <label>
        새 원문 값
        <input
          aria-label="CSS 속성 원문 값"
          value={value}
          maxLength={16384}
          readOnly={!session.editable || !drafts.loaded || drafts.blocked}
          onChange={(event) => {
            setValue(event.target.value);
            setNotice("");
            try {
              saveIdeCellDraft(key, cell, base, event.target.value);
              setError("");
            } catch (failure) {
              setError(
                failure instanceof Error ? failure.message : "초안 보존 실패",
              );
            }
          }}
        />
      </label>
      {stale ? (
        <div className="ide-css-error" role="alert">
          CSS 원문이나 저장된 초안의 기준이 바뀌었습니다. 현재 입력은 보존했고
          적용을 멈췄습니다. 필요한 값을 복사한 뒤 새 실행에서 요소를 다시
          고르세요.
          <button
            onClick={() => {
              clearIdeCellDraft(key, cell);
              setBase(rule.source);
              setValue(declaration.value);
            }}
          >
            이 실행의 값으로 돌아가기
          </button>
        </div>
      ) : null}
      {"error" in preview ? (
        <p className="ide-css-error" role="alert">
          {preview.error}
        </p>
      ) : null}
      <details>
        <summary>파일 변경 검토</summary>
        <pre>
          {declaration.property}: {declaration.value}
          {"\n→ "}
          {value}
        </pre>
        <p>
          {rule.path} · {rule.selector} · file {rule.fileId}
        </p>
      </details>
      <div className="ide-css-actions">
        <button
          disabled={
            !session.editable ||
            !current ||
            metadata?.deleted ||
            metadata?.encoding !== "utf-8" ||
            stale ||
            "error" in preview ||
            preview.source === rule.source ||
            drafts.blocked
          }
          onClick={() => {
            try {
              if (!current || !("source" in preview)) return;
              replaceIdeText(
                session,
                rule.fileId,
                rule.source,
                preview.source!,
              );
              clearIdeCellDraft(key, cell);
              setNotice(
                "CSS 파일을 변경했습니다. 허용한 watch 세션만 새 snapshot을 실행합니다.",
              );
              setError("");
            } catch (failure) {
              setError(
                failure instanceof Error ? failure.message : "원문 변경 실패",
              );
            }
          }}
        >
          검토한 CSS 코드 변경
        </button>
        <button onClick={() => onSource(rule.fileId, rule.line, rule.source)}>
          CSS 원문 열기
        </button>
      </div>
      {error ? (
        <p role="alert" className="ide-css-error">
          {error}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {drafts.error ? (
        <p role="alert" className="ide-css-error">
          {drafts.error}
          <button onClick={() => retryIdeDraftSave(key)}>초안 다시 저장</button>
        </p>
      ) : null}
      <p>
        기기에만 보존한 입력{" "}
        {drafts.pending
          ? "저장 중…"
          : drafts.loaded && !drafts.blocked
            ? "준비됨"
            : "확인 중…"}{" "}
        · 다른 규칙이 우선하면 화면 값이 다를 수 있습니다. 전체 원문·선택자를
        코드에서 확인하세요.
      </p>
    </div>
  );
}
