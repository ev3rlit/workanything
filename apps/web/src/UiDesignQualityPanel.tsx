import { useMemo, useState } from "react";
import { AlertTriangle, ArrowUpRight, HelpCircle } from "lucide-react";
import type { UiScreen } from "./progressiveUi";
import {
  inspectUiDesignQuality,
  UI_DESIGN_QUALITY_AXES,
  type UiDesignQualityAxis,
  type UiDesignQualityCategory,
  type UiDesignQualityFinding,
  type UiDesignQualityInput,
  type UiDesignQualityNotes,
} from "./uiDesignQuality";
import "./ui-design-quality-panel.css";

export type UiDesignQualityPanelProps = UiDesignQualityInput & {
  notes?: Readonly<UiDesignQualityNotes>;
  onNotesChange?: (notes: UiDesignQualityNotes) => void;
  onSelectElement?: (screenId: string, elementId?: string) => void;
  disabled?: boolean;
  notesHint?: string;
};
const emptyScreens: readonly UiScreen[] = [];
const emptyNotes: Readonly<UiDesignQualityNotes> = {};
const categoryLabels: Record<UiDesignQualityCategory, string> = {
  schema: "UI Spec 형식",
  content: "문구·내용",
  accessibility: "레이블·대비·대체 설명",
  layout: "배치·줄바꿈",
  consistency: "흐름·규칙·용어",
  "requested-state": "요구한 상태",
};
const evidenceLabels: Record<UiDesignQualityFinding["evidence"], string> = {
  schema: "형식 검사",
  fact: "선언 데이터에서 확인",
  risk: "실행 확인이 필요한 가능성",
  question: "사람이 확인할 질문",
};
const severityLabels: Record<UiDesignQualityFinding["severity"], string> = {
  error: "형식 오류",
  warning: "정적 주의",
  review: "검토 필요",
};

export default function UiDesignQualityPanel({
  screen,
  flowScreens = emptyScreens,
  brief,
  notes = emptyNotes,
  onNotesChange,
  onSelectElement,
  disabled = false,
  notesHint,
}: UiDesignQualityPanelProps) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<UiDesignQualityCategory | "all">(
    "all",
  );
  const [severity, setSeverity] = useState<
    UiDesignQualityFinding["severity"] | "all"
  >("all");
  const [axis, setAxis] = useState<UiDesignQualityAxis | "all">("all");
  const [limit, setLimit] = useState(30);
  const report = useMemo(
    () =>
      open ? inspectUiDesignQuality({ screen, flowScreens, brief }) : undefined,
    [open, screen, flowScreens, brief],
  );
  const filtered =
    report?.findings.filter(
      (finding) =>
        (category === "all" || finding.category === category) &&
        (severity === "all" || finding.severity === severity) &&
        (axis === "all" || finding.axis === axis),
    ) ?? [];
  const schemaErrors =
    report?.schema.reduce((sum, value) => sum + value.errors.length, 0) ?? 0;
  return (
    <details
      className="ui-design-quality-panel"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>디자인 품질 점검</summary>
      {report ? (
        <>
          <p className="ui-design-quality-boundary">
            저장된 UI Spec·선언값의 정적 점검입니다. 실제
            렌더·입력·스크린리더·사용자 과제를 실행하지 않습니다. 형식 통과·문제
            0개·모델 자체 평가는 디자인 승인이나 사용성 통과가 아닙니다.
          </p>
          <p
            className={schemaErrors ? "field-error" : "fine-print"}
            role="status"
          >
            {schemaErrors
              ? `UI Spec 형식 오류 ${schemaErrors}개 · 해당 화면의 다른 진단은 생략했습니다.`
              : `UI Spec 형식 오류 없음 · 제공된 ${report.screenIds.length}개 화면을 점검했습니다.`}
          </p>
          <div
            className="ui-design-quality-filters"
            aria-label="품질 진단 필터"
          >
            <label className="field-label">
              종류
              <select
                aria-label="품질 진단 종류"
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value as typeof category);
                  setLimit(30);
                }}
              >
                <option value="all">모든 종류</option>
                {Object.entries(categoryLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              판단 수준
              <select
                aria-label="품질 진단 판단 수준"
                value={severity}
                onChange={(event) => {
                  setSeverity(event.target.value as typeof severity);
                  setLimit(30);
                }}
              >
                <option value="all">모든 수준</option>
                {Object.entries(severityLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              평가 축
              <select
                aria-label="품질 진단 평가 축"
                value={axis}
                onChange={(event) => {
                  setAxis(event.target.value as typeof axis);
                  setLimit(30);
                }}
              >
                <option value="all">모든 평가 축</option>
                {UI_DESIGN_QUALITY_AXES.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="fine-print">
            표시한 단서 {filtered.length}개 / 전체 {report.findings.length}개.
            개수는 디자인 점수나 완성도를 뜻하지 않습니다.
          </p>
          {filtered.length ? (
            <ul
              className="ui-design-quality-findings"
              aria-label="정적 품질 점검 단서"
            >
              {filtered.slice(0, limit).map((finding) => (
                <li key={finding.id} data-quality-finding={finding.id}>
                  <div className="ui-design-quality-finding-heading">
                    {finding.severity === "review" ? (
                      <HelpCircle size={15} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={15} aria-hidden="true" />
                    )}
                    <strong>{finding.title}</strong>
                  </div>
                  <p className="ui-design-quality-evidence">
                    {severityLabels[finding.severity]} ·{" "}
                    {evidenceLabels[finding.evidence]}
                  </p>
                  <p>{finding.reason}</p>
                  <p className="ui-design-quality-hint">
                    수정·확인 방향: {finding.hint}
                  </p>
                  <div className="ui-design-quality-location">
                    <code>
                      {finding.screenId}
                      {finding.elementId
                        ? ` / ${finding.elementId}`
                        : " / 화면 전체"}
                    </code>
                    {onSelectElement ? (
                      <button
                        type="button"
                        className="secondary"
                        disabled={disabled}
                        onClick={() =>
                          onSelectElement(finding.screenId, finding.elementId)
                        }
                      >
                        <ArrowUpRight size={13} />
                        문제 위치 선택
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fine-print">
              현재 필터에 표시할 단서가 없습니다. 자동으로 찾지 못한 문제와
              의도는 아래 여섯 축에서 따로 검토하세요.
            </p>
          )}
          {filtered.length > limit ? (
            <button
              type="button"
              className="secondary"
              onClick={() => setLimit((value) => value + 30)}
            >
              단서 더 보기 ({limit}/{filtered.length})
            </button>
          ) : null}
          <details className="ui-design-quality-manual">
            <summary>여섯 축 검토·개인 메모</summary>
            <p className="fine-print">
              {notesHint ||
                "개인 검토 메모입니다. 자동 진단·모델 평가·정식 문서와 구분하며 이 패널은 메모를 모델에 전송하지 않습니다."}
            </p>
            {!onNotesChange ? (
              <p className="fine-print">
                현재 메모는 읽기 전용입니다. 메모를 남길 요청·작업을 선택한 뒤
                편집하세요.
              </p>
            ) : null}
            {UI_DESIGN_QUALITY_AXES.map((value) => (
              <div className="ui-design-quality-axis" key={value.id}>
                <strong>{value.label}</strong>
                <p>{value.check}</p>
                <label className="field-label">
                  검토 위치·문제·수정 방향
                  <textarea
                    aria-label={`품질 검토 메모: ${value.label}`}
                    rows={3}
                    maxLength={12000}
                    value={notes[value.id] ?? ""}
                    readOnly={disabled || !onNotesChange}
                    onChange={(event) =>
                      onNotesChange?.({
                        ...notes,
                        [value.id]: event.target.value,
                      })
                    }
                    placeholder="직접 확인한 상태·위치와 아직 확인하지 못한 점을 적으세요."
                  />
                </label>
              </div>
            ))}
          </details>
          <details>
            <summary>점검 범위와 한계</summary>
            <p className="fine-print">
              형식 오류는 기존 카탈로그 검증 결과입니다. 대비는 불투명 hex
              색상쌍만 계산하며 alpha·상속·이미지 배경·사용자 설정은 추정하지
              않습니다. 긴 문구·크기는 넘침 가능성이지 실제 화면 측정이
              아닙니다. 규칙·용어 차이는 의도한 예외일 수 있고, 요구 상태의
              단어·구조 검색은 구현 누락 판정이 아닙니다.
            </p>
            <p className="fine-print">
              흐름 범위는 호출한 화면에서 제공한 화면 집합입니다.
              권한·저장·협업·undo·모바일 실기·한글 IME·실제 모델 품질을 이
              패널만으로 통과 처리하지 않습니다.
            </p>
          </details>
        </>
      ) : null}
    </details>
  );
}
