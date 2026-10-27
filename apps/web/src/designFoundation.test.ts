import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { stringify } from "yaml";
import { createUiScreen, readScreen } from "./progressiveUi";
import {
  DESIGN_FOUNDATION_TEMPLATE,
  DesignFoundationError,
  parseDesignFoundation,
  updateDesignToken,
  updateDesignMode,
  exportDesignFoundationTailwind,
  planDesignFoundationApplication,
  type DesignFoundationDefinition,
} from "./designFoundation";

const document = (definition: DesignFoundationDefinition) =>
  "---\n" + stringify(definition) + "---\n\n# Foundation\n";
const definition = () =>
  parseDesignFoundation(DESIGN_FOUNDATION_TEMPLATE).definition;
const screen = () => readScreen(createUiScreen("mockup"))!;
const errorCode = (source: string) => {
  try {
    parseDesignFoundation(source);
    return "accepted";
  } catch (error) {
    expect(error).toBeInstanceOf(DesignFoundationError);
    return (error as DesignFoundationError).code;
  }
};

describe("explicit DESIGN.md foundations", () => {
  it("keeps BOM, CRLF, comments, surrounding YAML and prose while editing one scalar", () => {
    const source =
      "\ufeff" +
      DESIGN_FOUNDATION_TEMPLATE.replace(
        'primary: "#236346"',
        "primary: '#236346' # keep this comment",
      ).replaceAll("\n", "\r\n") +
      "\r\n끝의 설명과 공백  \r\n";
    const parsed = parseDesignFoundation(source);
    expect(parsed.hash).toBe(
      createHash("sha256").update(source, "utf8").digest("hex"),
    );
    const updated = updateDesignToken(source, "color.primary", "#164b36"),
      next = parseDesignFoundation(updated);
    expect(updated.slice(0, next.range.contentFrom)).toBe(
      source.slice(0, parsed.range.contentFrom),
    );
    expect(updated.slice(next.range.contentTo)).toBe(
      source.slice(parsed.range.contentTo),
    );
    expect(updated.replaceAll("\r\n", "")).not.toContain("\n");
    expect(next.definition.tokens.color.primary).toBe("#164b36");
    expect(updated).toContain("# keep this comment");
    expect(updated.replace(/'#164b36'|\"#164b36\"/, "'#236346'")).toBe(source);
    expect(
      parseDesignFoundation(updateDesignMode(source, "dark")).definition.mode,
    ).toBe("dark");
    expect(next.hash).not.toBe(parsed.hash);
    expect(() => updateDesignToken(source, "color.missing", "#123456")).toThrow(
      "원문에 있는 토큰",
    );
    expect(() => updateDesignToken(source, "fontSize.body", 96)).toThrow(
      "화면 디자인 범위",
    );
  });
  it("requires frontmatter, rejects legacy JSON blocks, invalid YAML, duplicate keys, tags and aliases", () => {
    expect(errorCode("# Only prose\nNo inferred colors #ffffff")).toBe(
      "missing-block",
    );
    expect(
      errorCode(
        DESIGN_FOUNDATION_TEMPLATE.replace("name:", "name: first\nname:"),
      ),
    ).toBe("invalid-block");
    expect(errorCode("---\nname: [broken\n---\n")).toBe("invalid-block");
    expect(errorCode("```workanything-design extra\n{}\n```\n")).toBe(
      "missing-block",
    );
    expect(errorCode("```workanything-design\n{}\n```\n")).toBe(
      "missing-block",
    );
    expect(
      errorCode("---\nname: &title design\nreference: *title\n---\n"),
    ).toBe("invalid-block");
    expect(
      errorCode(DESIGN_FOUNDATION_TEMPLATE.replace("name:", "name: !custom")),
    ).toBe("invalid-block");
    const future = { ...definition(), format: "workanything.design-tokens.v2" };
    expect(errorCode(document(future as DesignFoundationDefinition))).toBe(
      "unsupported-format",
    );
    const injection = definition();
    injection.tokens.color.primary = "red;position:fixed";
    expect(errorCode(document(injection))).toBe("invalid-definition");
    const unknown = definition() as DesignFoundationDefinition & {
      css: string;
    };
    unknown.css = "body{display:none}";
    expect(errorCode(document(unknown))).toBe("invalid-definition");
    const tooMany = definition();
    tooMany.tokens.number = Object.fromEntries(
      Array.from({ length: 129 }, (_, i) => [`n-${i}`, i]),
    );
    expect(errorCode(document(tooMany))).toBe("invalid-definition");
    expect(errorCode("한".repeat(22_000) + DESIGN_FOUNDATION_TEMPLATE)).toBe(
      "invalid-block",
    );
    const wrong = definition();
    wrong.components.Button!.style.backgroundColor = "space.compact";
    expect(errorCode(document(wrong))).toBe("invalid-definition");
  });
  it("exports known Tailwind v4 namespaces and puts non-utility variables under :root", () => {
    const css = exportDesignFoundationTailwind(definition());
    for (const expected of [
      "--color-primary: #236346",
      "--font-body: Inter",
      "--text-body: 16px",
      "--font-weight-strong: 700",
      "--leading-body: 1.5",
      "--spacing-compact: 8px",
      "--radius-card: 12px",
      "--shadow-card: 0 3px 12px",
    ])
      expect(css).toContain(expected);
    const theme = css.match(/@theme\s*\{([\s\S]*?)\}/)![1],
      custom = css.split(":root {")[1];
    expect(theme).not.toContain("--wa-");
    expect(custom).toContain("--wa-border-width-thin: 1px");
    expect(custom).toContain("--wa-number-columns: 2");
    expect(css).toContain("do not generate Tailwind utilities");
  });
  it("preserves explicit normal props, follows unchanged bindings, keeps manual overrides and detaches removed bindings", () => {
    const original = screen();
    original.ui.elements.button.props.style = { backgroundColor: "#123456" };
    original.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    const configured = definition();
    configured.components.Button!.style.backgroundColor = "color.primary";
    const parsed = parseDesignFoundation(document(configured)),
      preserved = planDesignFoundationApplication(original, parsed, {
        sourceId: "design-source",
      });
    expect(preserved.screen.ui.elements.layout.props.gap).toBe(16);
    expect(preserved.screen.ui.elements.button.props.style).toEqual({
      backgroundColor: "#123456",
      fontWeight: 700,
      borderRadius: 12,
    });
    expect(preserved.metadata.applied).not.toHaveProperty(
      "/ui/elements/layout/props/gap",
    );
    expect(preserved.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/ui/elements/layout/props/gap",
          reason: "explicit-value",
        }),
      ]),
    );
    const adopted = planDesignFoundationApplication(original, parsed, {
      sourceId: "design-source",
      replaceOverrides: true,
    });
    expect(adopted.screen.ui.elements.layout.props.gap).toBe(8);
    expect(
      adopted.metadata.applied[
        "/ui/elements/button/props/style/backgroundColor"
      ].value,
    ).toBe("#236346");
    const manual = structuredClone(adopted.screen);
    (
      manual.ui.elements.button.props.style as Record<string, unknown>
    ).backgroundColor = "#aa2233";
    const changed = definition();
    delete (manual.ui.elements.title.props.style as Record<string, unknown>)
      .fontSize;
    changed.tokens.color.primary = "#164b36";
    changed.tokens.fontSize.title = 30;
    changed.components.Button!.style.backgroundColor = "color.primary";
    delete changed.components.Heading!.style.fontWeight;
    delete changed.components.Button!.style.fontWeight;
    delete changed.tokens.fontWeight.strong;
    const next = planDesignFoundationApplication(
      manual,
      parseDesignFoundation(document(changed)),
      { sourceId: "design-source", previous: adopted.metadata },
    );
    expect(next.screen.design!.colors!.primary).toBe("#164b36");
    expect(
      (next.screen.ui.elements.button.props.style as Record<string, unknown>)
        .backgroundColor,
    ).toBe("#aa2233");
    expect(next.metadata.applied).not.toHaveProperty(
      "/ui/elements/button/props/style/backgroundColor",
    );
    expect(
      (next.screen.ui.elements.title.props.style as Record<string, unknown>)
        .fontSize,
    ).toBeUndefined();
    expect(next.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/ui/elements/title/props/style/fontSize",
          reason: "manual-override",
          currentPresent: false,
        }),
      ]),
    );
    expect(next.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: "manual-override" }),
        expect.objectContaining({
          path: "/ui/elements/title/props/style/fontWeight",
          reason: "binding-removed",
        }),
      ]),
    );
    expect(
      (next.screen.ui.elements.title.props.style as Record<string, unknown>)
        .fontWeight,
    ).toBe(700);
    expect(next.metadata.applied).not.toHaveProperty(
      "/ui/elements/title/props/style/fontWeight",
    );
    expect(next.screen.interactions).toEqual(original.interactions);
    expect(Object.keys(next.screen.ui.elements)).toEqual(
      Object.keys(original.ui.elements),
    );
    expect(original.design).toBeUndefined();
    const legacy = screen();
    legacy.catalog.version = "1.0.0";
    expect(() =>
      planDesignFoundationApplication(legacy, parsed, {
        sourceId: "design-source",
      }),
    ).toThrow("명시적으로 이전");
    expect(() =>
      planDesignFoundationApplication(original, parsed, {
        sourceId: "design-source",
        previous: {
          format: "workanything.design-foundation.v2",
          opaque: "preserve",
        },
      }),
    ).toThrow("지원하지 않는");
  });
});
