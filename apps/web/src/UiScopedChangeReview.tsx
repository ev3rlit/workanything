import { useMemo, useState } from "react";
import {
  createUiScopedChange,
  assessUiScopedChange,
  type UiScopedChangeV1,
  type UiScopedConflict,
} from "./uiScopedChanges";
import {
  uiDraftCandidate,
  uiDraftDesignContextProposal,
  sameUiContext,
} from "./uiDraftApplication";
import type { UiDraft } from "./progressiveSession";
import type { UiScreen } from "./progressiveUi";
import "./ui-scoped-change-review.css";

const display = (present: boolean, value: unknown) =>
  present ? JSON.stringify(value, null, 2) : "(없음)";
function currentValue(screen: UiScreen, path: string) {
  let value: unknown = screen;
  for (const part of path
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part))
      return { present: false };
    value = (value as Record<string, unknown>)[part];
  }
  return { present: true, value };
}
function ChangeList({
  change,
  current,
  beforeLabel,
  afterLabel,
}: {
  change?: UiScopedChangeV1;
  current?: UiScreen;
  beforeLabel: string;
  afterLabel: string;
}) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? change?.changes : change?.changes.slice(0, 30))?.map((entry) => {
        const currentEntry = current && currentValue(current, entry.path);
        return (
          <details key={entry.path}>
            <summary>{entry.path}</summary>
            <dl>
              <dt>{beforeLabel}</dt>
              <dd>
                <pre>{display(entry.beforePresent, entry.before)}</pre>
              </dd>
              {currentEntry ? (
                <>
                  <dt>현재 문서</dt>
                  <dd>
                    <pre>
                      {display(currentEntry.present, currentEntry.value)}
                    </pre>
                  </dd>
                </>
              ) : null}
              <dt>{afterLabel}</dt>
              <dd>
                <pre>{display(entry.afterPresent, entry.after)}</pre>
              </dd>
            </dl>
          </details>
        );
      })}
      {!all && (change?.changes.length ?? 0) > 30 ? (
        <button
          type="button"
          className="secondary"
          onClick={() => setAll(true)}
        >
          모든 변경 보기
        </button>
      ) : null}
    </>
  );
}
type Proposal = ReturnType<typeof createUiScopedChange>;
type Review = {
  requested?: Proposal;
  cumulative?: Proposal;
  conflicts: UiScopedConflict[];
  error?: string;
};
export default function UiScopedChangeReview(props: {
  draft: UiDraft;
  current: UiScreen;
  objectId: string;
  /** Explicit undefined means the current object has no adopted design context. */
  currentDesignContext?: unknown;
}) {
  const { draft, current, objectId } = props;
  const request = draft.request;
  const manualFallback =
    !!request &&
    !request.source &&
    draft.manualInteractions &&
    ["screen", "new-screen"].includes(request.target.scope);
  const review = useMemo<Review | undefined>(() => {
    if (!request || draft.status === "streaming" || manualFallback) return;
    let requested: Proposal | undefined;
    try {
      const options = {
        requestId: request.requestId,
        objectId,
        scope:
          request.target.scope === "new-screen"
            ? ("screen" as const)
            : request.target.scope,
        elementIds: request.target.elementIds,
      };
      // Inspect raw D -> E before normalization can restore input links/start.
      if (request.source)
        requested = createUiScopedChange(
          request.source.screen as UiScreen,
          draft.screen,
          options,
        );
      const candidate = uiDraftCandidate(draft.screen, request, {
        manualInteractions: draft.manualInteractions,
      });
      requested ??= createUiScopedChange(
        request.base.screen as UiScreen,
        candidate,
        options,
      );
      const cumulative = request.source
        ? createUiScopedChange(request.base.screen as UiScreen, candidate, {
            requestId: request.requestId,
            objectId,
            scope: "accumulated",
            elementIds: [],
          })
        : requested;
      return {
        requested,
        cumulative,
        conflicts: assessUiScopedChange(current, cumulative.change).conflicts,
      };
    } catch (error) {
      return {
        requested,
        conflicts: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }, [draft, request, manualFallback, current, objectId]);
  if (request && manualFallback) {
    const base = request.base.screen;
    const fields = (
      [
        "ui",
        "interactions",
        "theme",
        "design",
        "viewport",
        "images",
        "start",
      ] as const
    ).filter((field) => !sameUiContext(base[field], draft.screen[field]));
    return (
      <details className="pui-change-review">
        <summary>수동 연결을 포함한 화면 변경 {fields.length}개</summary>
        <p className="fine-print">
          수동으로 인수한 전체 화면입니다. 원본 적용에는 요청 당시 화면 전체가
          현재와 같아야 합니다.
        </p>
        {fields.map((field) => (
          <details key={field}>
            <summary>/{field}</summary>
            <dl>
              <dt>요청 당시</dt>
              <dd>
                <pre>{display(Object.hasOwn(base, field), base[field])}</pre>
              </dd>
              <dt>현재 문서</dt>
              <dd>
                <pre>
                  {display(Object.hasOwn(current, field), current[field])}
                </pre>
              </dd>
              <dt>수동 시안</dt>
              <dd>
                <pre>
                  {display(
                    Object.hasOwn(draft.screen, field),
                    draft.screen[field],
                  )}
                </pre>
              </dd>
            </dl>
          </details>
        ))}
      </details>
    );
  }
  if (!review || !request) return null;
  const source = request.source;
  const contextProposal = uiDraftDesignContextProposal(request);
  const contextRequested = contextProposal !== undefined;
  const contextChanged =
    contextRequested &&
    !sameUiContext(request.base.designContext, contextProposal);
  const currentContextKnown = Object.hasOwn(props, "currentDesignContext");
  const contextConflict =
    contextRequested &&
    currentContextKnown &&
    !sameUiContext(request.base.designContext, props.currentDesignContext);
  const requestedViolations = review.requested?.violations ?? [];
  const cumulativeViolations = source
    ? (review.cumulative?.violations ?? [])
    : [];
  const blocked =
    !!review.error ||
    requestedViolations.length > 0 ||
    cumulativeViolations.length > 0 ||
    review.conflicts.length > 0 ||
    contextConflict;
  const conflicts = review.conflicts.length + (contextConflict ? 1 : 0);
  return (
    <details className="pui-change-review" open={blocked ? true : undefined}>
      <summary>
        {source
          ? `이번 요청 변경 ${review.requested?.change.changes.length ?? 0}개 · 누적 변경 ${review.cumulative?.change.changes.length ?? 0}개`
          : `적용할 변경 ${review.cumulative?.change.changes.length ?? 0}개`}{" "}
        · 충돌 {conflicts}개
      </summary>
      <p className="fine-print">
        {source
          ? "이번 요청은 선택한 개인 초안에서 결과까지, 누적 변경은 정식 기준에서 적용 후보까지 비교합니다. 현재 문서에서 바뀐 같은 값은 충돌로 남기고 관계없는 변경은 유지합니다."
          : "요청 당시 값·현재 문서·시안의 제안을 비교합니다. 같은 값을 다른 사람이 바꿨거나 요청 범위를 벗어나면 원본 적용을 멈춥니다."}
      </p>
      {source ? (
        <p className="fine-print">
          생성 입력: 개인 초안 실행 {source.runId} · SHA-256{" "}
          {source.screenSha256}
          <br />
          적용 위치:{" "}
          {source.applyAsCopy || request.target.scope === "new-screen"
            ? "새 화면 사본. 현재 정식 화면을 덮어쓰지 않습니다."
            : "원래 화면. 누적 변경과 현재 값의 충돌을 다시 확인합니다."}
        </p>
      ) : null}
      {blocked ? (
        <p className="field-error" role="status">
          원본 적용 차단: 요청 범위 위반·검사 오류·현재 값 충돌을 해결해야
          합니다. 누적 변경 목록에 보인다는 이유로 이번 요청의 범위 위반을
          허용하지 않습니다.
        </p>
      ) : (
        <p className="fine-print">
          이 표는 검토 정보입니다. 적용 시 현재 값과 편집 권한을 다시
          확인합니다.
        </p>
      )}
      {review.error ? <p className="field-error">{review.error}</p> : null}
      {requestedViolations.length > 0 && !review.error ? (
        <p className="fine-print">
          새 화면 사본은 별도의 명시 적용입니다. 스키마가 유효한 전체 후보를
          보존하므로 아래 요청 범위 밖 변경도 함께 포함합니다.
        </p>
      ) : null}
      {source ? (
        <details open={requestedViolations.length > 0 ? true : undefined}>
          <summary>
            이번 요청 · 개인 초안 → 이번 결과 · 변경{" "}
            {review.requested?.change.changes.length ?? 0}개 · 요청 범위 밖{" "}
            {requestedViolations.length}개
            {requestedViolations.length ? " · 원본 적용 차단" : ""}
          </summary>
          {requestedViolations.map((message, index) => (
            <p className="field-error" key={index}>
              {message}
            </p>
          ))}
          <ChangeList
            key={`requested:${draft.runId}`}
            change={review.requested?.change}
            beforeLabel="생성 입력 초안"
            afterLabel="이번 결과"
          />
        </details>
      ) : (
        requestedViolations.map((message, index) => (
          <p className="field-error" key={index}>
            {message}
          </p>
        ))
      )}
      <details
        open={
          review.conflicts.length || cumulativeViolations.length
            ? true
            : undefined
        }
      >
        <summary>
          {source ? "누적 변경 · 정식 기준 → 적용 후보" : "변경 내용"} ·{" "}
          {review.cumulative?.change.changes.length ?? 0}개 · 현재 문서 충돌{" "}
          {review.conflicts.length}개
        </summary>
        {cumulativeViolations.map((message, index) => (
          <p className="field-error" key={index}>
            {message}
          </p>
        ))}
        {review.conflicts.map((entry, index) => (
          <details key={index} open>
            <summary>
              {entry.path} · {entry.reason}
            </summary>
            <dl>
              <dt>정식 기준 (요청 당시)</dt>
              <dd>
                <pre>{display(entry.beforePresent, entry.before)}</pre>
              </dd>
              <dt>현재 문서</dt>
              <dd>
                <pre>{display(entry.currentPresent, entry.current)}</pre>
              </dd>
              <dt>적용 후보</dt>
              <dd>
                <pre>{display(entry.proposedPresent, entry.proposed)}</pre>
              </dd>
            </dl>
          </details>
        ))}
        <ChangeList
          key={`cumulative:${draft.runId}`}
          change={review.cumulative?.change}
          current={current}
          beforeLabel="정식 기준 (요청 당시)"
          afterLabel="적용 후보"
        />
      </details>
      {contextRequested ? (
        <details open={contextConflict ? true : undefined}>
          <summary>
            디자인 규칙 채택 제안
            {contextChanged
              ? " · 기준과 다름"
              : " · 기준과 같은 버전 명시 선택"}
            {contextConflict ? " · 현재 문서와 충돌" : ""}
          </summary>
          <p className="fine-print">
            이번 요청에서 명시 선택한 규칙을 우선합니다. 입력 초안에서 상속한
            규칙은 정식 기준과 달라진 경우에만 채택 변경으로 검토합니다.
          </p>
          {contextConflict ? (
            <p className="field-error">
              정식 기준 이후 채택한 디자인 규칙이 바뀌었습니다. 현재 규칙을
              조용히 덮어쓰지 않습니다.
            </p>
          ) : null}
          {!currentContextKnown ? (
            <p className="fine-print">
              현재 문서의 디자인 규칙은 이 표에서 검사하지 않았습니다. 적용 시
              별도로 확인해야 합니다.
            </p>
          ) : null}
          <dl>
            <dt>정식 기준의 규칙</dt>
            <dd>
              <pre>
                {display(
                  request.base.designContext !== undefined,
                  request.base.designContext,
                )}
              </pre>
            </dd>
            {currentContextKnown ? (
              <>
                <dt>현재 문서의 규칙</dt>
                <dd>
                  <pre>
                    {display(
                      props.currentDesignContext !== undefined,
                      props.currentDesignContext,
                    )}
                  </pre>
                </dd>
              </>
            ) : null}
            <dt>채택할 규칙</dt>
            <dd>
              <pre>{display(true, contextProposal)}</pre>
            </dd>
          </dl>
        </details>
      ) : source?.designContext !== undefined ? (
        <p className="fine-print">
          입력 초안의 규칙은 정식 기준과 같은 버전입니다. 새 채택 요청이
          아니므로 현재 문서의 규칙을 덮어쓰지 않습니다.
        </p>
      ) : null}
    </details>
  );
}
