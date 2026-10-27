import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Archive, Download, RotateCcw, Trash2 } from "lucide-react";
import { ProgressiveFrame } from "./progressiveRenderer";
import {
  sameUiContext,
  uiDraftDesignContextProposal,
} from "./uiDraftApplication";
import type { UiScreen } from "./progressiveUi";
import type { UiAlternativeV1, UiDraft } from "./progressiveSession";
import type { DeepReadonly, UiDesignContextV1 } from "./uiGenerationContext";
import "./ui-alternative-compare.css";

type Action = void | Promise<unknown>;
export type UiAlternativeCompareProps = {
  scopeKey: string;
  original: UiScreen;
  originalName?: string;
  originalRevision?: string | null;
  originalContext?: UiDesignContextV1;
  viewportFallback?: { width: number; height: number };
  active?: UiDraft;
  alternatives: readonly UiAlternativeV1[];
  selectedId?: string;
  onSelectedIdChange?: (id: string) => void;
  requestedCount?: number;
  maxResults?: 1 | 2 | 3;
  onRequestedCountChange?: (count: number) => void;
  disabled?: boolean;
  busy?: boolean;
  onPreserveActive?: (name: string) => Action;
  onRename?: (alternativeId: string, name: string) => Action;
  onRestore?: (alternativeId: string) => Action;
  onDiscard?: (alternativeId: string) => Action;
  /** undefined exports the active draft; an archive ID exports that preserved result. */
  onExport?: (alternativeId?: string) => Action;
  /** The coordinator re-reads authority/current values before any review or application. */
  onReview?: (id: string) => Action;
};
type Candidate = {
  id: string;
  archiveId?: string;
  name: string;
  screen: UiScreen;
  status: UiDraft["status"];
  source: UiDraft["source"];
  capability: UiDraft["capability"];
  runId: string;
  request?: UiDraft["request"] | UiAlternativeV1["request"];
  errors: readonly string[];
  adopted?: UiAlternativeV1["adopted"];
  manualInteractions?: true;
  requestPrompt?: string;
  variantIndex?: number;
};
const sourceName = {
  model: "실제 모델",
  fixture: "고정 예제",
  file: "가져온 출력",
};
const statusName = {
  streaming: "수신 중",
  ready: "검토 가능",
  canceled: "중단·보존",
  error: "오류·보존",
};
const scopeName = {
  "new-screen": "새 화면",
  screen: "화면 전체",
  text: "문구",
  layout: "배치",
  style: "시각 스타일",
  elements: "선택 요소",
};
const fallbackViewport = { width: 420, height: 560 };
const timeLabel = (value?: string) =>
  value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString("ko-KR")
    : "알 수 없음";
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const elementName = (screen: UiScreen, id: string) => {
  const element = screen.ui.elements[id];
  return String(
    element?.props.text ??
      element?.props.label ??
      element?.props.title ??
      element?.props.name ??
      id,
  );
};
function screenName(screen: DeepReadonly<UiScreen>) {
  const heading = Object.values(screen.ui.elements).find(
    (element) => element.type === "Heading",
  );
  return typeof heading?.props.text === "string" && heading.props.text.trim()
    ? heading.props.text
    : screen.screenId;
}
function difference(original: UiScreen, candidate: UiScreen) {
  const before = original.ui.elements,
    after = candidate.ui.elements,
    added = Object.keys(after).filter((id) => !Object.hasOwn(before, id)),
    removed = Object.keys(before).filter((id) => !Object.hasOwn(after, id)),
    changed = Object.keys(after).filter(
      (id) =>
        Object.hasOwn(before, id) && !sameUiContext(before[id], after[id]),
    );
  const fields = (
    [
      ["theme", "테마"],
      ["design", "화면 스타일"],
      ["viewport", "기준 크기"],
      ["images", "이미지"],
      ["interactions", "화면 연결"],
    ] as const
  )
    .filter(([key]) => !sameUiContext(original[key], candidate[key]))
    .map(([, label]) => label);
  return {
    added,
    removed,
    changed,
    fields,
    rootChanged: original.ui.root !== candidate.ui.root,
  };
}
const Preview = memo(function Preview({
  screen,
  title,
  actual,
  fallback,
}: {
  screen: UiScreen;
  title: string;
  actual: boolean;
  fallback: { width: number; height: number };
}) {
  const box = useRef<HTMLDivElement>(null),
    [available, setAvailable] = useState(260),
    [visible, setVisible] = useState(false);
  const width = Math.max(
      1,
      Math.round(screen.viewport?.width ?? fallback.width),
    ),
    height = Math.max(
      1,
      Math.round(screen.viewport?.height ?? fallback.height),
    ),
    scale = actual ? 1 : Math.min(1, available / width),
    hasRoot = !!screen.ui.root && !!screen.ui.elements[screen.ui.root];
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () =>
      setAvailable((previous) => {
        const style = getComputedStyle(node),
          padding =
            parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const next = Math.max(1, Math.floor(node.clientWidth - padding));
        return next === previous ? previous : next;
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // The inspector mounts content inside collapsed details. Keep its two
    // renderer runtimes dormant until their preview is actually visible.
    const visibility =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(([entry]) =>
            setVisible(entry.isIntersecting),
          );
    visibility?.observe(node);
    if (!visibility) setVisible(true);
    return () => {
      observer.disconnect();
      visibility?.disconnect();
    };
  }, []);
  return (
    <section className="ui-alternative-pane" aria-label={title}>
      <header>
        <h5>{title}</h5>
        <span>
          {width} × {height}px · 미리보기 {Math.round(scale * 100)}%
        </span>
      </header>
      <div
        ref={box}
        className="ui-alternative-viewport"
        tabIndex={0}
        aria-label={`${title} 미리보기 스크롤`}
      >
        {hasRoot && visible ? (
          <div
            className="ui-alternative-size"
            style={{ width: width * scale, height: height * scale }}
          >
            <div
              className="ui-alternative-render"
              style={{ width, height, transform: `scale(${scale})` }}
            >
              <ProgressiveFrame screen={screen} mode="canvas" />
            </div>
          </div>
        ) : !hasRoot ? (
          <p className="ui-alternative-empty">
            표시할 정상 요소가 아직 없습니다. 원문을 보존하거나 수동 편집으로
            이어갈 수 있습니다.
          </p>
        ) : null}
      </div>
    </section>
  );
});

export default function UiAlternativeCompare(props: UiAlternativeCompareProps) {
  return <CompareBody key={props.scopeKey} {...props} />;
}
function CompareBody(props: UiAlternativeCompareProps) {
  const { scopeKey, original, active, alternatives, disabled = false } = props;
  const [localSelected, setLocalSelected] = useState(""),
    [actual, setActual] = useState(false),
    [nameEdit, setNameEdit] = useState<{
      id: string;
      basis: string;
      value: string;
    }>(),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [discardId, setDiscardId] = useState<string>();
  const lifetime = useRef({ scope: scopeKey, generation: 0, mounted: true });
  useEffect(() => {
    lifetime.current.mounted = true;
    return () => {
      lifetime.current.mounted = false;
      lifetime.current.generation++;
    };
  }, []);
  const candidates = useMemo<Candidate[]>(
    () => [
      ...(active
        ? [
            {
              id: `active:${active.runId}`,
              name: "현재 개인 초안",
              screen: active.screen,
              status: active.status,
              source: active.source,
              capability: active.capability,
              runId: active.runId,
              request: active.request,
              errors: active.errors,
              manualInteractions: active.manualInteractions,
              requestPrompt: active.requestPrompt,
              variantIndex: active.variantIndex,
            },
          ]
        : []),
      ...alternatives
        .slice()
        .reverse()
        .map((value) => ({
          id: value.alternativeId,
          archiveId: value.alternativeId,
          name: value.name || "이름 없는 대안",
          screen: value.screen,
          status: value.status,
          source: value.source,
          capability: value.capability,
          runId: value.runId,
          request: value.request,
          errors: value.errors,
          adopted: value.adopted,
          manualInteractions: value.manualInteractions,
          requestPrompt: value.requestPrompt,
          variantIndex: value.variantIndex,
        })),
    ],
    [active, alternatives],
  );
  const requestedId = props.selectedId ?? localSelected,
    selected =
      candidates.find((value) => value.id === requestedId) ?? candidates[0],
    compare = useMemo(
      () => (selected ? difference(original, selected.screen) : undefined),
      [original, selected?.screen],
    ),
    request = selected?.request,
    knownRequest =
      request?.format === "workanything.ui-generation-request.v1"
        ? request
        : undefined,
    isBusy = pending || props.busy === true,
    mutable = !disabled && !isBusy && selected?.status !== "streaming",
    name =
      selected && nameEdit?.id === selected.id
        ? nameEdit.value
        : (selected?.name ?? ""),
    nameChanged = !!selected && name !== selected.name,
    nameStale =
      !!selected &&
      nameEdit?.id === selected.id &&
      nameEdit.basis !== selected.name &&
      nameChanged,
    count = props.requestedCount ?? 1,
    maximum = props.maxResults ?? 3,
    validCount = Number.isSafeInteger(count) && count >= 1 && count <= maximum;
  const perform = async (
    action: (() => Action) | undefined,
    success: string,
  ) => {
    if (!action || pending) return;
    const token = { scope: scopeKey, generation: lifetime.current.generation },
      id = selected?.id;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (
        lifetime.current.mounted &&
        lifetime.current.scope === token.scope &&
        lifetime.current.generation === token.generation
      ) {
        setNotice(success);
        setDiscardId(undefined);
        if (id) setNameEdit(undefined);
      }
    } catch (reason) {
      if (
        lifetime.current.mounted &&
        lifetime.current.scope === token.scope &&
        lifetime.current.generation === token.generation
      )
        setError(errorText(reason));
    } finally {
      if (
        lifetime.current.mounted &&
        lifetime.current.scope === token.scope &&
        lifetime.current.generation === token.generation
      )
        setPending(false);
    }
  };
  const select = (id: string) => {
    setLocalSelected(id);
    props.onSelectedIdChange?.(id);
    setDiscardId(undefined);
    setNameEdit(undefined);
    setError("");
    setNotice("");
  };
  const saveName = () => {
    if (!selected || !mutable || !name.trim() || nameStale) return;
    void perform(
      selected.archiveId && props.onRename
        ? () => props.onRename!(selected.archiveId!, name)
        : undefined,
      "대안 이름을 저장했습니다.",
    );
  };
  const designContextProposal = uiDraftDesignContextProposal(knownRequest),
    generationContext =
      knownRequest?.proposedDesignContext ??
      (knownRequest?.source
        ? knownRequest.source.designContext
        : knownRequest?.base.designContext),
    requestedRules = generationContext?.rules ?? {},
    generationSource = knownRequest?.source,
    generationSourceName = generationSource
      ? (candidates.find((value) => value.runId === generationSource.runId)
          ?.name ?? screenName(generationSource.screen))
      : knownRequest
        ? screenName(knownRequest.base.screen)
        : undefined,
    appliesAsCopy =
      knownRequest?.target.scope === "new-screen" ||
      generationSource?.applyAsCopy === true,
    rulesChanged =
      Object.hasOwn(props, "originalContext") &&
      !sameUiContext(props.originalContext?.rules ?? {}, requestedRules),
    originalChanged =
      !!request && !sameUiContext(request.base.screen, original),
    included = knownRequest
      ? Object.values(knownRequest.references).filter((value) => value.included)
          .length
      : 0;
  return (
    <section
      className="ui-alternative-compare"
      aria-label="시안 대안 비교"
      aria-busy={isBusy}
    >
      <header className="ui-alternative-heading">
        <h4>대안 비교</h4>
        <p>
          정식 화면과 개인 결과를 나란히 확인하세요. 비교 선택과 보관은 정식
          화면을 바꾸지 않습니다.
        </p>
      </header>
      <div className="ui-alternative-controls">
        <label>
          다음 모델 요청의 대안 수
          <select
            aria-label="요청할 대안 수"
            value={count}
            disabled={disabled || isBusy || !props.onRequestedCountChange}
            onChange={(event) =>
              props.onRequestedCountChange?.(Number(event.target.value))
            }
          >
            {!validCount ? (
              <option value={count} disabled>
                다시 선택하세요
              </option>
            ) : null}
            {Array.from({ length: maximum }, (_, index) => (
              <option key={index + 1} value={index + 1}>
                {index + 1}개
              </option>
            ))}
          </select>
        </label>
        <p>
          {validCount
            ? `모델에 ${count}개를 요청하면 결과별로 총 ${count}회 실행합니다. 생성은 별도의 명시 실행 버튼에서 시작합니다.`
            : "지원하는 요청 개수를 다시 선택하세요."}
        </p>
        <label>
          비교할 대안
          <select
            aria-label="비교할 대안"
            value={selected?.id ?? ""}
            disabled={
              pending ||
              !candidates.length ||
              (props.selectedId !== undefined && !props.onSelectedIdChange)
            }
            onChange={(event) => select(event.target.value)}
          >
            {!candidates.length ? (
              <option value="">아직 대안이 없습니다</option>
            ) : null}
            {candidates.map((value) => (
              <option key={value.id} value={value.id}>
                {value.name}
                {value.variantIndex
                  ? ` · ${value.variantIndex}번 안`
                  : ""} · {statusName[value.status]}
                {value.adopted ? " · 적용 기록 있음" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          미리보기 배율
          <select
            aria-label="대안 비교 미리보기 배율"
            value={actual ? "actual" : "fit"}
            onChange={(event) => setActual(event.target.value === "actual")}
          >
            <option value="fit">각 화면의 폭에 맞춤</option>
            <option value="actual">100% · 실제 크기</option>
          </select>
        </label>
      </div>
      {selected ? (
        <>
          <div className="ui-alternative-identity">
            <label>
              {selected.archiveId ? "대안 이름" : "보관할 이름"}
              <input
                aria-label={
                  selected.archiveId ? "대안 이름" : "현재 초안 보관 이름"
                }
                value={name}
                maxLength={2000}
                disabled={!mutable}
                onChange={(event) =>
                  setNameEdit({
                    id: selected.id,
                    basis:
                      nameEdit?.id === selected.id
                        ? nameEdit.basis
                        : selected.name,
                    value: event.target.value,
                  })
                }
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" && selected.archiveId) {
                    event.preventDefault();
                    saveName();
                  }
                  if (event.key === "Escape") setNameEdit(undefined);
                }}
              />
            </label>
            {selected.archiveId ? (
              <button
                className="secondary"
                disabled={
                  !mutable ||
                  !props.onRename ||
                  !nameChanged ||
                  !name.trim() ||
                  nameStale
                }
                onClick={saveName}
              >
                이름 저장
              </button>
            ) : null}
          </div>
          {nameStale ? (
            <p className="field-error" role="alert">
              다른 창에서 이름이 바뀌었습니다. 입력한 이름을 복사한 뒤{" "}
              <button
                className="secondary"
                onClick={() => setNameEdit(undefined)}
              >
                새 이름 불러오기
              </button>
            </p>
          ) : null}
          <div className="ui-alternative-metadata">
            <span>
              {sourceName[selected.source]} · {statusName[selected.status]} ·{" "}
              {selected.capability === "final-only"
                ? "완성본 수신"
                : "패치 스트림"}
            </span>
            <span>
              {knownRequest
                ? scopeName[knownRequest.target.scope]
                : "기존 초안 복구본"}{" "}
              · 요청 대상{" "}
              {props.originalName ||
                request?.target.objectId ||
                original.screenId}
            </span>
            {knownRequest ? (
              <>
                <span>
                  생성 입력: {generationSource ? "개인 초안" : "정식 기준 화면"}{" "}
                  · {generationSourceName}
                  {generationSource ? ` · 실행 ${generationSource.runId}` : ""}
                </span>
                <span>
                  입력 SHA-256 ·{" "}
                  <code>
                    {generationSource?.screenSha256 ??
                      knownRequest.base.screenSha256}
                  </code>
                </span>
                <span>
                  적용 위치:{" "}
                  {appliesAsCopy
                    ? "새 화면 사본 · 기존 정식 화면 유지"
                    : "원래 화면 · 누적 변경과 현재 값 확인 후 별도 적용"}
                </span>
              </>
            ) : (
              <span>
                생성 입력은 확인할 수 없습니다. 복구 당시 화면을 보존한
                기록입니다.
              </span>
            )}
            <span>
              {request?.format === "workanything.ui-recovered-request.v1"
                ? `복구 기록 ${timeLabel(request.recoveredAt)}`
                : `요청 생성 ${timeLabel(knownRequest?.createdAt)}`}
            </span>
            {knownRequest ? (
              <p>{knownRequest.brief.prompt}</p>
            ) : (
              <p>
                원래 요청·자료·연결 프로필을 확인할 수 없는 기존 초안입니다.
                알고 있는 기록만 보존합니다.
              </p>
            )}
            {knownRequest ? (
              <span>
                디자인 규칙 {Object.keys(requestedRules).length}개 · 포함 참조{" "}
                {included}개 · 연결{" "}
                {knownRequest.connection.label ||
                  knownRequest.connection.profileId ||
                  sourceName[knownRequest.connection.source]}
              </span>
            ) : null}
            {knownRequest ? (
              <span>
                규칙 채택:{" "}
                {designContextProposal !== undefined
                  ? "명시 선택 또는 기준과 다른 상속 규칙 · 적용 전 비교"
                  : "새 채택 제안 없음 · 원래 화면의 채택 규칙을 덮어쓰지 않음"}
              </span>
            ) : null}
            {selected.variantIndex && knownRequest ? (
              <span>
                요청한 {knownRequest.resultCount}개 중 {selected.variantIndex}
                번째 안
              </span>
            ) : null}
            {originalChanged ? (
              <p className="ui-alternative-warning">
                요청 당시와 현재 정식 화면이 다릅니다. 적용 전에 변경 범위를
                다시 검토하세요.
              </p>
            ) : null}
            {rulesChanged ? (
              <p className="ui-alternative-warning">
                생성 입력의 디자인 규칙과 현재 화면에 채택된 규칙이 다릅니다.
                {designContextProposal === undefined
                  ? " 같은 버전의 상속은 현재 규칙을 덮어쓰는 제안이 아닙니다."
                  : " 규칙 채택 제안을 별도로 검토하세요."}
              </p>
            ) : null}
            {selected.adopted ? (
              <p>
                이 안의 적용 기록: {timeLabel(selected.adopted.adoptedAt)}.
                기록을 남겨도 보존한 대안은 삭제하지 않습니다.
              </p>
            ) : null}
            {selected.manualInteractions ? (
              <p>이 개인 초안의 화면 연결을 직접 수정했습니다.</p>
            ) : null}
          </div>
          <div className="ui-alternative-actions">
            {!selected.archiveId && props.onPreserveActive ? (
              <button
                className="secondary"
                disabled={!mutable || !name.trim()}
                onClick={() =>
                  void perform(
                    () => props.onPreserveActive!(name),
                    "현재 초안을 개인 보존 목록에 남겼습니다.",
                  )
                }
              >
                <Archive size={14} /> 현재 초안 보존
              </button>
            ) : null}
            {selected.archiveId && props.onRestore ? (
              <button
                className="secondary"
                disabled={!mutable}
                onClick={() =>
                  void perform(
                    () => props.onRestore!(selected.archiveId!),
                    "이 개인 초안을 복구했습니다. 정식 화면에는 아직 적용하지 않았습니다.",
                  )
                }
              >
                <RotateCcw size={14} /> 이 초안 복구
              </button>
            ) : null}
            {props.onReview ? (
              <button
                disabled={!mutable}
                onClick={() =>
                  void perform(
                    () => props.onReview!(selected.id),
                    "선택한 변경을 검토합니다.",
                  )
                }
              >
                변경 검토
              </button>
            ) : null}
            {props.onExport ? (
              <button
                className="secondary"
                disabled={pending}
                onClick={() =>
                  void perform(
                    () => props.onExport!(selected.archiveId),
                    "개인 초안 내보내기를 요청했습니다.",
                  )
                }
              >
                <Download size={14} /> 원문 내보내기
              </button>
            ) : null}
            {selected.archiveId && props.onDiscard ? (
              <button
                className="secondary"
                disabled={!mutable}
                onClick={() => setDiscardId(selected.id)}
              >
                <Trash2 size={14} /> 보존 대안 폐기
              </button>
            ) : null}
          </div>
          {discardId === selected.id &&
          props.onDiscard &&
          selected.archiveId ? (
            <div
              className="ui-alternative-discard"
              role="group"
              aria-label="보존 대안 폐기 확인"
            >
              <p>
                “{selected.name}”의 개인 보존본을 삭제합니다. 복구하려면 폐기
                전에 원문을 내보내세요. 이미 적용한 정식 화면과 다른 대안은
                유지됩니다.
              </p>
              <div>
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() => setDiscardId(undefined)}
                >
                  계속 보관
                </button>
                <button
                  disabled={!mutable}
                  onClick={() =>
                    void perform(
                      () => props.onDiscard!(selected.archiveId!),
                      "선택한 개인 보존본을 폐기했습니다.",
                    )
                  }
                >
                  이 보존본 폐기
                </button>
              </div>
            </div>
          ) : null}
          {selected.status === "streaming" ? (
            <p role="status">
              현재 초안을 수신 중입니다. 이름·복구·검토·폐기는 실행을 마치거나
              중단한 뒤 할 수 있습니다.
            </p>
          ) : null}
          {selected.errors.length ? (
            <details className="ui-alternative-errors">
              <summary>보존한 오류 {selected.errors.length}개</summary>
              {selected.errors.map((value, index) => (
                <p key={index}>{value}</p>
              ))}
            </details>
          ) : null}
        </>
      ) : (
        <p className="ui-alternative-empty">
          아직 비교할 개인 대안이 없습니다. 모델을 연결하지 않아도 원본을 계속
          편집할 수 있습니다.
        </p>
      )}
      <div
        className="ui-alternative-panels"
        aria-label="원본과 대안 나란히 보기"
      >
        <Preview
          screen={original}
          title={
            props.originalName
              ? `정식 화면 · ${props.originalName}`
              : "정식 화면"
          }
          actual={actual}
          fallback={props.viewportFallback ?? fallbackViewport}
        />
        {selected ? (
          <Preview
            screen={selected.screen}
            title={`개인 대안 · ${selected.name}`}
            actual={actual}
            fallback={props.viewportFallback ?? fallbackViewport}
          />
        ) : (
          <div className="ui-alternative-empty ui-alternative-empty-pane">
            개인 대안을 선택하면 여기에 표시합니다.
          </div>
        )}
      </div>
      <p className="ui-alternative-note">
        가로로 나란히 비교할 수 있습니다. 패널을 넓히면 더 크게 보입니다. 표시
        배율은 시안의 기준 크기를 바꾸지 않습니다.
      </p>
      {compare && selected ? (
        <details className="ui-alternative-differences">
          <summary>
            현재 원본과의 차이 · 추가 {compare.added.length} · 삭제{" "}
            {compare.removed.length} · 수정 {compare.changed.length}
          </summary>
          {compare.fields.length ? (
            <p>화면 속성: {compare.fields.join(" · ")}</p>
          ) : null}
          {compare.rootChanged ? <p>화면의 시작 요소가 다릅니다.</p> : null}
          {(
            [
              [compare.added, "추가", selected.screen],
              [compare.removed, "삭제", original],
              [compare.changed, "수정", selected.screen],
            ] as const
          ).map(([ids, label, screen]) =>
            ids.length ? (
              <div key={label}>
                <strong>
                  {label} {ids.length}개
                </strong>
                <ul>
                  {ids.slice(0, 20).map((id) => (
                    <li key={id}>
                      {elementName(screen, id)} <code>{id}</code>
                    </li>
                  ))}
                </ul>
                {ids.length > 20 ? <p>외 {ids.length - 20}개</p> : null}
              </div>
            ) : null,
          )}
          <p>
            이 요약은 비교를 돕습니다. 적용할 때 현재 값과 권한을 다시
            확인합니다.
          </p>
        </details>
      ) : null}
      {request ? (
        <details className="ui-alternative-context">
          <summary>요청 기준·자료 정보</summary>
          <dl>
            <div>
              <dt>기준 revision</dt>
              <dd>
                {request.base.revision ?? "서버 revision 없음"}
                {props.originalRevision !== undefined
                  ? ` · 현재 ${props.originalRevision ?? "없음"}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>화면·요청</dt>
              <dd>
                {request.target.objectId} · {request.requestId}
              </dd>
            </div>
            <div>
              <dt>실행 기록</dt>
              <dd>{selected?.runId}</dd>
            </div>
            {knownRequest ? (
              <>
                <div>
                  <dt>생성 입력</dt>
                  <dd>
                    {generationSource ? "개인 초안" : "정식 기준 화면"} ·{" "}
                    {generationSourceName}
                    {generationSource
                      ? ` · 실행 ${generationSource.runId}`
                      : ""}
                    <br />
                    SHA-256{" "}
                    <code>
                      {generationSource?.screenSha256 ??
                        knownRequest.base.screenSha256}
                    </code>
                  </dd>
                </div>
                <div>
                  <dt>정식 적용 기준</dt>
                  <dd>
                    SHA-256 <code>{knownRequest.base.screenSha256}</code>
                  </dd>
                </div>
                <div>
                  <dt>적용 위치</dt>
                  <dd>
                    {appliesAsCopy ? "새 화면 사본" : "원래 화면"} · 검토 후
                    별도 적용
                  </dd>
                </div>
              </>
            ) : null}
            {knownRequest?.target.elementIds.length ? (
              <div>
                <dt>선택 요소</dt>
                <dd>{knownRequest.target.elementIds.join(" · ")}</dd>
              </div>
            ) : null}
            {Object.entries(requestedRules).map(([id, rule]) => (
              <div key={id}>
                <dt>규칙 {id}</dt>
                <dd>
                  revision {rule.sourceRevision ?? "없음"} ·{" "}
                  <code>{rule.sha256}</code>
                </dd>
              </div>
            ))}
            {knownRequest
              ? Object.entries(knownRequest.references).map(
                  ([id, reference]) => (
                    <div key={id}>
                      <dt>{reference.name || id}</dt>
                      <dd>
                        {reference.included ? "포함" : "제외"} ·{" "}
                        {reference.kind === "image"
                          ? "이미지 ID·이름만"
                          : "Markdown 원문"}{" "}
                        · <code>{reference.sha256}</code>
                      </dd>
                    </div>
                  ),
                )
              : null}
          </dl>
          {selected?.requestPrompt !== undefined ? (
            <details>
              <summary>이 안의 검토한 전송 원문</summary>
              <textarea
                className="ui-alternative-prompt"
                aria-label="대안의 검토한 전송 원문"
                value={selected.requestPrompt}
                readOnly
                rows={8}
                spellCheck={false}
              />
              <p>
                검토해 보존한 문장입니다. 제공자의 수신·완료 여부는 실행
                기록에서 확인합니다.
              </p>
            </details>
          ) : null}
        </details>
      ) : null}
      {notice ? (
        <p className="ui-alternative-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error} 현재 목록과 작업 상태를 확인한 뒤 다시 시도하세요.
        </p>
      ) : null}
    </section>
  );
}
