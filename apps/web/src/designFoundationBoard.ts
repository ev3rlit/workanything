import type { CanvasObject } from "./document";
import {
  parseDesignFoundation,
  planDesignFoundationApplication,
  type DesignTokenRef,
  type ParsedDesignFoundation,
} from "./designFoundation";
import {
  DESIGN_FOUNDATION_FORMAT,
  requireSupportedDesignFoundation,
} from "./designFoundationMetadata";
import { UI_DESIGN_CONTEXT_FORMAT } from "./uiDesignContext";
import { sameUiContext } from "./uiDraftApplication";
import { declaredHexContrast } from "./uiDesignQuality";
import { uiGenerationScreenHash } from "./uiGenerationContext";
import type { UiStyle } from "./progressivePresentation";
import {
  createUiScreen,
  screenData,
  validateScreen,
  type UiElement,
  type UiScreen,
} from "./progressiveUi";

const neutral: UiStyle = {
  fontFamily: "sans",
  fontSize: 12,
  fontWeight: 400,
  lineHeight: 1.5,
  color: "#202631",
};
const shadowLabel = {
  none: "none · 그림자 없음",
  sm: "sm · 0 3px 12px #0000000d",
  md: "md · 0 8px 24px #00000014",
};
const groupName = {
  color: "색",
  fontFamily: "글꼴 계열",
  fontSize: "글자 크기",
  fontWeight: "글자 굵기",
  lineHeight: "줄 높이",
  space: "간격",
  radius: "모서리",
  borderWidth: "테두리",
  shadow: "그림자",
  number: "기타 숫자",
};
/** A derived, static ui-screen. Only an explicit caller action creates or refreshes it. */
export function createFoundationBoard(
  source: CanvasObject,
  parsed: ParsedDesignFoundation,
  existing?: CanvasObject,
): CanvasObject {
  if (source.kind !== "markdown")
    throw Error("디자인 기준표의 원본은 Markdown 오브젝트여야 합니다.");
  const checked = parseDesignFoundation(source.text);
  if (
    checked.hash !== parsed.hash ||
    !sameUiContext(checked.definition, parsed.definition)
  )
    throw Error(
      "디자인 원문이 검토한 토큰과 다릅니다. 최신 원문을 다시 읽으세요.",
    );
  if (existing) {
    const metadata = requireSupportedDesignFoundation(
      existing.data.designFoundation,
    );
    if (
      existing.kind !== "ui-screen" ||
      metadata?.role !== "board" ||
      metadata.sourceId !== source.id
    )
      throw Error("같은 원본에 연결된 디자인 기준표만 새로고칠 수 있습니다.");
  }
  const definition = checked.definition;
  const id = existing?.id ?? crypto.randomUUID();
  const elements: Record<string, UiElement> = {};
  // Labels/layout are the board's neutral measuring surface. Actual samples keep
  // resolved component bindings; a token specimen overrides only its named value.
  const fixed = new Map<
    string,
    { style: UiStyle; props?: Record<string, unknown> }
  >();
  const overrides = new Map<string, UiStyle>();
  const surfaces: string[] = [];
  const node = (
    key: string,
    type: string,
    props: Record<string, unknown>,
    children: string[] = [],
  ) => {
    if (elements[key]) throw Error(`기준표 요소 ID가 중복되었습니다: ${key}`);
    elements[key] = { type, props, children };
    return key;
  };
  const label = (key: string, text: string, style: UiStyle = {}) => {
    const values = { ...neutral, ...style };
    fixed.set(key, { style: values });
    return node(key, "Text", { text, style: values });
  };
  const heading = (key: string, text: string) => {
    const style = { ...neutral, fontSize: 20, fontWeight: 700 };
    fixed.set(key, { style });
    return node(key, "Heading", { text, level: 2, style });
  };
  const stack = (key: string, children: string[], style: UiStyle = {}) => {
    const values = { gap: 8, padding: 0, ...style };
    fixed.set(key, {
      style: values,
      props: { direction: "vertical", gap: 8, padding: 0 },
    });
    return node(
      key,
      "Stack",
      { direction: "vertical", gap: 8, padding: 0, style: values },
      children,
    );
  };
  const grid = (key: string, children: string[], columns = 3) => {
    const style = { gap: 16, columns };
    fixed.set(key, { style, props: { columns, gap: 16, padding: 0 } });
    return node(
      key,
      "Grid",
      {
        columns,
        gap: 16,
        padding: 0,
        style,
        responsive: { xs: { columns: 1 }, md: { columns } },
      },
      children,
    );
  };
  const usage = (ref: DesignTokenRef) => {
    const paths: string[] = [];
    const visit = (value: unknown, path: string) => {
      if (value === ref) paths.push(path);
      else if (value && typeof value === "object")
        for (const [key, entry] of Object.entries(value))
          visit(entry, path ? `${path}.${key}` : key);
    };
    visit(definition.screen, "screen");
    visit(definition.components, "components");
    return paths.length
      ? `사용처: ${paths.slice(0, 3).join(" · ")}${paths.length > 3 ? ` 외 ${paths.length - 3}개 (원문 참조)` : ""}`
      : "사용처: 아직 화면·컴포넌트에 연결하지 않은 토큰";
  };
  const specimen = (
    key: string,
    ref: DesignTokenRef,
    value: string,
    sample: string,
  ) =>
    stack(key, [
      label(`${key}-name`, ref, { fontWeight: 600 }),
      sample,
      label(`${key}-value`, value, { fontFamily: "mono" }),
      label(`${key}-usage`, usage(ref)),
    ]);
  const sections: string[] = [
    heading("foundation-title", `${definition.name} · 디자인 기준표`),
    label(
      "foundation-source",
      `고정 출처: ${source.title || "DESIGN.md"} · ${checked.hash}`,
    ),
    label(
      "foundation-explanation",
      "표시한 px는 시안 기준 폭의 CSS 픽셀입니다. 캔버스 확대율과 별개이며, 원문을 바꿔도 이 기준표는 명시적으로 새로고칠 때만 바뀝니다.",
    ),
  ];
  let rows = 0;
  const colors = Object.entries(definition.tokens.color).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const swatches = colors.map(([name, value]) => {
    const key = `foundation-color-${name}`;
    const black = declaredHexContrast("#000000", value),
      white = declaredHexContrast("#ffffff", value);
    const sampleChildren =
      black !== null && white !== null
        ? [
            label(`${key}-contrast`, "Aa 가나다", {
              color: black >= white ? "#000000" : "#ffffff",
              fontSize: 18,
              fontWeight: 600,
            }),
          ]
        : [];
    const swatch = stack(`${key}-swatch`, sampleChildren, {
      backgroundColor: value,
      height: 64,
      padding: 12,
      borderWidth: 1,
      borderColor: "#d5dbe5",
    });
    // Translucent tokens remain exact and get a known white substrate; their name/value stay outside.
    const base = stack(`${key}-substrate`, [swatch], {
      backgroundColor: "#ffffff",
      padding: 0,
    });
    return specimen(key, `color.${name}`, value, base);
  });
  sections.push(heading("foundation-colors-title", "색과 사용처"));
  sections.push(
    swatches.length
      ? grid("foundation-colors", swatches, 4)
      : label(
          "foundation-colors-empty",
          "색 토큰이 없습니다. 화면과 버튼은 현재 카탈로그 기본색을 사용합니다.",
        ),
  );
  sections.push(
    label(
      "foundation-color-note",
      "불투명 견본의 글자는 검정/흰색 중 대비가 높은 쪽입니다. 알파·transparent 견본은 흰 바탕 위에 표시하며 색 이름·값은 견본 밖에 둡니다.",
    ),
  );
  rows += Math.ceil(swatches.length / 4) * 150;

  sections.push(heading("foundation-type-title", "한글·영문 타이포그래피"));
  const titleSample = node("foundation-sample-heading", "Heading", {
    text: "다음에 읽을 책을 만나세요 · Find your next book",
    level: 1,
  });
  const bodySample = node("foundation-sample-body", "Text", {
    text: "책과 예약 날짜를 확인하고 다음 행동을 선택하세요. Read the details, choose a day, and confirm your request.",
  });
  const typeSurface = stack("foundation-type-surface", [
    titleSample,
    bodySample,
  ]);
  surfaces.push(typeSurface);
  sections.push(typeSurface);
  const typeSamples: string[] = [];
  for (const group of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
  ] as const)
    for (const [name, value] of Object.entries(definition.tokens[group]).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    )) {
      const key = `foundation-${group}-${name}`;
      const style: UiStyle = { [group]: value };
      if (group === "lineHeight") style.width = 200;
      const sample = node(`${key}-sample`, "Text", {
        text:
          group === "lineHeight"
            ? "읽기 쉬운 문장과 줄 사이 여백을 함께 봅니다. Read a clear line of text."
            : group === "fontSize"
              ? "가 Aa"
              : "가나다 · Book a class",
        style,
      });
      overrides.set(sample, style);
      typeSamples.push(
        specimen(
          key,
          `${group}.${name}`,
          `${value}${group === "fontSize" ? "px" : group === "lineHeight" ? "배" : ""}`,
          sample,
        ),
      );
    }
  if (typeSamples.length)
    sections.push(grid("foundation-type-tokens", typeSamples, 3));
  sections.push(
    label(
      "foundation-font-note",
      "글꼴은 sans/serif/mono 계열과 설치된 한글·영문 대체 글꼴로 표시합니다. 이 기준표는 글꼴 파일 설치나 모든 기기의 동일한 글자 모양을 보장하지 않습니다.",
    ),
  );
  rows += 160 + Math.ceil(typeSamples.length / 3) * 150;

  sections.push(heading("foundation-space-title", "실제 간격"));
  const spaces = Object.entries(definition.tokens.space)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => {
      const key = `foundation-space-${name}`;
      const blocks = [0, 1].map((index) =>
        stack(`${key}-block-${index}`, [], {
          width: 24,
          height: 24,
          backgroundColor: "#202631",
          flexShrink: 0,
        }),
      );
      const sample = stack(`${key}-sample`, blocks, {
        flexDirection: "row",
        gap: value,
        alignItems: "center",
        overflow: "auto",
      });
      return specimen(
        key,
        `space.${name}`,
        `${value}px · 두 블록 사이의 실제 gap`,
        sample,
      );
    });
  sections.push(
    spaces.length
      ? grid("foundation-spacing", spaces, 3)
      : label(
          "foundation-space-empty",
          "간격 토큰이 없습니다. 예시의 배치 여백은 기준표 설명용 값입니다.",
        ),
  );
  rows += Math.ceil(spaces.length / 3) * 120;

  sections.push(heading("foundation-shape-title", "모서리·테두리·그림자"));
  const shapeSamples: string[] = [];
  for (const group of ["radius", "borderWidth", "shadow"] as const)
    for (const [name, value] of Object.entries(definition.tokens[group]).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    )) {
      const key = `foundation-${group}-${name}`;
      const style: UiStyle = {
        backgroundColor: "#ffffff",
        color: "#202631",
        height: 104,
        padding: 16,
        borderWidth: group === "shadow" ? 0 : 1,
        borderColor: "#596579",
        borderRadius: 0,
        shadow: "none",
        [group === "radius" ? "borderRadius" : group]: value,
      };
      const sample = node(`${key}-sample`, "Card", {
        title: groupName[group],
        description: "실제 렌더링 예시",
        style,
      });
      // A measured specimen is independent of the default Card's linked decoration.
      fixed.set(sample, { style });
      const shown =
        group === "shadow"
          ? shadowLabel[value as keyof typeof shadowLabel]
          : `${value}px`;
      shapeSamples.push(specimen(key, `${group}.${name}`, shown, sample));
    }
  sections.push(
    shapeSamples.length
      ? grid("foundation-shapes", shapeSamples, 3)
      : label(
          "foundation-shape-empty",
          "모서리·테두리·그림자 토큰이 없습니다.",
        ),
  );
  rows += Math.ceil(shapeSamples.length / 3) * 190;

  sections.push(heading("foundation-controls-title", "버튼과 입력 상태"));
  const controls = [
    node("foundation-button-default", "Button", {
      label: "예약하기 · 기본",
      variant: "default",
    }),
    node("foundation-button-secondary", "Button", {
      label: "돌아가기 · 보조",
      variant: "secondary",
    }),
    node("foundation-button-disabled", "Button", {
      label: "처리 불가 · 비활성",
      variant: "default",
      disabled: true,
    }),
    node("foundation-input-default", "Input", {
      name: "foundation-default-name",
      label: "이름 · 기본 상태",
      placeholder: "이름을 입력하세요",
    }),
    node("foundation-input-error", "Input", {
      name: "foundation-error-name",
      label: "이름 · 오류 표시 예시",
      placeholder: "이름을 입력하세요",
    }),
    label(
      "foundation-input-error-text",
      "이름을 입력하세요. 입력을 고친 뒤 다시 확인하세요. (오류 문구 예시)",
      { color: definition.tokens.color.error ?? "#b42318" },
    ),
  ];
  const controlSurface = stack("foundation-controls-surface", controls);
  surfaces.push(controlSurface);
  sections.push(controlSurface);
  sections.push(
    label(
      "foundation-controls-note",
      "실제 카탈로그의 버튼·입력을 표시한 상태 예시입니다. 자동 검증·저장·결제나 실제 예약 동작은 연결하지 않았습니다. 오류 문구는 고정 예시이며 모델이나 검증기의 판정이 아닙니다.",
    ),
  );
  rows += 360;

  sections.push(heading("foundation-layout-title", "작은 화면과 사용 흐름"));
  const cards = ["목록에서 찾기", "상세에서 확인", "완료와 다음 행동"].map(
    (title, index) =>
      node(`foundation-flow-${index}`, "Card", {
        title,
        description: [
          "무엇을 고를 수 있는지 먼저 보여 줍니다.",
          "내용과 입력 오류를 같은 맥락에 둡니다.",
          "처리 결과와 돌아갈 곳을 알려 줍니다.",
        ][index],
      }),
  );
  const responsiveGrid = node(
    "foundation-responsive-grid",
    "Grid",
    {
      columns: 3,
      gap: 16,
      responsive: { xs: { columns: 1 }, md: { columns: 3 } },
    },
    cards,
  );
  const gridSurface = stack("foundation-grid-surface", [responsiveGrid]);
  surfaces.push(gridSurface);
  sections.push(gridSurface);
  sections.push(
    label(
      "foundation-layout-note",
      "기준 폭 960px의 배치 예시입니다. 작은 폭에서는 1열, 768px 이상에서는 지정된 Grid 열로 표시합니다. 목록 → 상세 → 완료는 읽기 순서 예시이며 화면 이동은 연결하지 않았습니다.",
    ),
  );
  const numbers = Object.entries(definition.tokens.number ?? {}).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  );
  if (numbers.length) {
    sections.push(heading("foundation-number-title", "속성에 연결하는 숫자"));
    const numberRows = numbers.map(([name, value]) => [
      `number.${name}`,
      String(value),
      usage(`number.${name}`),
    ]);
    for (let index = 0; index < numberRows.length; index += 100) {
      const table = node(`foundation-numbers-${index / 100}`, "Table", {
        columns: ["토큰", "값", "사용처"],
        rows: numberRows.slice(index, index + 100),
      });
      fixed.set(table, { style: { ...neutral } });
      sections.push(table);
    }
  }
  sections.push(
    label(
      "foundation-footer",
      "규칙 원문 확인 → 기준표에서 비교 → 변경 내용을 검토한 뒤 목업에 적용. 기준표 선택이나 원문 편집만으로 기존 목업을 바꾸지 않습니다. 항목이 많으면 기준표 안에서 스크롤해 확인하세요.",
    ),
  );
  const height = Math.min(
    4096,
    Math.max(1600, Math.ceil((rows + 760 + numbers.length * 36) / 8) * 8),
  );
  const root = stack("foundation-root", sections, {
    ...neutral,
    backgroundColor: "#ffffff",
    gap: 20,
    padding: 24,
    height: height - 48,
    overflow: "auto",
  });
  const base: UiScreen = {
    format: "workanything.progressive-ui.v1",
    screenId: id,
    catalog: { id: "wa.shadcn.mockup", version: "1.1.0" },
    theme: "light",
    viewport: { width: 960, height },
    ui: { root, elements },
    interactions: {},
  };
  const screen = planDesignFoundationApplication(base, checked, {
    sourceId: source.id,
    role: "board",
    replaceOverrides: true,
  }).screen;
  for (const [key, value] of fixed) {
    screen.ui.elements[key].props.style = { ...value.style };
    Object.assign(screen.ui.elements[key].props, value.props);
  }
  for (const [key, style] of overrides)
    screen.ui.elements[key].props.style = {
      ...(screen.ui.elements[key].props.style as UiStyle | undefined),
      ...style,
    };
  for (const key of surfaces)
    screen.ui.elements[key].props.style = {
      gap: 16,
      padding: 16,
      backgroundColor: screen.design?.colors?.background ?? "#ffffff",
      color: screen.design?.colors?.foreground ?? "#202631",
      fontFamily: screen.design?.fontFamily ?? "sans",
      fontSize: screen.design?.fontSize ?? 14,
      lineHeight: screen.design?.lineHeight ?? 1.6,
    };
  (screen.ui.elements[root].props.style as UiStyle).height =
    height - 2 * (screen.design?.padding ?? 24);
  const gridProps = screen.ui.elements[responsiveGrid].props;
  const columns = Number(
    (gridProps.style as UiStyle | undefined)?.columns ?? gridProps.columns,
  );
  gridProps.responsive = { xs: { columns: 1 }, md: { columns } };
  const errors = validateScreen(screen);
  if (errors.length)
    throw Error(
      `기준표를 만들 수 없습니다. 원문은 보존했습니다: ${errors.join("\n")}`,
    );
  const title = `${source.title || definition.name} · 디자인 기준표`;
  const seed = existing ?? {
    ...createUiScreen(id),
    title,
    x: source.x + source.width + 64,
    y: source.y,
    width: 960,
    height,
    z: source.z + 1,
  };
  return {
    ...seed,
    data: {
      ...seed.data,
      ...screenData(screen),
      designFoundation: {
        format: DESIGN_FOUNDATION_FORMAT,
        role: "board",
        sourceId: source.id,
        sourceHash: checked.hash,
        applied: {},
        renderHash: uiGenerationScreenHash(screen),
      },
      designContext: {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: {
          [source.id]: {
            sourceRevision: null,
            sha256: checked.hash,
            text: source.text,
          },
        },
      },
    },
  };
}
