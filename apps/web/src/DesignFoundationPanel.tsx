import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Download, FileText, Palette, RefreshCw } from "lucide-react";
import { authScope } from "./api";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { CollaborativeText } from "./content";
import { readScreen } from "./progressiveUi";
import { uiGenerationScreenHash } from "./uiGenerationContext";
import { readDesignFoundation } from "./designFoundationMetadata";
import {
  parseDesignFoundation,
  updateDesignToken,
  exportDesignFoundationTailwind,
  DESIGN_FOUNDATION_TEMPLATE,
  DesignFoundationError,
  type DesignTokenRef,
} from "./designFoundation";
import {
  applyFoundationReview,
  createDesignFoundation,
  refreshFoundationBoard,
  reviewFoundation,
  saveFoundationSource,
  type FoundationReview,
} from "./designFoundationActions";
import {
  uiLocalKey,
  uiLocalSnapshot,
  uiLocalSubscribe,
  updateUiLocal,
} from "./progressiveSession";
import "./design-foundation.css";
import { isDesignSource } from "./designSystem";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function download(
  name: string,
  text: string,
  mime = "text/plain;charset=utf-8",
) {
  const url = URL.createObjectURL(new Blob([text], { type: mime })),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const groupNames: Record<string, string> = {
  color: "색",
  fontFamily: "글꼴",
  fontSize: "글자 크기",
  fontWeight: "글자 굵기",
  lineHeight: "줄 높이",
  space: "간격",
  radius: "모서리",
  borderWidth: "테두리",
  shadow: "그림자",
  number: "기타 숫자",
};
const drafts = new Map<
  string,
  { text: string; base: string | number; error?: string }
>();
export function TokenField({
  cacheKey,
  token,
  value,
  disabled,
  onSave,
}: {
  cacheKey: string;
  token: string;
  value: string | number;
  disabled: boolean;
  onSave: (value: string | number, before: string | number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(
    () => drafts.get(cacheKey) ?? { text: String(value), base: value },
  );
  const [busy, setBusy] = useState(false);
  const dirty = draft.text !== String(value),
    stale = draft.base !== value && dirty;
  useEffect(() => {
    if (!drafts.has(cacheKey)) setDraft({ text: String(value), base: value });
  }, [cacheKey, value]);
  const change = (text: string) => {
    const next = { text, base: drafts.get(cacheKey)?.base ?? value };
    drafts.set(cacheKey, next);
    setDraft(next);
  };
  const save = async () => {
    if (!dirty || busy || disabled) return;
    const next =
      typeof value === "number"
        ? draft.text.trim()
          ? Number(draft.text)
          : NaN
        : draft.text;
    setBusy(true);
    try {
      if (typeof next === "number" && !Number.isFinite(next))
        throw Error("숫자를 입력하세요. 이전 값과 입력은 유지합니다.");
      await onSave(next, draft.base);
      drafts.delete(cacheKey);
      setDraft({ text: String(next), base: next });
    } catch (error) {
      const failed = { ...draft, error: message(error) };
      drafts.set(cacheKey, failed);
      setDraft(failed);
    } finally {
      setBusy(false);
    }
  };
  const group = token.split(".")[0];
  return (
    <div className="foundation-token-field">
      <label className="field-label">
        <span>{token}</span>
        <span className="foundation-token-input">
          {group === "color" ? (
            <span
              className="foundation-swatch"
              style={{ background: String(value) }}
              aria-label={`색 견본 ${value}`}
            />
          ) : null}
          {group === "fontFamily" || group === "shadow" ? (
            <select
              aria-label={`토큰 ${token}`}
              value={draft.text}
              disabled={disabled || busy}
              onChange={(event) => change(event.target.value)}
              onBlur={() => void save()}
            >
              {(group === "fontFamily"
                ? ["sans", "serif", "mono"]
                : ["none", "sm", "md"]
              ).map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          ) : (
            <input
              aria-label={`토큰 ${token}`}
              value={draft.text}
              disabled={disabled || busy}
              inputMode={typeof value === "number" ? "decimal" : undefined}
              onChange={(event) => change(event.target.value)}
              onBlur={() => void save()}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          )}
          {group === "color" ? (
            <input
              className="foundation-color-picker"
              type="color"
              aria-label={`토큰 ${token} 색 선택`}
              title="불투명 RGB 색 선택"
              value={
                /^#[\da-f]{6}$/i.test(draft.text)
                  ? draft.text
                  : /^#[\da-f]{3}$/i.test(draft.text)
                    ? `#${draft.text
                        .slice(1)
                        .split("")
                        .map((char) => char + char)
                        .join("")}`
                    : "#ffffff"
              }
              disabled={disabled || busy}
              onChange={(event) => change(event.target.value)}
              onBlur={() => void save()}
            />
          ) : null}
        </span>
      </label>
      {stale ? (
        <p className="field-error">
          다른 곳에서 이 토큰이 바뀌었습니다. 입력을 확인한 뒤 다시 편집하세요.
        </p>
      ) : null}
      {draft.error ? (
        <p className="field-error" role="alert">
          {draft.error}
        </p>
      ) : null}
      {dirty || draft.error ? (
        <div className="foundation-actions">
          <button
            className="secondary"
            disabled={busy || disabled || stale}
            onClick={() => void save()}
          >
            입력한 값 적용
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              drafts.delete(cacheKey);
              setDraft({ text: String(value), base: value });
            }}
          >
            최신 값 불러오기
          </button>
        </div>
      ) : null}
    </div>
  );
}

type Props = {
  session: DocumentSession;
  state: SessionStatus;
  selected: readonly string[];
  onSelectObject?: (id: string) => void;
  readOnly?: boolean;
  applicationOnly?: boolean;
};
export default function DesignFoundationPanel(props: Props) {
  return (
    <FoundationBody
      key={`${authScope(props.session.auth)}.${props.session.canvasId}.${props.selected.join(",")}`}
      {...props}
    />
  );
}
function FoundationBody({
  session,
  state,
  selected,
  onSelectObject,
  readOnly = false,
  applicationOnly = false,
}: Props) {
  const selectedObjects = state.objects.filter((object) =>
    selected.includes(object.id),
  );
  const selectedBoard = selectedObjects.find(
    (object) =>
      readDesignFoundation(object.data.designFoundation).status ===
        "supported" &&
      (object.data.designFoundation as { role?: string }).role === "board",
  );
  const initialSource = selectedObjects.find((object) =>
    isDesignSource(object),
  )?.id;
  const chosenMarker = selectedObjects
    .map((object) => readDesignFoundation(object.data.designFoundation))
    .find((value) => value.status === "supported");
  const [sourceId, setSourceId] = useState(
    initialSource ??
      (chosenMarker?.status === "supported"
        ? chosenMarker.metadata.sourceId
        : ""),
  );
  const [targetIds, setTargetIds] = useState<string[]>(
    selectedObjects
      .filter(
        (object) =>
          object.kind === "ui-screen" &&
          (object.data.designFoundation as { role?: string } | undefined)
            ?.role !== "board",
      )
      .map((object) => object.id),
  );
  const [replaceOverrides, setReplaceOverrides] = useState(false),
    [review, setReview] = useState<FoundationReview>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const sourceEditor = useRef<HTMLDetailsElement>(null),
    live = useRef(true),
    busyRef = useRef(false);
  const tokensSection = useRef<HTMLDetailsElement>(null),
    targetsSection = useRef<HTMLDetailsElement>(null);
  const localKey = uiLocalKey(session, selected[0] ?? "foundation-empty");
  const local = useSyncExternalStore(
    (callback) => uiLocalSubscribe(localKey, callback),
    () => uiLocalSnapshot(localKey),
  );
  const handledTool = useRef("");
  const source = state.objects.find(
    (object) => object.id === sourceId && isDesignSource(object),
  );
  const documents = state.objects.filter((object) => isDesignSource(object));
  const parsed = useMemo(() => {
    if (!source) return undefined;
    try {
      return { value: parseDesignFoundation(source.text) };
    } catch (error) {
      return { error, message: message(error) };
    }
  }, [source?.id, source?.text]);
  const definition = parsed?.value?.definition;
  const boards = state.objects.filter((object) => {
    const value = object.data.designFoundation as
      { role?: string; sourceId?: string } | undefined;
    return (
      object.kind === "ui-screen" &&
      value?.role === "board" &&
      value.sourceId === sourceId
    );
  });
  const mockups = state.objects.filter(
    (object) =>
      object.kind === "ui-screen" &&
      (object.data.designFoundation as { role?: string } | undefined)?.role !==
        "board",
  );
  const editable = session.editable && !readOnly;
  const staleReview =
    !!review &&
    (review.sourceId !== sourceId ||
      review.sourceText !== source?.text ||
      [...targetIds].sort().join("|") !==
        review.entries
          .map((value) => value.object.id)
          .sort()
          .join("|"));
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const run = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (error) {
      if (live.current) setError(message(error));
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(false);
    }
  };
  const openSource = () => {
    if (sourceEditor.current) {
      sourceEditor.current.open = true;
      sourceEditor.current.scrollIntoView({ block: "nearest" });
      sourceEditor.current.querySelector<HTMLElement>(".cm-content")?.focus();
    }
  };
  useEffect(() => {
    const request = local.toolRequest;
    if (
      !request?.tool.startsWith("foundation-") ||
      handledTool.current === request.id
    )
      return;
    handledTool.current = request.id;
    updateUiLocal(localKey, { toolRequest: undefined });
    if (request.tool === "foundation-source") openSource();
    else {
      const section =
        request.tool === "foundation-tokens"
          ? tokensSection.current
          : targetsSection.current;
      if (section) {
        section.open = true;
        section.scrollIntoView({ block: "nearest" });
        section.focus({ preventScroll: true });
      }
    }
  }, [local.toolRequest?.id, sourceId, !!definition]);
  useEffect(() => {
    if (
      !selectedBoard ||
      !local.selected ||
      !definition ||
      !tokensSection.current
    )
      return;
    const found = Object.entries(definition.tokens)
      .flatMap(([group, values]) =>
        Object.keys(values ?? {}).map((name) => ({
          ref: `${group}.${name}`,
          id: `foundation-${group}-${name}`,
        })),
      )
      .sort((a, b) => b.id.length - a.id.length)
      .find(
        (value) =>
          local.selected === value.id ||
          local.selected!.startsWith(`${value.id}-`),
      );
    if (!found) return;
    tokensSection.current.open = true;
    const field = tokensSection.current.querySelector<HTMLElement>(
      `[aria-label="토큰 ${found.ref}"]`,
    );
    field?.scrollIntoView({ block: "nearest" });
    field?.focus({ preventScroll: true });
  }, [local.selected, selectedBoard?.id, sourceId]);
  const boardState = (board: CanvasObject) => {
    const marker = readDesignFoundation(board.data.designFoundation);
    if (marker.status !== "supported") return "기준 정보 확인 필요";
    const stored = board.data.designFoundation as {
      sourceHash: string;
      renderHash?: string;
    };
    if (!source) return "원문 없음 · 기존 기준표 보존";
    if (!parsed?.value) return "원문 오류 · 기존 기준표 보존";
    if (stored.sourceHash !== parsed.value.hash) return "이전 버전 · 갱신 필요";
    const screen = readScreen(board);
    if (screen && stored.renderHash !== uiGenerationScreenHash(screen))
      return "기준표에 직접 변경 있음";
    return "원문 버전 일치 · 기준표 저장본";
  };
  return (
    <section
      className="inspector-section foundation-panel"
      aria-label="디자인 기준"
      aria-busy={busy}
    >
      {!applicationOnly ? (
        <>
          <h3>
            <Palette size={16} /> 디자인 기준
          </h3>
          <p className="fine-print">
            DESIGN.md의 토큰으로 기준표와 목업을 맞춥니다. 원문 수정과 목업
            적용은 각각 선택할 수 있습니다.
          </p>
          <div className="foundation-actions">
            <button
              disabled={!editable || busy}
              onClick={() =>
                void run(async () => {
                  const created = await createDesignFoundation(session);
                  if (!live.current) return;
                  setSourceId(created.source.id);
                  if (!targetIds.length) onSelectObject?.(created.source.id);
                  setNotice(
                    "DESIGN.md를 포함한 디자인 시스템 오브젝트를 추가했습니다.",
                  );
                })
              }
            >
              디자인 기준 만들기
            </button>
            {source ? (
              <button className="secondary" onClick={openSource}>
                <FileText size={14} /> 원문 편집
              </button>
            ) : null}
          </div>
          <label className="field-label">
            기준 문서
            <select
              aria-label="디자인 기준 문서"
              value={sourceId}
              disabled={busy}
              onChange={(event) => {
                setSourceId(event.target.value);
                setReview(undefined);
                setError("");
              }}
            >
              <option value="">캔버스의 DESIGN.md를 선택하세요</option>
              {sourceId && !source ? (
                <option value={sourceId}>삭제되거나 접근할 수 없는 원문</option>
              ) : null}
              {documents.map((object) => (
                <option key={object.id} value={object.id}>
                  {object.title || "이름 없는 문서"}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <p>
          적용할 목업과 변경점을 확인하세요. 직접 지정한 값은 기본 보존합니다.
        </p>
      )}
      {!source ? (
        <p className="fine-print">
          새 기준을 만들거나 기존 Markdown 문서를 선택하세요. 앱 자체의
          DESIGN.md는 자동으로 가져오지 않습니다.
        </p>
      ) : (
        <>
          {parsed?.message ? (
            <p className="field-error" role="alert">
              {parsed.message}
            </p>
          ) : null}
          {parsed?.error instanceof DesignFoundationError &&
          parsed.error.code === "missing-block" ? (
            <button
              className="secondary"
              disabled={!editable || busy}
              onClick={() =>
                void run(async () => {
                  const template = parseDesignFoundation(
                      DESIGN_FOUNDATION_TEMPLATE,
                    ),
                    block = DESIGN_FOUNDATION_TEMPLATE.slice(
                      template.range.from,
                      template.range.to,
                    );
                  const newline = source.text.includes("\r\n") ? "\r\n" : "\n";
                  await saveFoundationSource(
                    session,
                    source.id,
                    source.text,
                    (source.text.startsWith("\uFEFF") ? "\uFEFF" : "") +
                      block.replaceAll("\n", newline) +
                      newline +
                      source.text.replace(/^\uFEFF/, ""),
                  );
                  if (live.current)
                    setNotice(
                      "기존 문장을 유지하고 YAML frontmatter를 추가했습니다.",
                    );
                })
              }
            >
              YAML frontmatter 추가
            </button>
          ) : null}
          {parsed?.value && definition ? (
            <>
              {!applicationOnly ? (
                <>
                  <div className="foundation-actions">
                    {source.kind !== "design-system" ? (
                      <button
                        disabled={!editable || busy}
                        onClick={() =>
                          void run(async () => {
                            const board = await refreshFoundationBoard(
                              session,
                              source.id,
                              selectedBoard?.id ?? boards[0]?.id,
                            );
                            if (live.current) {
                              onSelectObject?.(board.id);
                              setNotice(
                                "검토한 원문으로 기준표를 갱신했습니다. 목업은 바꾸지 않았습니다.",
                              );
                            }
                          })
                        }
                      >
                        <RefreshCw size={14} />{" "}
                        {boards.length
                          ? "기준표 새로고침"
                          : "캔버스에 기준표 추가"}
                      </button>
                    ) : null}
                    <button
                      className="secondary"
                      onClick={() =>
                        download(
                          "design-tokens.css",
                          exportDesignFoundationTailwind(definition),
                          "text/css;charset=utf-8",
                        )
                      }
                    >
                      <Download size={14} /> Tailwind 토큰 저장
                    </button>
                  </div>
                  {boards.map((board) => (
                    <p className="foundation-board-status" key={board.id}>
                      <button
                        className="secondary"
                        onClick={() => {
                          onSelectObject?.(board.id);
                          updateUiLocal(uiLocalKey(session, board.id), {
                            mode: "edit",
                            previewDraft: false,
                          });
                          window.dispatchEvent(
                            new CustomEvent("workanything:reveal-object", {
                              detail: { id: board.id },
                            }),
                          );
                        }}
                      >
                        {board.title}
                      </button>
                      <span>{boardState(board)}</span>
                    </p>
                  ))}
                  <details
                    ref={tokensSection}
                    tabIndex={-1}
                    className="foundation-tokens"
                    open={!!selectedBoard}
                  >
                    <summary>토큰 편집 · {definition.name}</summary>
                    <p className="fine-print">
                      값을 확정하면 DESIGN.md만 바뀝니다. 기준표 갱신과 목업
                      적용은 아래에서 선택하세요. 글꼴은 설치된 시스템 대체
                      글꼴을 사용합니다.
                    </p>
                    {Object.entries(definition.tokens).map(
                      ([group, values]) => (
                        <fieldset disabled={!editable || busy} key={group}>
                          <legend>{groupNames[group] ?? group}</legend>
                          {Object.entries(values ?? {}).map(([name, value]) => {
                            const ref = `${group}.${name}` as DesignTokenRef;
                            return (
                              <TokenField
                                key={ref}
                                cacheKey={`${authScope(session.auth)}.${session.canvasId}.${source.id}.${ref}`}
                                token={ref}
                                value={value as string | number}
                                disabled={!editable || busy}
                                onSave={async (value, before) => {
                                  const current = session
                                    .snapshot()
                                    .objects.find(
                                      (object) =>
                                        object.id === source.id &&
                                        isDesignSource(object),
                                    );
                                  if (!current || !session.editable)
                                    throw Error(
                                      "원문 또는 편집 권한이 바뀌었습니다. 입력은 유지합니다.",
                                    );
                                  const fresh = parseDesignFoundation(
                                    current.text,
                                  );
                                  const currentValue = (
                                    fresh.definition.tokens as Record<
                                      string,
                                      Record<string, unknown>
                                    >
                                  )[group]?.[name];
                                  if (currentValue !== before)
                                    throw Error(
                                      "같은 토큰이 다른 곳에서 바뀌었습니다. 최신 값과 입력을 비교하세요.",
                                    );
                                  await saveFoundationSource(
                                    session,
                                    current.id,
                                    current.text,
                                    updateDesignToken(current.text, ref, value),
                                  );
                                }}
                              />
                            );
                          })}
                        </fieldset>
                      ),
                    )}
                  </details>
                </>
              ) : null}
              <details
                ref={targetsSection}
                tabIndex={-1}
                className="foundation-targets"
                open={applicationOnly || targetIds.length > 0}
              >
                <summary>목업에 적용 · {targetIds.length}개 선택</summary>
                {!mockups.length ? (
                  <p className="fine-print">
                    캔버스에 일반 UI 시안을 만든 뒤 적용할 수 있습니다.
                  </p>
                ) : null}
                {mockups.map((target) => {
                  const marker = target.data.designFoundation as
                    | {
                        sourceHash?: string;
                        sourceId?: string;
                        applied?: Record<string, unknown>;
                      }
                    | undefined;
                  const label =
                    marker?.sourceId === source.id
                      ? marker.sourceHash === parsed.value!.hash
                        ? "같은 기준 버전 · 개별 지정은 유지"
                        : "이전 기준 버전"
                      : marker
                        ? "다른 기준 문서"
                        : "미연결";
                  return (
                    <label className="foundation-target" key={target.id}>
                      <input
                        type="checkbox"
                        aria-label={`기준 적용 대상: ${target.title || target.id}`}
                        disabled={!editable || busy}
                        checked={targetIds.includes(target.id)}
                        onChange={(event) => {
                          setTargetIds((ids) =>
                            event.target.checked
                              ? [...ids, target.id]
                              : ids.filter((id) => id !== target.id),
                          );
                        }}
                      />
                      <span>
                        {target.title || "이름 없는 목업"}
                        <small>{label}</small>
                      </span>
                    </label>
                  );
                })}
                <label className="foundation-target">
                  <input
                    type="checkbox"
                    checked={replaceOverrides}
                    disabled={!editable || busy}
                    onChange={(event) => {
                      setReplaceOverrides(event.target.checked);
                      setReview(undefined);
                    }}
                  />
                  <span>
                    기존 직접 지정값도 토큰 값으로 바꾸기
                    <small>선택한 목업의 변경 전후를 먼저 보여줍니다.</small>
                  </span>
                </label>
                <button
                  disabled={!editable || busy || !targetIds.length}
                  onClick={() => {
                    try {
                      setReview(
                        reviewFoundation(
                          session,
                          source.id,
                          targetIds,
                          replaceOverrides,
                        ),
                      );
                      setError("");
                    } catch (error) {
                      setError(message(error));
                    }
                  }}
                >
                  변경 비교
                </button>
              </details>
            </>
          ) : null}
          {!applicationOnly ? (
            <details ref={sourceEditor} className="foundation-source">
              <summary>DESIGN.md 원문 편집</summary>
              <CollaborativeText
                session={session}
                objectId={source.id}
                markdown
                readOnly={!editable || busy}
                label="디자인 기준 원문"
              />
              <button
                className="secondary"
                onClick={() =>
                  download(
                    "DESIGN.md",
                    source.text,
                    "text/markdown;charset=utf-8",
                  )
                }
              >
                원문 저장
              </button>
            </details>
          ) : null}
        </>
      )}
      {review ? (
        <div className="foundation-review" aria-label="디자인 토큰 적용 검토">
          <h4>선택한 목업 변경 비교</h4>
          {staleReview ? (
            <p className="field-error">
              원문 또는 대상이 바뀌었습니다. 다시 비교하세요.
            </p>
          ) : null}
          {review.entries.map((entry) => (
            <details key={entry.object.id} open>
              <summary>
                {entry.object.title || "목업"} · 변경{" "}
                {entry.plan.changes.length} · 보존 {entry.plan.skipped.length}
              </summary>
              {entry.plan.changes.map((change) => (
                <div className="foundation-change" key={change.path}>
                  <code>{change.path}</code>
                  <span>
                    {change.beforePresent ? String(change.before) : "미지정"} →{" "}
                    {String(change.after)}
                  </span>
                  <small>{change.token}</small>
                </div>
              ))}
              {entry.plan.skipped.map((change) => (
                <p className="fine-print" key={change.path}>
                  {change.path}:{" "}
                  {change.reason === "binding-removed"
                    ? "토큰 연결 해제 · 현재 값 보존"
                    : "개별 지정값 보존"}
                </p>
              ))}
              {!entry.plan.changes.length ? (
                <p className="fine-print">
                  화면 값 변경 없음. 같은 값의 토큰 연결·기준 버전은 갱신합니다.
                </p>
              ) : null}
            </details>
          ))}
          <button
            disabled={!editable || busy || staleReview}
            onClick={() =>
              void run(async () => {
                await applyFoundationReview(session, review);
                if (live.current) {
                  setReview(undefined);
                  setNotice(
                    "선택한 목업에 적용했습니다. 한 번의 실행 취소로 되돌릴 수 있습니다.",
                  );
                }
              })
            }
          >
            검토한 {review.entries.length}개 목업에 적용
          </button>
        </div>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="fine-print" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
