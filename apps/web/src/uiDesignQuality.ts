import { validateScreen, type UiElement, type UiScreen } from "./progressiveUi";
import type { UiGenerationBrief } from "./uiGenerationContext";

export const UI_DESIGN_QUALITY_AXES = [
  {
    id: "task-fit",
    label: "과제 적합성",
    check:
      "주요 사용자의 첫 행동과 빈 상태·오류·완료 흐름을 요구와 비교하세요.",
  },
  {
    id: "hierarchy",
    label: "시각적 위계",
    check: "실제 화면에서 제목·본문·주요 동작의 크기·간격·대비를 확인하세요.",
  },
  {
    id: "consistency",
    label: "디자인 일관성",
    check: "연결된 화면의 색·타이포·간격·용어와 의도한 예외를 확인하세요.",
  },
  {
    id: "content-assets",
    label: "내용·자산",
    check:
      "현실적인 한글·근거 있는 수치·자산 사용 조건·대체 설명을 확인하세요.",
  },
  {
    id: "responsive-input",
    label: "반응형·입력",
    check:
      "작은 화면·확대 상태와 Tab/Enter/Escape·한글 IME·모달을 직접 시연하세요.",
  },
  {
    id: "editability",
    label: "수정 가능성",
    check:
      "요소 수정 후 이웃 배치·연결·수동 수정·실행 취소가 보존되는지 확인하세요.",
  },
] as const;
export type UiDesignQualityAxis = (typeof UI_DESIGN_QUALITY_AXES)[number]["id"];
export type UiDesignQualityNotes = Partial<Record<UiDesignQualityAxis, string>>;
export type UiDesignQualityCategory =
  | "schema"
  | "content"
  | "accessibility"
  | "layout"
  | "consistency"
  | "requested-state";
export type UiDesignQualityFinding = {
  id: string;
  screenId: string;
  elementId?: string;
  axis?: UiDesignQualityAxis;
  category: UiDesignQualityCategory;
  severity: "error" | "warning" | "review";
  evidence: "schema" | "fact" | "risk" | "question";
  title: string;
  reason: string;
  hint: string;
};
export type UiDesignQualityInput = {
  screen: UiScreen;
  /** Only screens the caller considers part of this flow. No canvas is collected here. */
  flowScreens?: readonly UiScreen[];
  brief?: UiGenerationBrief;
};
export type UiDesignQualityReport = {
  schema: { screenId: string; errors: string[] }[];
  screenIds: string[];
  findings: UiDesignQualityFinding[];
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown) => (typeof value === "string" ? value : "");
const normalized = (value: string) => value.trim().replace(/\s+/g, " ");
const ratioLabel = (value: number) =>
  (Math.floor(value * 1000) / 1000).toFixed(3);

/** Opaque sRGB hex only. Alpha compositing, images and browser styles are unknown. */
function hexRgb(value: unknown): [number, number, number] | null {
  if (
    typeof value !== "string" ||
    !/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
  )
    return null;
  let hex = value.slice(1).toLowerCase();
  if (
    (hex.length === 4 && hex[3] !== "f") ||
    (hex.length === 8 && hex.slice(6) !== "ff")
  )
    return null;
  if (hex.length <= 4)
    hex = [...hex.slice(0, 3)].map((part) => part + part).join("");
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}
// W3C WCAG 2.2 sRGB relative luminance and contrast ratio; no rounding at the threshold.
// https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
export function declaredHexContrast(
  foreground: unknown,
  background: unknown,
): number | null {
  const a = hexRgb(foreground),
    b = hexRgb(background);
  if (!a || !b) return null;
  const luminance = (rgb: [number, number, number]) =>
    rgb
      .map((channel) => channel / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4,
      )
      .reduce(
        (total, channel, index) =>
          total + channel * [0.2126, 0.7152, 0.0722][index],
        0,
      );
  const left = luminance(a),
    right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}
function effectiveStyle(
  element: UiElement,
  viewport?: number,
): Record<string, unknown> {
  const result = record(element.props.style) ? { ...element.props.style } : {};
  if (viewport !== undefined && record(element.props.responsive))
    for (const [name, width] of [
      ["xs", 360],
      ["sm", 480],
      ["md", 768],
      ["lg", 1024],
    ] as const)
      if (viewport >= width && record(element.props.responsive[name]))
        Object.assign(result, element.props.responsive[name]);
  return result;
}
function copyFields(element: UiElement): [string, string][] {
  const props = element.props;
  const fields = ["Heading", "Text", "Badge"].includes(element.type)
    ? ["text"]
    : ["Button", "Input", "Textarea", "Select", "Checkbox"].includes(
          element.type,
        )
      ? ["label"]
      : ["Card", "Dialog"].includes(element.type)
        ? ["title", "description"]
        : [];
  const result: [string, string][] = fields
    .filter((key) => typeof props[key] === "string")
    .map((key) => [key, string(props[key])]);
  if (element.type === "Tabs")
    (props.tabs as string[]).forEach((text, index) =>
      result.push([`tabs/${index}`, text]),
    );
  if (element.type === "Table") {
    (props.columns as string[]).forEach((text, index) =>
      result.push([`columns/${index}`, text]),
    );
    (props.rows as string[][]).forEach((row, i) =>
      row.forEach((text, j) => result.push([`rows/${i}/${j}`, text])),
    );
  }
  return result;
}
const placeholder =
  /^(?:새\s*UI\s*화면|제목을?\s*입력(?:하세요)?|샘플\s*(?:제목|내용)|lorem\s+ipsum(?:\b[\s\S]*)?|todo(?::[\s\S]*)?|tbd|heading|button|text)$/i;

/** Read-only declared-data diagnostics. No renderer, model, permission or user task is executed. */
export function inspectUiDesignQuality({
  screen,
  flowScreens = [],
  brief,
}: UiDesignQualityInput): UiDesignQualityReport {
  const byId = new Map<string, UiScreen>();
  for (const [index, value] of flowScreens.entries())
    byId.set(
      typeof value?.screenId === "string"
        ? value.screenId
        : `invalid-flow-${index}`,
      value,
    );
  const selectedId =
    typeof screen?.screenId === "string"
      ? screen.screenId
      : "invalid-selected-screen";
  byId.set(selectedId, screen);
  const schema = [...byId].map(([screenId, value]) => ({
    screenId,
    errors: validateScreen(value),
  }));
  const valid = [...byId]
    .filter(
      ([id]) => !schema.find((result) => result.screenId === id)!.errors.length,
    )
    .map(([, value]) => value);
  const findings: UiDesignQualityFinding[] = [];
  const add = (code: string, finding: Omit<UiDesignQualityFinding, "id">) =>
    findings.push({
      ...finding,
      id: [finding.screenId, finding.elementId ?? "screen", code]
        .map(encodeURIComponent)
        .join("|"),
    });
  for (const result of schema)
    result.errors.forEach((reason, index) =>
      add(`schema-${index}`, {
        screenId: result.screenId,
        category: "schema",
        severity: "error",
        evidence: "schema",
        title: "UI Spec 형식 오류",
        reason,
        hint: "원문을 보존한 뒤 해당 경로를 고치세요. 이 화면의 다른 정적 진단은 생략했습니다.",
      }),
    );
  for (const current of valid) {
    const displayed = new Set<string>();
    const visit = (id: string) => {
      const element = current.ui.elements[id];
      if (
        !element ||
        effectiveStyle(element, current.viewport?.width).display === "none"
      )
        return;
      displayed.add(id);
      element.children.forEach(visit);
    };
    visit(current.ui.root);
    const contentPresent = [...displayed].some((id) => {
      const element = current.ui.elements[id];
      return (
        copyFields(element).some(([, text]) => text.trim()) ||
        ["Image", "Input", "Textarea", "Select", "Checkbox"].includes(
          element.type,
        )
      );
    });
    if (!contentPresent)
      add("no-primary-content", {
        screenId: current.screenId,
        axis: "task-fit",
        category: "content",
        severity: "review",
        evidence: "fact",
        title: "주요 내용이 없는 화면인지 확인하세요",
        reason:
          "현재 선언한 표시 범위에서 비어 있지 않은 문구·이미지·입력 요소의 단서를 찾지 못했습니다. 픽셀과 사용자 의도는 판단하지 않았습니다.",
        hint: "빈 화면·로딩 상태가 의도라면 다음 상태와 이동 경로를 시연하세요. 그 외에는 주요 과제를 시작할 내용과 동작을 보완하세요.",
      });
    const colors = current.design?.colors;
    for (const [foreground, background, label] of [
      [colors?.foreground, colors?.background, "본문색·배경색"],
      [colors?.primaryForeground, colors?.primary, "주요 동작 글자색·주요색"],
    ] as const) {
      const ratio = declaredHexContrast(foreground, background);
      if (ratio !== null && ratio < 4.5)
        add(`token-contrast-${label}`, {
          screenId: current.screenId,
          axis: "hierarchy",
          category: "accessibility",
          severity: "warning",
          evidence: "fact",
          title: "선언한 토큰 색상쌍의 대비가 낮습니다",
          reason: `${label} ${foreground} / ${background}의 계산 대비는 약 ${ratioLabel(ratio)}:1로 일반 본문 기준 4.5:1보다 낮습니다. 실제 사용 위치와 글자 크기는 측정하지 않았습니다.`,
          hint: "일반 본문은 4.5:1, 큰 글자는 3:1 기준을 실제 적용 위치에서 확인하세요. 이 진단은 WCAG 전체 통과·실패 판정이 아닙니다.",
        });
    }
    for (const [elementId, element] of Object.entries(current.ui.elements)) {
      const location = { screenId: current.screenId, elementId };
      if (!displayed.has(elementId)) continue;
      const style = effectiveStyle(element, current.viewport?.width);
      if (style.display === "none") continue;
      const text = copyFields(element);
      for (const [field, content] of text) {
        if (placeholder.test(normalized(content)))
          add(`placeholder-${field}`, {
            ...location,
            axis: "content-assets",
            category: "content",
            severity: "review",
            evidence: "fact",
            title: "예시·미작성 문구를 확인하세요",
            reason: `${element.type}.${field}에 “${content}” 문구가 있습니다. 사용자가 의도한 실제 내용인지 자동 판단하지 않습니다.`,
            hint: "과제에 맞는 한글 문구로 바꾸거나 예시임을 명시하세요.",
          });
        if (
          current.viewport &&
          /[가-힣]/.test(content) &&
          !/\s/.test(content) &&
          [...content].length >= 40
        )
          add(`long-korean-${field}`, {
            ...location,
            axis: "responsive-input",
            category: "layout",
            severity: "warning",
            evidence: "risk",
            title: "공백 없는 긴 한글 문구의 줄바꿈을 확인하세요",
            reason: `기준 폭 ${current.viewport.width}px에서 ${element.type}.${field}가 공백 없는 ${[...content].length}자입니다. 실제 줄바꿈·넘침이 발생했는지는 측정하지 않았습니다.`,
            hint: "작은 시안 폭과 확대 상태에서 잘림·버튼 높이·읽기 순서를 직접 확인하세요. 한국어는 렌더러의 줄바꿈 정책에 따라 자연스럽게 줄이 바뀔 수 있습니다.",
          });
      }
      const primary = text.find(
        ([key]) => key === "text" || key === "label" || key === "title",
      );
      if (
        primary &&
        !primary[1].trim() &&
        ["Heading", "Text", "Badge", "Dialog"].includes(element.type)
      )
        add("empty-content", {
          ...location,
          axis: "content-assets",
          category: "content",
          severity: "warning",
          evidence: "fact",
          title: "주요 문구가 비어 있습니다",
          reason: `${element.type}.${primary[0]}가 빈 문자열입니다. 형식 검사는 빈 문구의 의미를 판단하지 않습니다.`,
          hint: "실제 내용·동작 이름을 입력하거나 빈 요소가 의도한 상태인지 확인하세요.",
        });
      for (const [field, content] of text)
        if (
          (field.startsWith("tabs/") || field.startsWith("columns/")) &&
          !content.trim()
        )
          add(`empty-heading-${field}`, {
            ...location,
            axis: "content-assets",
            category: "content",
            severity: "warning",
            evidence: "fact",
            title: "탭·표 머리글이 비어 있습니다",
            reason: `${element.type}.${field}에 표시할 문구가 없습니다.`,
            hint: "내용을 구분할 이름을 지정하고 실제 키보드·스크린리더 탐색을 확인하세요.",
          });
      if (
        ["Input", "Textarea", "Select", "Checkbox", "Button"].includes(
          element.type,
        ) &&
        !string(element.props.label).trim()
      )
        add("missing-label", {
          ...location,
          axis: "responsive-input",
          category: "accessibility",
          severity: "warning",
          evidence: "fact",
          title: "입력·동작의 label이 비어 있습니다",
          reason: `${element.type}의 label이 지정되지 않았거나 비어 있습니다. name은 바인딩 키이고 placeholder는 항상 보이는 설명이 아닙니다.`,
          hint: "요소 label을 지정하고 Play에서 실제 접근성 이름·Tab 이동·화면 설명을 확인하세요. 정적 검사만으로 스크린리더 동작을 통과 처리하지 않습니다.",
        });
      if (element.type === "Image") {
        const asset = current.images?.[string(element.props.assetId)];
        const alt = element.props.alt ?? asset?.alt;
        if (!string(alt).trim())
          add("image-alt", {
            ...location,
            axis: "content-assets",
            category: "accessibility",
            severity: "review",
            evidence: "question",
            title: "빈 이미지 대체 설명이 의도한 것인가요?",
            reason:
              "요소 override를 우선한 최종 alt가 비어 있습니다. 장식 이미지인지 정보를 전달하는 이미지인지는 이 데이터로 판단할 수 없습니다.",
            hint: "정보를 전달하면 대체 설명을 쓰세요. 순수 장식이라면 빈 설명을 유지하고 실제 화면·접근성 트리를 확인하세요.",
          });
      }
      if (current.viewport)
        for (const field of ["width", "minWidth"] as const) {
          const width = style[field];
          if (typeof width === "number" && width > current.viewport.width)
            add(`wide-${field}`, {
              ...location,
              axis: "responsive-input",
              category: "layout",
              severity: "warning",
              evidence: "risk",
              title: "선언한 요소 폭이 기준 시안보다 큽니다",
              reason: `기준 ${current.viewport.width}px에서 활성 style.${field}는 ${width}px입니다. 편집기 줌·캔버스 오브젝트 크기는 비교하지 않았습니다.`,
              hint: "허용된 width·minWidth·반응형 override를 조정하거나 가로 스크롤 의도를 실제 화면에서 확인하세요. 부모 배치와 실제 넘침을 측정한 결과는 아닙니다.",
            });
        }
      const ratio = declaredHexContrast(style.color, style.backgroundColor);
      const large =
        typeof style.fontSize === "number" &&
        (style.fontSize >= 24 ||
          (style.fontSize >= 18.667 &&
            typeof style.fontWeight === "number" &&
            style.fontWeight >= 700));
      const threshold = large ? 3 : 4.5;
      if (
        element.props.disabled !== true &&
        text.length &&
        ratio !== null &&
        ratio < threshold
      )
        add("element-contrast", {
          ...location,
          axis: "hierarchy",
          category: "accessibility",
          severity: "warning",
          evidence: "fact",
          title: "선언한 요소 색상쌍의 대비가 낮습니다",
          reason: `활성 style.color ${String(style.color)} / backgroundColor ${String(style.backgroundColor)}는 약 ${ratioLabel(ratio)}:1로 ${large ? "선언한 큰 글자" : "일반 본문"} 기준 ${threshold}:1보다 낮습니다.`,
          hint: "실제 글자 크기·상태·배경을 확인하고 색을 조정하세요. alpha·상속·이미지 배경·테마 기본값·실제 픽셀은 계산하지 않았습니다.",
        });
    }
    for (const interaction of Object.values(current.interactions)) {
      const action = interaction.action;
      if (
        (action.type === "navigate" || action.type === "openOverlay") &&
        !byId.has(action.screenId)
      )
        add(`missing-target-${interaction.id}`, {
          screenId: current.screenId,
          elementId: interaction.elementId,
          axis: "editability",
          category: "consistency",
          severity: "warning",
          evidence: "fact",
          title: "연결 목적 화면이 점검 범위에 없습니다",
          reason: `${interaction.action.type}가 가리키는 화면 ${action.screenId}를 제공된 흐름에서 찾지 못했습니다. 실제 접근 권한은 검사하지 않았습니다.`,
          hint: "전체 흐름에서 대상 화면·권한을 확인하거나 연결 목적지를 고치세요.",
        });
    }
  }
  const selected = valid.find((value) => value.screenId === selectedId);
  if (selected) {
    const peers = valid.filter((value) => value.screenId !== selected.screenId);
    const tokens = (value: UiScreen): [string, unknown][] => {
      const result: [string, unknown][] = [];
      for (const [key, token] of Object.entries(value.design ?? {})) {
        if (key === "colors" && record(token))
          for (const [name, color] of Object.entries(token))
            result.push([`colors.${name}`, color]);
        else result.push([key, token]);
      }
      return result;
    };
    for (const [name, value] of tokens(selected)) {
      const canonical = (token: unknown) =>
        hexRgb(token)?.join(",") ?? JSON.stringify(token);
      const different = peers.flatMap((peer) =>
        tokens(peer)
          .filter(
            ([key, token]) =>
              key === name && canonical(token) !== canonical(value),
          )
          .map(([, token]) => `${peer.screenId}: ${String(token)}`),
      );
      if (different.length)
        add(`token-difference-${name}`, {
          screenId: selected.screenId,
          axis: "consistency",
          category: "consistency",
          severity: "review",
          evidence: "fact",
          title: "같은 이름의 디자인 토큰 값이 다릅니다",
          reason: `${selected.screenId}의 ${name}=${String(value)}; 다른 선언은 ${different.join(" / ")}입니다. 화면별 테마·역할 차이일 수 있습니다.`,
          hint: "흐름의 공통 규칙과 의도한 예외를 검토하세요. 값을 자동 통일하거나 불일치 자체를 실패로 처리하지 않습니다.",
        });
    }
    for (const [elementId, element] of Object.entries(selected.ui.elements))
      if (
        ["Input", "Textarea", "Select", "Checkbox"].includes(element.type) &&
        string(element.props.label).trim()
      ) {
        const label = normalized(string(element.props.label));
        const different = peers.flatMap((peer) =>
          Object.entries(peer.ui.elements)
            .filter(
              ([, other]) =>
                other.type === element.type &&
                other.props.name === element.props.name &&
                string(other.props.label).trim() &&
                normalized(string(other.props.label)) !== label,
            )
            .map(
              ([id, other]) =>
                `${peer.screenId}/${id}: “${string(other.props.label)}”`,
            ),
        );
        if (different.length)
          add("field-term-difference", {
            screenId: selected.screenId,
            elementId,
            axis: "consistency",
            category: "consistency",
            severity: "review",
            evidence: "fact",
            title: "같은 입력 키의 표시 용어가 다릅니다",
            reason: `${element.type} name=${String(element.props.name)}의 label은 “${label}”이고 ${different.join(" / ")}입니다.`,
            hint: "동일한 의미의 입력이면 용어를 맞추고, 다른 역할이면 바인딩 키·설명을 구분하세요.",
          });
      }
    if (brief?.screensAndStates?.trim()) {
      const allText = valid
        .flatMap((value) =>
          Object.values(value.ui.elements)
            .flatMap(copyFields)
            .map(([, text]) => text),
        )
        .join("\n");
      const requested = brief.screensAndStates;
      const stateChecks = [
        {
          code: "empty",
          requested: /빈\s*(?:목록|상태|화면)|empty/i.test(requested),
          observed: /없(?:어|습)|비어|빈\s*(?:목록|상태)|empty/i.test(allText),
          label: "빈 목록·빈 상태",
        },
        {
          code: "error",
          requested: /오류|에러|error/i.test(requested),
          observed: /오류|잘못|필수|입력해|error|invalid/i.test(allText),
          label: "입력 오류",
        },
        {
          code: "done",
          requested: /완료|성공|success|completion/i.test(requested),
          observed: /완료|받았|성공|success|완료했/i.test(allText),
          label: "완료 상태",
        },
        {
          code: "overlay",
          requested: /모달|확인\s*창|dialog|overlay/i.test(requested),
          observed: valid.some(
            (value) =>
              Object.values(value.ui.elements).some(
                (element) => element.type === "Dialog",
              ) ||
              Object.values(value.interactions).some(
                (interaction) => interaction.action.type === "openOverlay",
              ),
          ),
          label: "모달·확인 창",
        },
      ];
      for (const state of stateChecks)
        if (state.requested && !state.observed)
          add(`requested-${state.code}`, {
            screenId: selected.screenId,
            axis: "task-fit",
            category: "requested-state",
            severity: "review",
            evidence: "question",
            title: `요청한 ${state.label}를 어디서 시연하나요?`,
            reason: `요청의 필요 화면·상태에 해당 표현이 있지만 현재 ${valid.length}개 화면의 선언 문구·구조에서는 대응 단서를 찾지 못했습니다. 의미가 다른 문구나 실제 상태 전환이 있을 수 있습니다.`,
            hint: "시연 시작점과 재현 입력을 메모하세요. 단어 검색은 구현 누락·과제 실패의 판정이 아니며 실제 재생·사용자 과제로 확인해야 합니다.",
          });
    }
  }
  return {
    schema,
    screenIds: [...byId.keys()],
    findings: findings.sort(
      (a, b) =>
        ({ error: 0, warning: 1, review: 2 })[a.severity] -
          { error: 0, warning: 1, review: 2 }[b.severity] ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ),
  };
}
