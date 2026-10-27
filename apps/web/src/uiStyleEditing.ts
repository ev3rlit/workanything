import rules from "../../../crates/wa-core/src/ui-presentation-rules.json" with { type: "json" };
import { UI_CATALOG, validateScreen, type UiScreen } from "./progressiveUi";
import { validStyle } from "./progressivePresentation";

export type UiBreakpoint = "base" | "xs" | "sm" | "md" | "lg";
export const UI_BREAKPOINTS = [
  ["base", 0],
  ["xs", 360],
  ["sm", 480],
  ["md", 768],
  ["lg", 1024],
] as const;
export type UiLeaf = { present: boolean; value?: unknown };
export type UiFieldDraft = {
  raw: string;
  basis: UiLeaf;
  dirty: boolean;
  error: string;
};
export type UiFieldDraftCache = Map<string, UiFieldDraft>;
/** Owned by one editor instance; switching a breakpoint must not discard input. */
export function preserveUiFieldDraft(
  cache: UiFieldDraftCache,
  key: string,
  draft: UiFieldDraft,
) {
  if (draft.dirty || draft.error) cache.set(key, structuredClone(draft));
  else cache.delete(key);
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const hasExtendedUiStyle = (screen: UiScreen) =>
  screen.catalog.id === UI_CATALOG.id &&
  screen.catalog.version === UI_CATALOG.version;

/** The native picker edits opaque RGB; the adjacent input retains alpha/transparent. */
export function nativeUiColor(raw: string) {
  const value = raw.trim();
  if (/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) return value.slice(0, 7);
  if (/^#[\da-f]{3,4}$/i.test(value))
    return `#${[...value.slice(1, 4)].map((part) => part + part).join("")}`;
  return "#000000";
}

export function uiLeaf(screen: UiScreen, path: readonly string[]): UiLeaf {
  let value: unknown = screen;
  for (const key of path) {
    if (!record(value) || !Object.hasOwn(value, key)) return { present: false };
    value = value[key];
  }
  return { present: true, value: structuredClone(value) };
}
export function sameUiLeaf(a: UiLeaf, b: UiLeaf) {
  return (
    a.present === b.present &&
    JSON.stringify(a.value) === JSON.stringify(b.value)
  );
}
export function uiStylePath(
  elementId: string,
  breakpoint: UiBreakpoint,
  field: string,
) {
  return breakpoint === "base"
    ? ["ui", "elements", elementId, "props", "style", field]
    : ["ui", "elements", elementId, "props", "responsive", breakpoint, field];
}

/** One field, checked against its editing baseline, merged into the latest screen. */
export function changeUiLeaf(
  screen: UiScreen,
  path: readonly string[],
  value: unknown,
  expected: UiLeaf,
  viewportFallback: { width: number; height: number } = {
    width: 420,
    height: 560,
  },
): UiScreen {
  if (
    path.some((key) => ["__proto__", "prototype", "constructor"].includes(key))
  )
    throw Error("지원하지 않는 속성입니다.");
  const design =
    path[0] === "design" &&
    ((path.length === 2 &&
      ["fontFamily", "fontSize", "lineHeight", "padding", "radius"].includes(
        path[1],
      )) ||
      (path.length === 3 &&
        path[1] === "colors" &&
        [
          "background",
          "foreground",
          "primary",
          "primaryForeground",
          "card",
          "secondary",
          "muted",
          "border",
        ].includes(path[2])));
  const viewport =
    path[0] === "viewport" &&
    path.length === 2 &&
    ["width", "height"].includes(path[1]);
  const element =
    path[0] === "ui" &&
    path[1] === "elements" &&
    path[3] === "props" &&
    !!screen.ui.elements[path[2]] &&
    path.length >= 5;
  if (!design && !viewport && !element)
    throw Error("편집할 속성을 찾지 못했습니다.");
  const extended =
    design ||
    viewport ||
    (element && ["style", "responsive"].includes(path[4]));
  if (extended && !hasExtendedUiStyle(screen))
    throw Error("시안 표현을 바꾸려면 1.1.0 카탈로그 전환을 먼저 검토하세요.");
  if (!sameUiLeaf(uiLeaf(screen, path), expected))
    throw Error(
      "입력 중 이 값이 변경되었습니다. 입력을 보존했습니다. 현재 값을 불러온 뒤 다시 편집하세요.",
    );
  const next = structuredClone(screen);
  if (viewport && !next.viewport) next.viewport = { ...viewportFallback };
  let target = next as unknown as Record<string, unknown>;
  const parents: [Record<string, unknown>, string][] = [];
  for (const key of path.slice(0, -1)) {
    parents.push([target, key]);
    if (!record(target[key])) target[key] = {};
    target = target[key] as Record<string, unknown>;
  }
  const key = path.at(-1)!;
  if (value === undefined) delete target[key];
  else target[key] = value;
  // Empty override containers mean inheritance. Keep required props and UI maps.
  for (const [parent, key] of parents.reverse()) {
    const child = parent[key];
    if (
      record(child) &&
      !Object.keys(child).length &&
      [
        "design",
        "colors",
        "style",
        "responsive",
        "xs",
        "sm",
        "md",
        "lg",
      ].includes(key)
    )
      delete parent[key];
  }
  const errors = validateScreen(next);
  if (errors.length) throw Error(errors.join("\n"));
  return next;
}

export function parseUiStyleValue(
  field: string,
  raw: string,
): string | number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const rule = (
    rules as Record<
      string,
      { kind?: string; enum?: (string | number)[]; min?: number; max?: number }
    >
  )[field];
  if (!rule) throw Error("지원하지 않는 스타일 속성입니다.");
  const numeric = rule.enum
    ? typeof rule.enum[0] === "number"
    : ["number", "integer"].includes(rule.kind ?? "") ||
      (rule.kind === "size" &&
        !["auto", "fit-content"].includes(text) &&
        !text.endsWith("%"));
  const value = numeric ? Number(text) : text;
  if (!validStyle({ [field]: value })) {
    const allowed = rule.enum
      ? rule.enum.join(", ")
      : rule.kind === "color"
        ? "#RGB·#RRGGBB·알파 포함 색상 또는 transparent"
        : rule.kind === "size"
          ? "0~4096px, 0~100%, auto, fit-content"
          : `${rule.min ?? 0}~${rule.max}${rule.kind === "integer" ? " 정수" : ""}`;
    throw Error(`허용 값: ${allowed}. 입력은 보존했습니다.`);
  }
  return value;
}

/** The selected min-width inherits all smaller overrides, in renderer order. */
export function inheritedUiStyle(
  screen: UiScreen,
  elementId: string,
  breakpoint: UiBreakpoint,
  field: string,
): { value?: unknown; source: string } {
  const element = screen.ui.elements[elementId];
  if (!element) return { source: "요소 없음" };
  const previous = UI_BREAKPOINTS.slice(
    0,
    UI_BREAKPOINTS.findIndex(([bp]) => bp === breakpoint),
  );
  for (const [bp, width] of [...previous].reverse()) {
    const value = uiLeaf(screen, uiStylePath(elementId, bp, field));
    if (value.present)
      return {
        value: value.value,
        source: bp === "base" ? "모든 폭" : `${width}px 이상 (${bp})`,
      };
  }
  if (breakpoint !== "base") {
    const value = uiLeaf(screen, uiStylePath(elementId, "base", field));
    if (value.present) return { value: value.value, source: "모든 폭" };
  }
  const layoutField = ["gap", "padding", "columns"].includes(field)
    ? field
    : "";
  if (layoutField && element.props[layoutField] !== undefined)
    return { value: element.props[layoutField], source: "요소 배치 속성" };
  if (field === "flexDirection" && element.props.direction)
    return {
      value: element.props.direction === "horizontal" ? "row" : "column",
      source: "요소 배치 속성",
    };
  if (field === "fontSize" && element.type === "Heading")
    return {
      value:
        element.props.level === 1 ? 28 : element.props.level === 3 ? 16 : 22,
      source: "제목 단계 기본값",
    };
  if (field === "lineHeight") {
    if (element.type === "Heading")
      return { value: 1.3, source: "제목 기본값" };
    if (element.type === "Button") return { value: 1.4, source: "버튼 기본값" };
    if (element.type === "Text")
      return {
        value: screen.design?.lineHeight ?? 1.6,
        source:
          screen.design?.lineHeight !== undefined
            ? "화면 본문 줄 높이"
            : "본문 기본값",
      };
    return { source: "구성요소 기본값" };
  }
  if (field === "fontSize")
    return { source: "구성요소 기본 크기 (화면 토큰과 별도)" };
  if (field === "fontFamily") {
    const value = screen.design?.fontFamily;
    if (value !== undefined) return { value, source: "화면 기본 스타일" };
  }
  if (field === "color" && ["Button", "Badge"].includes(element.type))
    return { source: "구성요소 강조 방식 기본값" };
  if (field === "color" && element.type === "Text" && element.props.muted)
    return screen.design?.colors?.muted
      ? { value: screen.design.colors.muted, source: "화면 보조 글자색" }
      : { source: "보조 본문 기본값" };
  if (field === "color" && screen.design?.colors?.foreground)
    return { value: screen.design.colors.foreground, source: "화면 글자색" };
  return { source: "구성요소 기본값" };
}
