import { useEffect, useId, useRef, useState } from "react";
import { Palette } from "lucide-react";
import { supportedUiCatalog, type UiScreen } from "./progressiveUi";
import {
  changeUiLeaf,
  hasExtendedUiStyle,
  inheritedUiStyle,
  nativeUiColor,
  parseUiStyleValue,
  preserveUiFieldDraft,
  sameUiLeaf,
  uiLeaf,
  uiStylePath,
  UI_BREAKPOINTS,
  type UiBreakpoint,
  type UiFieldDraft,
  type UiFieldDraftCache,
} from "./uiStyleEditing";
import "./ui-style-controls.css";

type Props = {
  screen: UiScreen;
  onChange: (next: UiScreen) => void;
  disabled?: boolean;
};
type Choice = readonly [string, string];
type Field = {
  label: string;
  kind?: "number" | "color" | "text" | "select" | "lines";
  options?: readonly Choice[];
  numeric?: boolean;
  boolean?: boolean;
  required?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  hint?: string;
};
const fontChoices = [
  ["sans", "산세리프"],
  ["serif", "세리프"],
  ["mono", "고정폭"],
] as const;
const colorFields = [
  ["primary", "화면 주요 색"],
  ["background", "화면 배경색"],
  ["foreground", "화면 글자색"],
  ["primaryForeground", "주요 색 위의 글자색"],
  ["card", "화면 카드색"],
  ["secondary", "화면 보조 색"],
  ["muted", "화면 흐린 색"],
  ["border", "화면 경계선 색"],
] as const;
const display = (value: unknown) =>
  value === undefined
    ? ""
    : Array.isArray(value)
      ? value.join("\n")
      : String(value);

function StyleField({
  screen,
  onChange,
  disabled,
  path,
  field,
  styleKey,
  inherited,
  viewportFallback,
  draftCache,
}: Props & {
  path: string[];
  field: Field;
  styleKey?: string;
  inherited?: { value?: unknown; source: string };
  viewportFallback?: { width: number; height: number };
  draftCache?: UiFieldDraftCache;
}) {
  const id = useId();
  const current = uiLeaf(screen, path);
  const cacheKey = `${screen.screenId}/${path.join("/")}`;
  const [draft, setDraftState] = useState<UiFieldDraft>(
    () =>
      draftCache?.get(cacheKey) ?? {
        raw: display(current.value),
        basis: current,
        dirty: false,
        error: "",
      },
  );
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const setDraft = (
    update: UiFieldDraft | ((previous: UiFieldDraft) => UiFieldDraft),
  ) => {
    const next =
      typeof update === "function" ? update(draftRef.current) : update;
    draftRef.current = next;
    if (draftCache) preserveUiFieldDraft(draftCache, cacheKey, next);
    setDraftState(next);
  };
  const latest = useRef({ screen, onChange, disabled, path, viewportFallback });
  latest.current = { screen, onChange, disabled, path, viewportFallback };
  const currentText = JSON.stringify(current);
  useEffect(() => {
    setDraft((previous) =>
      previous.dirty
        ? previous
        : {
            raw: display(current.value),
            basis: current,
            dirty: false,
            error: "",
          },
    );
  }, [currentText]);
  const changed = draft.dirty && !sameUiLeaf(current, draft.basis);
  const explicitColor =
    /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(
      draft.raw.trim(),
    );
  const edit = (raw: string) =>
    setDraft((previous) => ({
      raw,
      basis: previous.dirty
        ? previous.basis
        : uiLeaf(latest.current.screen, latest.current.path),
      dirty: true,
      error: "",
    }));
  const parse = (raw: string): unknown => {
    if (styleKey) return parseUiStyleValue(styleKey, raw);
    if (field.kind === "color") return parseUiStyleValue("color", raw);
    if (field.kind === "number" || field.numeric) {
      if (!raw.trim()) {
        if (field.required)
          throw Error("값을 입력하세요. 입력은 보존했습니다.");
        return undefined;
      }
      const number = Number(raw);
      if (
        !Number.isFinite(number) ||
        number < (field.min ?? -Infinity) ||
        number > (field.max ?? Infinity) ||
        (field.integer && !Number.isInteger(number))
      )
        throw Error(
          `${field.min}~${field.max}${field.integer ? " 정수" : ""}를 입력하세요. 입력은 보존했습니다.`,
        );
      return number;
    }
    if (field.kind === "lines") return raw.split(/\r\n|\n|\r/);
    if (field.options && !raw && !field.required) return undefined;
    if (field.boolean) return raw === "true";
    return raw;
  };
  const commit = (reset = false) => {
    const pending = draftRef.current;
    if (latest.current.disabled || (!reset && !pending.dirty)) return;
    try {
      const value = reset ? undefined : parse(pending.raw);
      const next = changeUiLeaf(
        latest.current.screen,
        latest.current.path,
        value,
        pending.dirty
          ? pending.basis
          : uiLeaf(latest.current.screen, latest.current.path),
        latest.current.viewportFallback,
      );
      latest.current.onChange(next);
      setDraft({
        raw: display(value),
        basis: uiLeaf(next, latest.current.path),
        dirty: false,
        error: "",
      });
    } catch (error) {
      setDraft((previous) => ({
        ...previous,
        error:
          error instanceof Error
            ? error.message
            : "값을 반영하지 못했습니다. 입력은 보존했습니다.",
      }));
    }
  };
  const keyDown = (
    event: React.KeyboardEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ) => {
    if (
      event.key === "Enter" &&
      !event.nativeEvent.isComposing &&
      field.kind !== "lines"
    ) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    }
  };
  const shared = {
    id,
    "aria-label": field.label,
    "aria-describedby": `${id}-hint`,
    "aria-invalid": !!draft.error || changed,
    disabled,
    value: draft.raw,
    onChange: (
      event: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) => edit(event.target.value),
    onBlur: () => commit(),
    onKeyDown: keyDown,
  };
  return (
    <div className="ui-style-field" data-ui-field={path.join("/")}>
      <div className="ui-style-field-label">
        <label htmlFor={id}>{field.label}</label>
        {!field.required ? (
          <button
            type="button"
            className="ui-style-reset secondary"
            aria-label={`${field.label} 기본값 복귀`}
            title="이 값만 제거하고 기본값을 사용합니다"
            disabled={disabled || (!current.present && !draft.dirty)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => commit(true)}
          >
            초기화
          </button>
        ) : null}
      </div>
      {field.kind === "select" ? (
        <select {...shared}>
          {!field.required ? <option value="">기본값 사용</option> : null}
          {field.options?.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      ) : field.kind === "lines" ? (
        <textarea {...shared} rows={3} />
      ) : field.kind === "color" ? (
        <div className="ui-style-color-row">
          <input {...shared} type="text" placeholder="#RRGGBB · transparent" />
          <span
            className={`ui-style-color-picker-shell${explicitColor ? "" : " is-empty"}`}
          >
            <input
              type="color"
              className="ui-style-color-picker"
              aria-label={`${field.label} 팔레트`}
              title={`${field.label} 선택${explicitColor ? "" : " · 현재 기본값 또는 투명"}`}
              disabled={disabled}
              value={nativeUiColor(draft.raw)}
              onChange={(event) => edit(event.target.value)}
              onBlur={() => commit()}
            />
            {!explicitColor ? <Palette size={16} aria-hidden="true" /> : null}
          </span>
        </div>
      ) : (
        <input
          {...shared}
          type="text"
          inputMode={field.kind === "number" ? "decimal" : undefined}
          placeholder={
            inherited?.value !== undefined ? display(inherited.value) : "기본값"
          }
        />
      )}
      <small id={`${id}-hint`} className="ui-style-hint">
        {current.present
          ? "직접 지정"
          : inherited
            ? `${inherited.source}${inherited.value !== undefined ? ` · ${display(inherited.value)}` : ""}`
            : "화면 기본값 사용"}
        {field.hint ? ` · ${field.hint}` : ""}
        {field.kind === "color" ? " · 팔레트 또는 색상 코드, transparent" : ""}
      </small>
      {changed ? (
        <p className="ui-style-error" role="status">
          입력 중 이 값이 변경되었습니다. 입력을 보존했습니다.
        </p>
      ) : null}
      {draft.error ? (
        <p className="ui-style-error" role="alert">
          {draft.error}
        </p>
      ) : null}
      {changed || draft.error ? (
        <button
          type="button"
          className="ui-style-reload secondary"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const value = uiLeaf(latest.current.screen, latest.current.path);
            setDraft({
              raw: display(value.value),
              basis: value,
              dirty: false,
              error: "",
            });
          }}
        >
          현재 값 불러오기
        </button>
      ) : null}
    </div>
  );
}

export function ScreenStyleControls({
  screen,
  onChange,
  disabled,
  viewportFallback,
}: Props & {
  viewportFallback?: { width: number; height: number };
}) {
  const blocked = !hasExtendedUiStyle(screen);
  const fields: [string, Field][] = [
    [
      "fontFamily",
      { label: "화면 기본 글꼴", kind: "select", options: fontChoices },
    ],
    [
      "fontSize",
      {
        label: "화면 기본 글자 크기",
        kind: "number",
        min: 10,
        max: 32,
        hint: "10~32px",
      },
    ],
    [
      "lineHeight",
      {
        label: "화면 기본 줄 높이",
        kind: "number",
        min: 1,
        max: 2.5,
        hint: "1~2.5배",
      },
    ],
    [
      "padding",
      {
        label: "화면 기본 여백",
        kind: "number",
        min: 0,
        max: 96,
        hint: "0~96px",
      },
    ],
    [
      "radius",
      {
        label: "화면 기본 모서리",
        kind: "number",
        min: 0,
        max: 96,
        hint: "0~96px",
      },
    ],
  ];
  return (
    <section className="ui-style-controls" aria-label="화면 기본 스타일">
      <h4>화면 기본 스타일</h4>
      <p className="ui-style-note">
        이 화면의 기본값입니다. 요소의 직접 지정 값은 유지됩니다.
      </p>
      {blocked ? (
        <p className="ui-style-note">
          이 카탈로그의 원문을 유지합니다. 1.1.0 전환을 검토한 뒤 스타일·기준
          크기를 편집하세요.
        </p>
      ) : null}
      <div className="ui-style-grid">
        {colorFields.slice(0, 3).map(([key, label]) => (
          <StyleField
            key={`${screen.screenId}/color/${key}`}
            screen={screen}
            onChange={onChange}
            disabled={disabled || blocked}
            path={["design", "colors", key]}
            field={{ label, kind: "color" }}
          />
        ))}
      </div>
      <h4>글자와 여백</h4>
      <div className="ui-style-grid">
        {fields.map(([key, field]) => (
          <StyleField
            key={`${screen.screenId}/design/${key}`}
            screen={screen}
            onChange={onChange}
            disabled={disabled || blocked}
            path={["design", key]}
            field={field}
          />
        ))}
      </div>
      <details className="ui-style-category">
        <summary>추가 색상</summary>
        <div className="ui-style-grid">
          {colorFields.slice(3).map(([key, label]) => (
            <StyleField
              key={`${screen.screenId}/color/${key}`}
              screen={screen}
              onChange={onChange}
              disabled={disabled || blocked}
              path={["design", "colors", key]}
              field={{ label, kind: "color" }}
            />
          ))}
        </div>
      </details>
      <h4>시안 기준 크기</h4>
      <p className="ui-style-note">
        시안 내부의 실제 viewport입니다. 캔버스 크기·편집기 줌과 따로
        저장합니다.
      </p>
      <div className="ui-style-grid">
        {(["width", "height"] as const).map((key) => (
          <StyleField
            key={`${screen.screenId}/viewport/${key}`}
            screen={screen}
            onChange={onChange}
            disabled={disabled || blocked}
            path={["viewport", key]}
            viewportFallback={viewportFallback}
            field={{
              label: key === "width" ? "기준 화면 너비" : "기준 화면 높이",
              kind: "number",
              required: true,
              integer: true,
              min: 240,
              max: key === "width" ? 2560 : 4096,
              hint: `px · ${key === "width" ? "240~2560" : "240~4096"}`,
            }}
            inherited={{
              source: viewportFallback ? "캔버스 화면 크기" : "미지정 기준값",
              value: viewportFallback?.[key] ?? (key === "width" ? 420 : 560),
            }}
          />
        ))}
      </div>
    </section>
  );
}

const elementTextFields: Record<string, [string, Field][]> = {
  Heading: [
    ["text", { label: "제목 문구", required: true }],
    [
      "level",
      {
        label: "제목 단계",
        kind: "select",
        numeric: true,
        min: 1,
        max: 3,
        options: [
          ["1", "제목 1"],
          ["2", "제목 2"],
          ["3", "제목 3"],
        ],
      },
    ],
  ],
  Text: [["text", { label: "본문 문구", required: true }]],
  Button: [["label", { label: "버튼 문구", required: true }]],
  Badge: [["text", { label: "배지 문구", required: true }]],
  Card: [
    ["title", { label: "카드 제목" }],
    ["description", { label: "카드 설명" }],
  ],
  Dialog: [
    ["title", { label: "모달 제목", required: true }],
    ["description", { label: "모달 설명" }],
  ],
  Image: [
    ["alt", { label: "이미지 대체 설명" }],
    [
      "fit",
      {
        label: "이미지 맞춤",
        kind: "select",
        options: [
          ["cover", "채워서 자르기"],
          ["contain", "전체 보이기"],
        ],
      },
    ],
  ],
  Stack: [
    [
      "direction",
      {
        label: "배치 방향",
        kind: "select",
        options: [
          ["vertical", "세로"],
          ["horizontal", "가로"],
        ],
      },
    ],
  ],
  Grid: [
    [
      "columns",
      {
        label: "기본 Grid 열",
        kind: "number",
        min: 1,
        max: 12,
        integer: true,
        required: true,
      },
    ],
  ],
  Select: [
    [
      "options",
      {
        label: "선택지 목록",
        kind: "lines",
        required: true,
        hint: "한 줄에 하나",
      },
    ],
  ],
  Tabs: [
    [
      "tabs",
      { label: "탭 목록", kind: "lines", required: true, hint: "한 줄에 하나" },
    ],
    ["value", { label: "선택한 탭" }],
  ],
  Skeleton: [
    [
      "height",
      {
        label: "빈 영역 높이",
        kind: "number",
        integer: true,
        min: 1,
        max: 1000,
      },
    ],
  ],
};
const variants = [
  ["default", "주요"],
  ["secondary", "보조"],
  ["outline", "테두리"],
  ["destructive", "위험 동작"],
  ["ghost", "배경 없음"],
] as const;
const alignment = [
  ["stretch", "늘리기"],
  ["flex-start", "시작"],
  ["center", "가운데"],
  ["flex-end", "끝"],
  ["baseline", "글자 기준선"],
] as const;
const styleFields: [string, Field][] = [
  ["color", { label: "요소 글자색", kind: "color" }],
  ["backgroundColor", { label: "요소 배경색", kind: "color" }],
  ["fontFamily", { label: "요소 글꼴", kind: "select", options: fontChoices }],
  ["fontSize", { label: "요소 글자 크기", kind: "number", hint: "10~96px" }],
  [
    "fontWeight",
    {
      label: "요소 글자 굵기",
      kind: "select",
      options: [400, 500, 600, 700, 800, 900].map((n) => [
        String(n),
        String(n),
      ]),
    },
  ],
  ["lineHeight", { label: "요소 줄 높이", kind: "number", hint: "1~2.5배" }],
  [
    "textAlign",
    {
      label: "글자 정렬",
      kind: "select",
      options: [
        ["left", "왼쪽"],
        ["center", "가운데"],
        ["right", "오른쪽"],
      ],
    },
  ],
  ["width", { label: "요소 너비", hint: "px·%·auto·fit-content" }],
  ["height", { label: "요소 높이", hint: "px·%·auto·fit-content" }],
  ["minWidth", { label: "요소 최소 너비", hint: "px·%·auto·fit-content" }],
  ["maxWidth", { label: "요소 최대 너비", hint: "px·%·auto·fit-content" }],
  ["gap", { label: "요소 간격", kind: "number", hint: "0~192px" }],
  ["padding", { label: "요소 안쪽 여백", kind: "number", hint: "0~192px" }],
  ["paddingTop", { label: "위 안쪽 여백", kind: "number" }],
  ["paddingRight", { label: "오른쪽 안쪽 여백", kind: "number" }],
  ["paddingBottom", { label: "아래 안쪽 여백", kind: "number" }],
  ["paddingLeft", { label: "왼쪽 안쪽 여백", kind: "number" }],
  ["marginTop", { label: "위 바깥 여백", kind: "number" }],
  ["marginBottom", { label: "아래 바깥 여백", kind: "number" }],
  ["borderRadius", { label: "요소 모서리", kind: "number", hint: "0~192px" }],
  ["borderColor", { label: "요소 경계선 색", kind: "color" }],
  ["borderWidth", { label: "요소 경계선 두께", kind: "number", hint: "0~8px" }],
  [
    "shadow",
    {
      label: "요소 그림자",
      kind: "select",
      options: [
        ["none", "없음"],
        ["sm", "작게"],
        ["md", "중간"],
      ],
    },
  ],
];
const layoutStyles: [string, Field][] = [
  [
    "display",
    {
      label: "표시 방식",
      kind: "select",
      options: [
        ["block", "블록"],
        ["flex", "Flex"],
        ["grid", "Grid"],
        ["none", "숨김"],
      ],
    },
  ],
  [
    "flexDirection",
    {
      label: "반응형 배치 방향",
      kind: "select",
      options: [
        ["row", "가로"],
        ["column", "세로"],
        ["row-reverse", "가로 역순"],
        ["column-reverse", "세로 역순"],
      ],
    },
  ],
  [
    "flexWrap",
    {
      label: "줄바꿈",
      kind: "select",
      options: [
        ["nowrap", "한 줄 유지"],
        ["wrap", "자동 줄바꿈"],
      ],
    },
  ],
  ["alignItems", { label: "교차축 정렬", kind: "select", options: alignment }],
  [
    "justifyContent",
    {
      label: "주축 정렬",
      kind: "select",
      options: [
        ["flex-start", "시작"],
        ["center", "가운데"],
        ["flex-end", "끝"],
        ["space-between", "양 끝과 사이"],
        ["space-around", "양옆 균등"],
        ["space-evenly", "모두 균등"],
      ],
    },
  ],
  ["columns", { label: "반응형 Grid 열", kind: "number", hint: "1~12열" }],
];

export function ElementStyleControls({
  screen,
  elementId,
  onChange,
  disabled,
}: Props & { elementId: string }) {
  const [breakpoint, setBreakpoint] = useState<UiBreakpoint>("base");
  const drafts = useRef<UiFieldDraftCache>(new Map());
  const breakpointId = useId();
  const element = screen.ui.elements[elementId];
  if (!element)
    return (
      <p className="ui-style-note" role="status">
        선택 요소가 없습니다. 화면에서 요소를 선택하세요.
      </p>
    );
  const blocked = !hasExtendedUiStyle(screen);
  const unsupported = !supportedUiCatalog(screen.catalog);
  const fields = [...(elementTextFields[element.type] ?? [])];
  if (["Input", "Textarea", "Select", "Checkbox"].includes(element.type)) {
    fields.unshift(
      ["name", { label: "입력 이름", required: true }],
      [
        "label",
        { label: "입력 레이블", required: element.type === "Checkbox" },
      ],
    );
    if (["Input", "Textarea"].includes(element.type))
      fields.push(["placeholder", { label: "입력 안내" }]);
    if (element.type !== "Checkbox")
      fields.push(["value", { label: "입력 값" }]);
  }
  if (["Button", "Badge"].includes(element.type))
    fields.push([
      "variant",
      { label: "요소 강조 방식", kind: "select", options: variants },
    ]);
  if (
    ["Input", "Textarea", "Select", "Checkbox", "Button"].includes(element.type)
  )
    fields.push([
      "disabled",
      {
        label: "입력·동작 비활성화",
        kind: "select",
        boolean: true,
        options: [
          ["false", "사용 가능"],
          ["true", "비활성화"],
        ],
      },
    ]);
  if (element.type === "Text")
    fields.push([
      "muted",
      {
        label: "본문 강조",
        kind: "select",
        boolean: true,
        options: [
          ["false", "기본 글자색"],
          ["true", "보조 글자색"],
        ],
      },
    ]);
  if (element.type === "Checkbox")
    fields.push([
      "checked",
      {
        label: "체크박스 초기 상태",
        kind: "select",
        boolean: true,
        options: [
          ["false", "선택 안 함"],
          ["true", "선택함"],
        ],
      },
    ]);
  if (element.type === "Image")
    fields.unshift([
      "assetId",
      {
        label: "시안 이미지 선택",
        kind: "select",
        required: true,
        options: Object.entries(screen.images ?? {}).map(([id, image]) => [
          id,
          image.alt || id,
        ]),
      },
    ]);
  const renderField = (
    key: string,
    field: Field,
    path: string[],
    isStyle = false,
  ) => (
    <StyleField
      key={`${screen.screenId}/${elementId}/${path.join("/")}`}
      screen={screen}
      onChange={onChange}
      disabled={disabled || unsupported || (isStyle && blocked)}
      path={path}
      field={field}
      styleKey={isStyle ? key : undefined}
      inherited={
        isStyle
          ? inheritedUiStyle(screen, elementId, breakpoint, key)
          : undefined
      }
      draftCache={drafts.current}
    />
  );
  return (
    <section className="ui-style-controls" aria-label="선택 요소 스타일">
      <h4>요소 내용</h4>
      <div className="ui-style-grid">
        {fields.map(([key, field]) =>
          renderField(key, field, ["ui", "elements", elementId, "props", key]),
        )}
      </div>
      <h4>요소 스타일</h4>
      {blocked ? (
        <p className="ui-style-note">
          {unsupported
            ? "호환 카탈로그가 없어 원문을 보존합니다. 호환 버전을 검토하세요."
            : "현재 카탈로그의 문구는 편집할 수 있습니다. 스타일은 1.1.0 전환을 검토한 뒤 편집하세요."}
        </p>
      ) : null}
      <label className="ui-style-breakpoint" htmlFor={breakpointId}>
        스타일 적용 폭
        <select
          id={breakpointId}
          aria-label="스타일 적용 폭"
          value={breakpoint}
          disabled={disabled || blocked}
          onChange={(event) =>
            setBreakpoint(event.target.value as UiBreakpoint)
          }
        >
          {UI_BREAKPOINTS.map(([bp, width]) => (
            <option key={bp} value={bp}>
              {bp === "base" ? "모든 폭" : `${width}px 이상 (${bp})`}
            </option>
          ))}
        </select>
      </label>
      <p className="ui-style-note">
        {breakpoint === "base"
          ? "모든 크기의 기본값입니다. 큰 폭에서 지정한 값이 우선합니다."
          : "이 폭 이상에만 덮어씁니다. 비운 값은 더 작은 폭과 화면 기본값을 따릅니다."}
      </p>
      <details className="ui-style-category" open>
        <summary>글자와 색</summary>
        <div className="ui-style-grid">
          {styleFields
            .slice(0, 7)
            .map(([key, field]) =>
              renderField(
                key,
                field,
                uiStylePath(elementId, breakpoint, key),
                true,
              ),
            )}
        </div>
      </details>
      <details className="ui-style-category">
        <summary>크기·간격·배치</summary>
        <div className="ui-style-grid">
          {[...styleFields.slice(7, 19), ...layoutStyles].map(([key, field]) =>
            renderField(
              key,
              field,
              uiStylePath(elementId, breakpoint, key),
              true,
            ),
          )}
        </div>
      </details>
      <details className="ui-style-category">
        <summary>모서리와 경계선</summary>
        <div className="ui-style-grid">
          {styleFields
            .slice(19)
            .map(([key, field]) =>
              renderField(
                key,
                field,
                uiStylePath(elementId, breakpoint, key),
                true,
              ),
            )}
        </div>
      </details>
    </section>
  );
}
