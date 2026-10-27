import type { CanvasObject } from "./document";
import {
  DESIGN_FOUNDATION_TEMPLATE,
  type DesignFoundationDefinition,
} from "./designFoundation";

export const isDesignSource = (object: Pick<CanvasObject, "kind">) =>
  object.kind === "markdown" || object.kind === "design-system";

export function createDesignSystem(): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind: "design-system",
    title: "디자인 시스템",
    x: 80,
    y: 80,
    width: 920,
    height: 640,
    z: 1,
    color: "#ffffff",
    text: DESIGN_FOUNDATION_TEMPLATE,
    data: {},
    contentVersion: 1,
  };
}

export function designTokenValue(
  definition: DesignFoundationDefinition,
  ref: string | undefined,
): string | number | undefined {
  if (!ref) return undefined;
  const [group, name] = ref.split(".");
  return (definition.tokens as Record<string, Record<string, string | number>>)[
    group
  ]?.[name];
}

export const designFontCss: Record<string, string> = {
  sans: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans KR", sans-serif',
  serif: 'Georgia, "Noto Serif KR", serif',
  mono: "ui-monospace, SFMono-Regular, monospace",
};
export const designShadowCss: Record<string, string> = {
  none: "none",
  sm: "0 3px 12px #0000000d",
  md: "0 8px 24px #00000014",
};
