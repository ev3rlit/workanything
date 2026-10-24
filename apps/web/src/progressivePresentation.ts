import rules from "../../../crates/wa-core/src/ui-presentation-rules.json" with { type: "json" };
import type { UiScreen } from "./progressiveUi";

export type UiStyle = Record<string, string | number>;
export type UiDesign = {
  colors?: Partial<
    Record<
      | "background"
      | "foreground"
      | "card"
      | "primary"
      | "primaryForeground"
      | "secondary"
      | "muted"
      | "border",
      string
    >
  >;
  fontFamily?: "sans" | "serif" | "mono";
  fontSize?: number;
  lineHeight?: number;
  radius?: number;
  padding?: number;
};
export type UiImage = { src: string; alt: string };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const range = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const color = (v: unknown) =>
  typeof v === "string" &&
  (v === "transparent" ||
    /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(v));
type Rule = {
  kind?: string;
  enum?: readonly unknown[];
  min?: number;
  max?: number;
};
export function validStyle(value: unknown): value is UiStyle {
  return (
    record(value) &&
    Object.entries(value).every(([key, v]) => {
      if (!Object.hasOwn(rules, key)) return false;
      const rule = (rules as Record<string, Rule>)[key];
      if (rule.enum) return rule.enum.includes(v);
      if (rule.kind === "color") return color(v);
      if (rule.kind === "size" && typeof v === "string")
        return (
          ["auto", "fit-content"].includes(v) ||
          (/^(?:100|\d{1,2})(?:\.\d{1,2})?%$/.test(v) && parseFloat(v) <= 100)
        );
      return (
        range(v, rule.min ?? 0, rule.max ?? 0) &&
        (rule.kind !== "integer" || Number.isInteger(v))
      );
    })
  );
}
export function validResponsive(value: unknown): boolean {
  return (
    record(value) &&
    Object.entries(value).every(
      ([key, v]) => ["xs", "sm", "md", "lg"].includes(key) && validStyle(v),
    )
  );
}
export function validDesign(value: unknown): value is UiDesign {
  return (
    record(value) &&
    Object.entries(value).every(([key, v]) => {
      if (key === "colors")
        return (
          record(v) &&
          Object.entries(v).every(
            ([name, c]) =>
              [
                "background",
                "foreground",
                "card",
                "primary",
                "primaryForeground",
                "secondary",
                "muted",
                "border",
              ].includes(name) && color(c),
          )
        );
      if (key === "fontFamily")
        return typeof v === "string" && ["sans", "serif", "mono"].includes(v);
      return key === "fontSize"
        ? range(v, 10, 32)
        : key === "lineHeight"
          ? range(v, 1, 2.5)
          : ["radius", "padding"].includes(key) && range(v, 0, 96);
    })
  );
}
export function validImage(value: unknown): value is UiImage {
  return (
    record(value) &&
    Object.keys(value).every((k) => ["src", "alt"].includes(k)) &&
    typeof value.alt === "string" &&
    value.alt.length <= 500 &&
    typeof value.src === "string" &&
    value.src.length <= 240_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
      value.src,
    ) &&
    /;base64,(?:iVBORw0KGgo|\/9j\/|UklGR)/.test(value.src)
  );
}
const fonts = {
  sans: 'Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans KR",sans-serif',
  serif: 'Georgia,"Noto Serif KR",serif',
  mono: "ui-monospace,SFMono-Regular,monospace",
};
const cssName = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const unitless = new Set([
  "flexGrow",
  "flexShrink",
  "fontWeight",
  "lineHeight",
  "aspectRatio",
  "zIndex",
]);
const outer = new Set([
  "width",
  "height",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "flexBasis",
  "flexGrow",
  "flexShrink",
  "alignSelf",
  "columnSpan",
  "marginTop",
  "marginBottom",
  "position",
  "top",
  "bottom",
  "zIndex",
  "display",
]);
function declarations(style: UiStyle, wrapper: boolean) {
  return Object.entries(style)
    .filter(
      ([key]) =>
        outer.has(key) === wrapper ||
        key === "display" ||
        (!wrapper &&
          ["width", "height", "minHeight", "maxHeight"].includes(key)),
    )
    .map(([key, v]) => {
      if (key === "columns")
        return `grid-template-columns:repeat(${v},minmax(0,1fr))!important`;
      if (key === "columnSpan") return `grid-column:span ${v}`;
      if (key === "fontFamily")
        return `font-family:${fonts[v as keyof typeof fonts]}!important`;
      if (key === "shadow")
        return `box-shadow:${v === "sm" ? "0 3px 12px #0000000d" : v === "md" ? "0 8px 24px #00000014" : "none"}!important`;
      return `${cssName(key)}:${typeof v === "number" && !unitless.has(key) ? `${v}px` : v}!important${key === "borderWidth" ? ";border-style:solid" : ""}`;
    })
    .join(";");
}
/** Only validated values become CSS. Every selector stays inside this isolated screen. */
export function presentationCss(screen: UiScreen): string {
  const d = screen.design ?? {};
  const tokens = Object.entries(d.colors ?? {}).map(
    ([key, value]) => `--wa-${cssName(key)}:${value}`,
  );
  if (d.fontFamily) tokens.push(`font-family:${fonts[d.fontFamily]}`);
  if (d.fontSize) tokens.push(`font-size:${d.fontSize}px`);
  if (d.lineHeight) tokens.push(`--wa-line-height:${d.lineHeight}`);
  if (d.radius !== undefined)
    tokens.push(
      `--radius-lg:${d.radius}px;--radius-md:${Math.min(d.radius, 12)}px;--radius-sm:${Math.min(d.radius, 8)}px`,
    );
  if (d.padding !== undefined)
    tokens.push(`--wa-screen-padding:${d.padding}px`);
  const output = [`:root,:root.dark{${tokens.join(";")}}`];
  for (const [id, element] of Object.entries(screen.ui.elements)) {
    const selector = `.wa-screen [data-pui-element="${id}"]`;
    const compile = (style: UiStyle) =>
      `${selector}{${declarations(style, true)}}${selector}>fieldset>:first-child{${declarations(style, false)}}`;
    if (element.props?.style && validStyle(element.props.style))
      output.push(compile(element.props.style));
    const responsive = (element.props?.responsive ?? {}) as Record<
      string,
      UiStyle
    >;
    for (const [bp, width] of [
      ["xs", 360],
      ["sm", 480],
      ["md", 768],
      ["lg", 1024],
    ] as const) {
      const style = responsive[bp];
      if (style && validStyle(style))
        output.push(`@media(min-width:${width}px){${compile(style)}}`);
    }
  }
  return output.join("\n");
}
