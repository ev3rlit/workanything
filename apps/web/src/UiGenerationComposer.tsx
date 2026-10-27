import { useEffect, useRef, useState } from "react";
import { FileText, Image as ImageIcon, Upload, X } from "lucide-react";
import type { CanvasObject } from "./document";
import { isDesignSource } from "./designSystem";
import type { UiGenerationInput } from "./progressiveSession";
import { readScreen } from "./progressiveUi";
import {
  UI_DESIGN_RULE_LIMITS,
  UI_GENERATION_PROMPT_LIMIT,
  type SerializedUiGenerationPrompt,
  type UiGenerationBrief,
  type UiGenerationConnection,
  type UiGenerationReferenceSelection,
  type UiGenerationRequestSnapshot,
} from "./uiGenerationContext";
import "./ui-generation-composer.css";

export type UiGenerationPrepared = {
  request: UiGenerationRequestSnapshot;
  serialized: SerializedUiGenerationPrompt;
  serializedCalls?: readonly SerializedUiGenerationPrompt[];
  stale: boolean;
};
export type UiGenerationComposerProps = {
  objects: readonly CanvasObject[];
  object: CanvasObject;
  revision: string | null;
  selectedElementId?: string;
  value: UiGenerationInput;
  onChange: (next: UiGenerationInput) => void;
  disabled?: boolean;
  connection: UiGenerationConnection;
  prepared?: UiGenerationPrepared;
  onReview: () => void | Promise<void>;
  onImportMarkdown?: (source: {
    name: string;
    text: string;
  }) => Promise<{ objectId: string }>;
};
type MarkdownSource = { name: string; text: string; bytes: number };
const byteLength = (text: string) => new TextEncoder().encode(text).length;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Decode without replacement characters, newline normalization or BOM loss. */
export async function readUiGenerationMarkdown(
  file: File,
): Promise<MarkdownSource> {
  if (!/\.(?:md|txt)$/i.test(file.name))
    throw Error(
      ".md 또는 .txt 파일을 선택하세요. 웹사이트·GitHub·Figma 전체 변환은 지원하지 않습니다.",
    );
  if (file.size > UI_DESIGN_RULE_LIMITS.bytes)
    throw Error(
      `문서는 ${UI_DESIGN_RULE_LIMITS.bytes.toLocaleString()} UTF-8 바이트 이내로 선택하세요. 원본 파일은 변경하지 않았습니다.`,
    );
  const buffer = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      buffer,
    );
  } catch {
    throw Error(
      "UTF-8로 읽을 수 없는 파일입니다. 원본을 UTF-8로 저장한 뒤 다시 선택하세요. 원본 파일은 변경하지 않았습니다.",
    );
  }
  return { name: file.name, text, bytes: buffer.byteLength };
}

function connectionName(connection: UiGenerationConnection) {
  if (connection.source === "fixture")
    return "고정 스트림 예제 · 모델 호출 없음";
  if (connection.source === "file") return "외부 CLI·플러그인 출력 가져오기";
  return (
    connection.label ||
    connection.model ||
    connection.profileId ||
    "모델 프로필 선택 전"
  );
}
function capabilityName(connection: UiGenerationConnection) {
  return connection.capability === "patch-stream"
    ? "패치 스트림 수신"
    : "완성본 수신 · 중간 출력 없음";
}
function connectionLocation(connection: UiGenerationConnection) {
  if (connection.source !== "model") return "이 화면에서 모델을 실행하지 않음";
  if (connection.transport === "stdio") return "이 기기의 CLI";
  if (connection.transport === "local-http") return "이 기기의 로컬 모델";
  if (connection.transport === "remote-http") return "등록한 원격 모델";
  return "등록한 프로필 · 실행 위치 확인 전";
}
const optionalFields: {
  key: Exclude<keyof UiGenerationBrief, "prompt" | "assumptions">;
  label: string;
  placeholder: string;
}[] = [
  {
    key: "audience",
    label: "대상 사용자",
    placeholder: "동네 문화센터에서 수업을 찾는 주민",
  },
  {
    key: "task",
    label: "주요 사용자 과제",
    placeholder: "클래스를 비교하고 예약 신청하기",
  },
  {
    key: "platform",
    label: "플랫폼·화면 크기",
    placeholder: "모바일 웹, 390px 기준",
  },
  {
    key: "mood",
    label: "원하는 분위기",
    placeholder: "차분하고 읽기 쉬운 안내 화면",
  },
  {
    key: "screensAndStates",
    label: "필요 화면·상태",
    placeholder: "목록·상세·완료, 빈 목록과 입력 오류",
  },
];
const scopeNames: Record<UiGenerationInput["scope"], string> = {
  screen: "선택 화면 전체 수정",
  "new-screen": "새 화면 초안 만들기",
  text: "문구만 수정",
  layout: "배치만 수정",
  style: "스타일만 수정",
  elements: "선택 요소 재생성",
};
const elementName = (
  id: string,
  element: { type: string; props: Record<string, unknown> },
) =>
  `${element.type} · ${String(element.props.text ?? element.props.label ?? element.props.name ?? id)} · ${id}`;

export default function UiGenerationComposer({
  objects,
  object,
  revision,
  selectedElementId,
  value,
  onChange,
  disabled = false,
  connection,
  prepared,
  onReview,
  onImportMarkdown,
}: UiGenerationComposerProps) {
  const screen = readScreen(object);
  const selected = screen?.ui.elements[selectedElementId ?? ""];
  const documents = objects.filter(isDesignSource);
  const rules = value.ruleObjectIds ?? [];
  const references = value.references;
  const [query, setQuery] = useState("");
  const [elementQuery, setElementQuery] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importSource, setImportSource] = useState<MarkdownSource | null>(null);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const importSequence = useRef(0);
  const scopeVersion = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    scopeVersion.current++;
    live.current = true;
    setImportFile(null);
    setImportSource(null);
    setImportError("");
    setImportNotice("");
    setReading(false);
    setImporting(false);
    setReviewing(false);
    setReviewError("");
    setElementQuery("");
    if (fileInput.current) fileInput.current.value = "";
    return () => {
      live.current = false;
      importSequence.current++;
      scopeVersion.current++;
    };
  }, [object.id]);
  const fullScope = value.scope === "screen" || value.scope === "new-screen";
  const requestedCount = value.requestedCount ?? 1;
  const targetIds =
    value.targetElementIds ?? (selected ? [selectedElementId!] : []);
  const missingTargetIds = targetIds.filter((id) => !screen?.ui.elements[id]);
  const matchedElements = Object.entries(screen?.ui.elements ?? {}).filter(
    ([id, element]) =>
      elementName(id, element)
        .toLowerCase()
        .includes(elementQuery.trim().toLowerCase()),
  );
  const reviewedCalls =
    prepared?.serializedCalls ?? (prepared ? [prepared.serialized] : []);
  const reviewedBytes = reviewedCalls.reduce(
    (total, call) => total + call.bytes,
    0,
  );
  const matchedDocuments = documents.filter((item) =>
    `${item.title} ${item.id}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const visibleDocuments = matchedDocuments.slice(0, 100);
  const missingRules = rules.filter(
    (id) => !documents.some((item) => item.id === id),
  );
  const missingReferences = references.filter(
    (reference) =>
      (reference.kind === "markdown" &&
        !documents.some((item) => item.id === reference.objectId)) ||
      (reference.kind === "image" && !screen?.images?.[reference.imageId]),
  );
  const conflicts = references.filter(
    (reference) =>
      reference.kind === "markdown" &&
      reference.included === false &&
      rules.includes(reference.objectId),
  );
  const includedReferences = references.filter(
    (reference) => reference.included !== false,
  );
  const locked = disabled || importing;
  const updateBrief = (
    key: keyof UiGenerationBrief,
    text: string | string[],
  ) => {
    setReviewError("");
    onChange({ ...value, brief: { ...value.brief, [key]: text } });
  };
  const toggleRule = (id: string, included: boolean) => {
    setReviewError("");
    onChange({
      ...value,
      ruleObjectIds: included
        ? [...rules, id]
        : rules.filter((rule) => rule !== id),
    });
  };
  const toggleReference = (
    selection:
      | { kind: "markdown"; objectId: string }
      | { kind: "image"; imageId: string },
    included: boolean,
  ) => {
    const existing = references.find(
      (reference) =>
        reference.kind === selection.kind &&
        (reference.kind === "markdown" && selection.kind === "markdown"
          ? reference.objectId === selection.objectId
          : reference.kind === "image" &&
            selection.kind === "image" &&
            reference.imageId === selection.imageId),
    );
    const next: UiGenerationReferenceSelection = {
      ...selection,
      id: existing?.id ?? `reference-${crypto.randomUUID()}`,
      included,
    };
    setReviewError("");
    onChange({
      ...value,
      references: existing
        ? references.map((reference) =>
            reference.id === existing.id ? next : reference,
          )
        : [...references, next],
    });
  };
  const readFile = async (file: File) => {
    const sequence = ++importSequence.current;
    setImportFile(file);
    setImportSource(null);
    setImportError("");
    setImportNotice("");
    setReading(true);
    try {
      const source = await readUiGenerationMarkdown(file);
      if (live.current && sequence === importSequence.current)
        setImportSource(source);
    } catch (error) {
      if (live.current && sequence === importSequence.current)
        setImportError(errorText(error));
    } finally {
      if (live.current && sequence === importSequence.current)
        setReading(false);
    }
  };
  const cancelImport = () => {
    importSequence.current++;
    setImportFile(null);
    setImportSource(null);
    setImportError("");
    setReading(false);
    setImporting(false);
    if (fileInput.current) fileInput.current.value = "";
  };
  const importMarkdown = async () => {
    if (!importSource || !onImportMarkdown || locked || reading) return;
    const sequence = importSequence.current;
    setImporting(true);
    setImportError("");
    try {
      await onImportMarkdown({
        name: importSource.name,
        text: importSource.text,
      });
      if (live.current && sequence === importSequence.current) {
        setImportNotice(
          `“${importSource.name}” 문서를 추가했습니다. 위 목록에서 규칙·참조 포함 여부를 직접 선택하세요.`,
        );
        cancelImport();
      }
    } catch (error) {
      if (live.current && sequence === importSequence.current)
        setImportError(errorText(error));
    } finally {
      if (live.current && sequence === importSequence.current)
        setImporting(false);
    }
  };
  const review = async () => {
    const version = scopeVersion.current;
    setReviewError("");
    setReviewing(true);
    try {
      await onReview();
    } catch (error) {
      if (live.current && scopeVersion.current === version)
        setReviewError(errorText(error));
    } finally {
      if (live.current && scopeVersion.current === version) setReviewing(false);
    }
  };
  return (
    <section
      className="ui-generation-composer"
      aria-label="시안 생성 요청 구성"
    >
      <div className="ui-generation-target">
        <strong>{object.title || "선택 UI 화면"}</strong>
        <span>
          {value.scope === "new-screen"
            ? `새 화면 초안 ${requestedCount}개 · 원본 유지`
            : `${scopeNames[value.scope]} · 변경안 ${requestedCount}개 · 적용 전 원본 유지`}
        </span>
        {selected ? (
          <span>
            현재 선택: {selected.type} ·{" "}
            {String(
              selected.props?.text ??
                selected.props?.label ??
                selectedElementId,
            )}
          </span>
        ) : null}
      </div>
      <label className="field-label">
        만들거나 바꿀 경험
        <textarea
          aria-label="UI 생성 요청"
          value={value.brief.prompt}
          disabled={locked}
          onChange={(event) => updateBrief("prompt", event.target.value)}
          rows={3}
          placeholder="주민이 수업을 비교하고 신청하는 문화센터 클래스 예약 화면"
        />
      </label>
      <label className="field-label">
        요청 범위
        <select
          aria-label="UI 생성 범위"
          value={value.scope}
          disabled={locked}
          onChange={(event) => {
            setReviewError("");
            onChange({
              ...value,
              scope: event.target.value as UiGenerationInput["scope"],
            });
          }}
        >
          {Object.entries(scopeNames).map(([scope, name]) => (
            <option key={scope} value={scope}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        비교할 시안 수
        <select
          aria-label="생성 시안 수"
          value={requestedCount}
          disabled={locked}
          onChange={(event) => {
            setReviewError("");
            onChange({ ...value, requestedCount: Number(event.target.value) });
          }}
        >
          {[1, 2, 3].map((count) => (
            <option key={count} value={count}>
              {count}개 · {count}회 요청
            </option>
          ))}
        </select>
      </label>
      <p className="fine-print">
        각 시안을 한 번씩 순서대로 요청합니다. 중단·오류·요청 문맥 변경 시 남은
        요청도 멈추며 자동 재시도하지 않습니다.
      </p>
      {!fullScope ? (
        <fieldset className="ui-generation-sources" disabled={locked}>
          <legend>부분 수정 대상</legend>
          <label className="ui-generation-source">
            <input
              type="radio"
              name={`generation-target-${object.id}`}
              aria-label="현재 선택 요소 따라가기"
              checked={value.targetElementIds === undefined}
              onChange={() => {
                setReviewError("");
                onChange({ ...value, targetElementIds: undefined });
              }}
            />
            <span>
              현재 선택 따라가기
              <small>
                {selected
                  ? elementName(selectedElementId!, selected)
                  : "선택 요소 없음 · 화면 전체"}
              </small>
            </span>
          </label>
          <label className="ui-generation-source">
            <input
              type="radio"
              name={`generation-target-${object.id}`}
              aria-label="화면 전체 요소 지정"
              checked={value.targetElementIds?.length === 0}
              onChange={() => {
                setReviewError("");
                onChange({ ...value, targetElementIds: [] });
              }}
            />
            <span>
              화면 전체<small>선택 변경과 관계없이 이 화면의 모든 요소</small>
            </span>
          </label>
          <details>
            <summary>
              개별 요소 지정 · {value.targetElementIds?.length ?? 0}개
            </summary>
            <label className="field-label">
              요소 찾기
              <input
                aria-label="생성 대상 요소 검색"
                value={elementQuery}
                onChange={(event) => setElementQuery(event.target.value)}
                placeholder="종류·문구·요소 ID"
              />
            </label>
            {matchedElements.slice(0, 100).map(([id, element]) => (
              <label key={id} className="ui-generation-source">
                <input
                  type="checkbox"
                  aria-label={`생성 대상 요소: ${elementName(id, element)}`}
                  checked={value.targetElementIds?.includes(id) ?? false}
                  onChange={(event) => {
                    const explicit = value.targetElementIds ?? [];
                    setReviewError("");
                    onChange({
                      ...value,
                      targetElementIds: event.target.checked
                        ? [...explicit, id]
                        : explicit.filter((target) => target !== id),
                    });
                  }}
                />
                <span>{elementName(id, element)}</span>
              </label>
            ))}
            {matchedElements.length > 100 ? (
              <p className="fine-print">
                검색 결과 {matchedElements.length}개 중 100개 표시 · 검색어로
                범위를 좁히세요.
              </p>
            ) : null}
            {!matchedElements.length ? (
              <p className="fine-print">검색에 맞는 요소가 없습니다.</p>
            ) : null}
          </details>
          <p className="fine-print">
            지정한 요소가 없으면 화면 전체에 선택한 수정 범위를 적용합니다. 요소
            재생성은 선택 요소와 그 하위 구조를 대상으로 하며, 적용 전 변경
            범위를 다시 검토합니다.
          </p>
          {missingTargetIds.length ? (
            <p className="field-error" role="alert">
              삭제되거나 없는 대상 요소: {missingTargetIds.join(" · ")}. 현재
              선택 또는 화면 전체로 대상을 다시 지정하세요.
            </p>
          ) : null}
        </fieldset>
      ) : null}

      <details>
        <summary>
          디자인 요구 보완 <span className="ui-generation-optional">선택</span>
        </summary>
        {optionalFields.map((field) => (
          <label className="field-label" key={field.key}>
            {field.label}
            <input
              aria-label={field.label}
              value={value.brief[field.key] ?? ""}
              disabled={locked}
              placeholder={field.placeholder}
              onChange={(event) => updateBrief(field.key, event.target.value)}
            />
          </label>
        ))}
        <label className="field-label">
          추가 가정
          <textarea
            aria-label="디자인 요청 가정"
            rows={3}
            value={(value.brief.assumptions ?? []).join("\n")}
            disabled={locked}
            onChange={(event) =>
              updateBrief("assumptions", event.target.value.split(/\r\n|\r|\n/))
            }
            placeholder="한 줄에 하나씩 입력하세요"
          />
        </label>
        <p className="fine-print">
          빈 항목을 모델이 알아서 안다고 가정하지 않습니다. 전송 검토에서 입력한
          내용과 빠진 항목을 확인하세요.
        </p>
      </details>

      <details>
        <summary>
          디자인 규칙·참조 자료{" "}
          <span className="ui-generation-count">
            규칙 {rules.length} · 참조 {includedReferences.length}
          </span>
        </summary>
        <p className="fine-print">
          현재 캔버스에서 직접 선택한 자료만 요청에 추가합니다. 앱
          DESIGN.md·다른 문서·checkout·로컬 연결 정보는 자동 수집하지 않습니다.
        </p>
        <label className="field-label">
          문서 찾기
          <input
            aria-label="생성 참조 문서 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="문서 이름 또는 ID"
          />
        </label>
        <fieldset disabled={locked} className="ui-generation-sources">
          <legend>디자인 규칙</legend>
          <p className="fine-print">
            기존 Markdown 원문을 참조합니다. 최대 8개, 문서당 65,536바이트. 새
            선택은 기존 화면에 채택된 규칙과 별도 검토합니다.
          </p>
          {!documents.length ? (
            <p className="fine-print">
              선택할 Markdown 문서가 없습니다. 아래에서 로컬 문서를 가져올 수
              있습니다.
            </p>
          ) : null}
          {visibleDocuments.map((source) => {
            const checked = rules.includes(source.id),
              size = byteLength(source.text);
            return (
              <label
                className="ui-generation-source"
                key={source.id}
                title={source.id}
              >
                <input
                  type="checkbox"
                  aria-label={`디자인 규칙 포함: ${source.title || source.id}`}
                  checked={checked}
                  disabled={
                    !checked &&
                    (rules.length >= UI_DESIGN_RULE_LIMITS.count ||
                      size > UI_DESIGN_RULE_LIMITS.bytes)
                  }
                  onChange={(event) =>
                    toggleRule(source.id, event.target.checked)
                  }
                />
                <FileText size={15} aria-hidden="true" />
                <span>
                  {source.title || source.id}
                  <small>
                    {size.toLocaleString()}바이트
                    {size > UI_DESIGN_RULE_LIMITS.bytes
                      ? " · 규칙 한도 초과"
                      : ""}
                  </small>
                </span>
              </label>
            );
          })}
          {missingRules.map((id) => (
            <div className="ui-generation-missing" key={id}>
              <span>없는 규칙 문서 · {id}</span>
              <button
                type="button"
                className="secondary"
                onClick={() => toggleRule(id, false)}
              >
                참조 해제
              </button>
            </div>
          ))}
        </fieldset>
        <fieldset disabled={locked} className="ui-generation-sources">
          <legend>참조 문서</legend>
          {visibleDocuments.map((source) => {
            const selection = references.find(
              (reference) =>
                reference.kind === "markdown" &&
                reference.objectId === source.id,
            );
            return (
              <label
                className="ui-generation-source"
                key={source.id}
                title={source.id}
              >
                <input
                  type="checkbox"
                  aria-label={`참조 문서 포함: ${source.title || source.id}`}
                  checked={!!selection && selection.included !== false}
                  onChange={(event) =>
                    toggleReference(
                      { kind: "markdown", objectId: source.id },
                      event.target.checked,
                    )
                  }
                />
                <FileText size={15} aria-hidden="true" />
                <span>
                  {source.title || source.id}
                  <small>
                    {byteLength(source.text).toLocaleString()}바이트
                    {selection?.included === false ? " · 전송 제외" : ""}
                  </small>
                </span>
              </label>
            );
          })}
          {!visibleDocuments.length ? (
            <p className="fine-print">
              맞는 문서가 없습니다. 이름이나 ID로 다시 검색하세요.
            </p>
          ) : null}
        </fieldset>
        {matchedDocuments.length > visibleDocuments.length ? (
          <p className="fine-print">
            {matchedDocuments.length}개 중 앞 {visibleDocuments.length}개를
            표시합니다. 이름·ID로 범위를 좁히세요.
          </p>
        ) : null}
        <fieldset disabled={locked} className="ui-generation-sources">
          <legend>선택 화면의 참조 이미지</legend>
          {Object.entries(screen?.images ?? {}).map(([imageId, image]) => {
            const selection = references.find(
              (reference) =>
                reference.kind === "image" && reference.imageId === imageId,
            );
            return (
              <label
                className="ui-generation-source"
                key={imageId}
                title={imageId}
              >
                <input
                  type="checkbox"
                  aria-label={`참조 이미지 포함: ${image.alt || imageId}`}
                  checked={!!selection && selection.included !== false}
                  onChange={(event) =>
                    toggleReference(
                      { kind: "image", imageId },
                      event.target.checked,
                    )
                  }
                />
                <ImageIcon size={15} aria-hidden="true" />
                <span>
                  {image.alt || imageId}
                  <small>
                    이름·ID·hash만 전송
                    {selection?.included === false ? " · 제외됨" : ""}
                  </small>
                </span>
              </label>
            );
          })}
          {!Object.keys(screen?.images ?? {}).length ? (
            <p className="fine-print">
              이 화면에 등록된 이미지가 없습니다. 이미지는 시안 스타일에서 먼저
              등록하세요.
            </p>
          ) : null}
        </fieldset>
        <p className="ui-generation-limitation">
          현재 연결은 이미지 픽셀을 전송하지 않습니다. 선택한 이미지도
          이름·ID·hash만 전달하므로 모델이 이미지를 봤다고 표시하지 않습니다.
        </p>
        {missingReferences.map((reference) => (
          <div className="ui-generation-missing" key={reference.id}>
            <span>
              없는 참조 자료 ·{" "}
              {reference.kind === "markdown"
                ? reference.objectId
                : reference.imageId}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={locked}
              onClick={() =>
                onChange({
                  ...value,
                  references: references.filter(
                    (item) => item.id !== reference.id,
                  ),
                })
              }
            >
              목록에서 제거
            </button>
          </div>
        ))}
        {conflicts.length ? (
          <p className="field-error" role="alert">
            같은 문서를 규칙에 포함하고 참조에서 제외했습니다. 두 목록의 포함
            범위를 맞춘 뒤 검토하세요.
          </p>
        ) : null}
        <details className="ui-generation-import">
          <summary>로컬 문서 가져오기</summary>
          <p className="fine-print">
            UTF-8 .md·.txt, 최대 65,536바이트를 기존 Markdown 오브젝트로
            추가합니다. 원본 파일은 수정하지 않습니다. 원격 사이트·GitHub
            수집이나 Figma 전체 변환은 지원하지 않습니다.
          </p>
          <label className="field-label">
            파일 선택
            <input
              ref={fileInput}
              aria-label="디자인 문서 파일 가져오기"
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              disabled={locked || reading || !onImportMarkdown}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </label>
          {!onImportMarkdown ? (
            <p className="fine-print">
              이 화면에서는 문서 가져오기를 연결하지 않았습니다. 기존 Markdown을
              선택하세요.
            </p>
          ) : null}
          {importFile ? (
            <div
              className="ui-generation-import-preview"
              aria-busy={reading || importing}
            >
              <strong>{importFile.name}</strong>
              <p className="fine-print">
                {importFile.size.toLocaleString()}바이트 ·{" "}
                {reading
                  ? "UTF-8 원문을 읽는 중"
                  : "아직 캔버스에 추가하지 않음"}
              </p>
              {importSource ? (
                <label className="field-label">
                  가져올 원문
                  <textarea
                    aria-label="가져올 문서 원문"
                    readOnly
                    value={importSource.text}
                    rows={6}
                    spellCheck={false}
                  />
                </label>
              ) : null}
              <div className="pui-actions">
                <button
                  type="button"
                  disabled={
                    locked || reading || !importSource || !onImportMarkdown
                  }
                  onClick={() => void importMarkdown()}
                >
                  <Upload size={14} />
                  문서 추가
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={importing}
                  onClick={cancelImport}
                >
                  <X size={14} />
                  가져오기 취소
                </button>
                {importError ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={locked || reading}
                    onClick={() => void readFile(importFile)}
                  >
                    파일 다시 읽기
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {importError ? (
            <p className="field-error" role="alert">
              {importError}
            </p>
          ) : null}
          {importNotice ? (
            <p className="fine-print" role="status">
              {importNotice}
            </p>
          ) : null}
        </details>
      </details>

      <div
        className="ui-generation-connection"
        aria-label="생성 연결과 전송 범위"
      >
        <strong>{connectionName(connection)}</strong>
        <span>
          {connectionLocation(connection)} · {capabilityName(connection)}
        </span>
        <span>
          {connection.source === "file"
            ? `외부 결과 ${requestedCount}개 · 이 화면의 모델 호출 없음`
            : connection.source === "fixture"
              ? `고정 예제 ${requestedCount}회 · 모델 호출 없음`
              : `개인 초안 ${requestedCount}개 · 명시 요청 ${requestedCount}회 · 검토 후 적용`}
        </span>
        {connection.source === "model" ? (
          <p className="fine-print">
            선택 연결의 구독·API 요금과 한도가 적용됩니다. 다른 유료 연결로 자동
            전환하지 않습니다.
          </p>
        ) : (
          <p className="fine-print">
            웹의 수동 편집·파일 가져오기와 Electron의 실제 모델 실행을
            구분합니다. 이 검토 버튼은 모델을 호출하지 않습니다.
          </p>
        )}
      </div>
      <button
        type="button"
        className="secondary"
        disabled={
          locked ||
          reviewing ||
          !value.brief.prompt.trim() ||
          (!fullScope && !!missingTargetIds.length) ||
          !!conflicts.length
        }
        onClick={() => void review()}
      >
        {reviewing ? "전송 내용 확인 중…" : "전송 내용 검토"}
      </button>
      {reviewError ? (
        <p className="field-error" role="alert">
          {reviewError}
        </p>
      ) : null}
      {prepared ? (
        <section className="ui-generation-review" aria-label="검토한 생성 요청">
          <p role="status">
            <strong>
              {prepared.stale
                ? "검토 이후 대상·자료·요청이 바뀌었습니다"
                : "이 내용으로 요청을 검토했습니다"}
            </strong>
          </p>
          {prepared.stale ? (
            <p className="field-error" role="alert">
              현재 내용으로 다시 검토하세요. 이전 snapshot은 자동으로 바꾸거나
              실행하지 않습니다.
            </p>
          ) : null}
          <p>{prepared.request.brief.prompt}</p>
          <dl>
            <div>
              <dt>대상</dt>
              <dd>
                {scopeNames[prepared.request.target.scope]} ·{" "}
                {object.title || prepared.request.target.objectId}
                {!["screen", "new-screen"].includes(
                  prepared.request.target.scope,
                )
                  ? ` · ${prepared.request.target.elementIds.length ? `지정 요소 ${prepared.request.target.elementIds.length}개` : "화면 전체 요소"}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>생성 기준</dt>
              <dd>
                {prepared.request.source
                  ? `개인 초안 · ${prepared.request.source.runId}`
                  : "정식 문서의 선택 화면"}
              </dd>
            </div>
            <div>
              <dt>정식 적용의 기준</dt>
              <dd>
                {prepared.request.base.revision ??
                  "개인 저장 · 서버 revision 없음"}
              </dd>
            </div>
            {prepared.request.source ? (
              <div>
                <dt>적용할 변경</dt>
                <dd>
                  {prepared.request.source.applyAsCopy ||
                  prepared.request.target.scope === "new-screen"
                    ? "이전 초안과 이번 결과를 새 화면 사본으로 보존"
                    : "이전 초안과 이번 요청의 누적 변경을 현재 문서와 비교"}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>연결</dt>
              <dd>
                {connectionName(prepared.request.connection)} ·{" "}
                {connectionLocation(prepared.request.connection)} ·{" "}
                {capabilityName(prepared.request.connection)}
              </dd>
            </div>
            <div>
              <dt>검토한 전송량</dt>
              <dd>
                합계 {reviewedBytes.toLocaleString()} UTF-8 바이트 · 호출당 최대{" "}
                {UI_GENERATION_PROMPT_LIMIT.toLocaleString()}바이트
              </dd>
            </div>
            <div>
              <dt>호출·결과</dt>
              <dd>
                {prepared.request.connection.source === "file"
                  ? `외부 도구에서 직접 실행 · 가져올 결과 ${prepared.request.resultCount}개`
                  : prepared.request.connection.source === "fixture"
                    ? `고정 예제 ${prepared.request.resultCount}회 · 모델 호출 없음`
                    : `${prepared.request.resultCount}회 순차 요청 · 호출당 결과 1개`}
              </dd>
            </div>
          </dl>
          {reviewedCalls.length !== prepared.request.resultCount ? (
            <p className="field-error" role="alert">
              검토 원문이 {reviewedCalls.length}/{prepared.request.resultCount}
              회분입니다. 실행 전에 모든 시안 요청을 다시 검토하세요.
            </p>
          ) : null}
          <p className="fine-print">
            추가 조건 미입력:{" "}
            {optionalFields
              .filter((field) => !prepared.request.brief[field.key]?.trim())
              .map((field) => field.label)
              .join(" · ") || "없음"}
            . 입력하지 않은 조건은 요청에 명시되지 않습니다.
          </p>
          {prepared.request.brief.assumptions.some((assumption) =>
            assumption.trim(),
          ) ? (
            <ul
              className="ui-generation-sent-list"
              aria-label="검토한 디자인 가정"
            >
              {prepared.request.brief.assumptions
                .filter((assumption) => assumption.trim())
                .map((assumption, index) => (
                  <li key={index}>{assumption}</li>
                ))}
            </ul>
          ) : (
            <p className="fine-print">
              추가 가정은 입력하지 않았습니다. 결과가 목적에 맞는지는 생성 후
              따로 검토하세요.
            </p>
          )}
          <p className="fine-print">
            대상 화면 구조·문구·토큰·viewport, 선택 규칙{" "}
            {Object.keys(prepared.serialized.payload.rules).length}개, 포함 참조{" "}
            {Object.keys(prepared.serialized.payload.references).length}개. 제외
            참조 {prepared.serialized.excludedReferenceIds.length}개는 아래 실제
            전송 원문에 포함하지 않습니다.
          </p>
          {Object.values(prepared.serialized.payload.references).length ? (
            <ul
              className="ui-generation-sent-list"
              aria-label="실제 전송 참조 자료"
            >
              {Object.entries(prepared.serialized.payload.references).map(
                ([id, reference]) => (
                  <li key={id}>
                    {reference.name || reference.imageId || reference.objectId}{" "}
                    ·{" "}
                    {reference.kind === "image"
                      ? "이미지 이름·ID·hash"
                      : "Markdown 원문"}
                  </li>
                ),
              )}
            </ul>
          ) : null}
          <p className="ui-generation-limitation">
            이미지 픽셀은 전송하지 않습니다. 결과의 구조·문구·스타일·화면 설정은
            검토한 범위와 비교한 뒤 적용합니다.
          </p>
          <details>
            <summary>연결과 출력 제한 상세</summary>
            {prepared.serialized.notices.map((notice) => (
              <p className="fine-print" key={notice}>
                {notice}
              </p>
            ))}
          </details>
          <details>
            <summary>실제 전송 요청 원문</summary>
            {reviewedCalls.map((call, index) => (
              <label key={index} className="field-label">
                시안 {call.payload.variation?.index ?? index + 1} /{" "}
                {prepared.request.resultCount} · {call.bytes.toLocaleString()}{" "}
                UTF-8 바이트
                {call.payload.variation?.focus ? (
                  <span className="fine-print">
                    {call.payload.variation.focus}
                  </span>
                ) : null}
                <textarea
                  aria-label={
                    index === 0
                      ? "실제 전송 요청 원문"
                      : `실제 전송 요청 원문 ${index + 1}`
                  }
                  readOnly
                  value={call.prompt}
                  rows={8}
                  spellCheck={false}
                />
              </label>
            ))}
          </details>
          <p className="fine-print">
            {prepared.request.connection.source === "file"
              ? "검토한 요청을 저장해 외부 CLI·플러그인에 직접 전달하세요. 이 화면에서는 모델을 호출하지 않습니다."
              : "검토만으로 모델을 호출하거나 정식 문서를 변경하지 않습니다. 선택한 모델로 생성을 명시적으로 시작하세요."}
          </p>
        </section>
      ) : (
        <p className="fine-print">
          전송 검토에서 실제 요청 bytes·자료·기준·연결을 확인한 뒤 명시적으로
          실행하세요. 현재 문서 revision: {revision ?? "없음 · 개인 저장"}.
        </p>
      )}
    </section>
  );
}
