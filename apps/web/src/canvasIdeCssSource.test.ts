import { describe, it, expect } from "vitest";
import {
  ideCssDeclarationEdit,
  ideCssPickRules,
  ideCssSources,
} from "./canvasIdeCssSource";
import type { IdeSnapshot } from "./canvasIde";
function fixture(css: string) {
  return {
    id: "snapshot",
    projectId: "p",
    entryId: "main",
    entryPath: "index.html",
    profileId: "static",
    profileVersion: 1,
    createdAt: "2026-10-25T00:00:00Z",
    files: [
      {
        id: "css",
        path: "styles/사용자.css",
        mediaType: "text/css",
        encoding: "utf-8",
        text: css,
        digest: "source-sha",
      },
    ],
  } as IdeSnapshot;
}
describe("code CSS source declaration roundtrip", () => {
  it("preserves BOM, CRLF, comments, unrelated declarations and media source context", () => {
    const css =
      "\ufeff/* 내 스타일 */\r\n.card { color : red; padding: 12px; }\r\n@media (max-width: 500px) { .card { color: blue !important; } }\r\n";
    const sources = ideCssSources(fixture(css));
    expect(sources.rules).toHaveLength(2);
    expect(sources.rules[1].media).toEqual(["(max-width: 500px)"]);
    const next = ideCssDeclarationEdit(sources.rules[0], 0, "#66ddbb", css);
    expect(next).toBe(css.replace("color : red", "color : #66ddbb"));
    expect(
      ideCssDeclarationEdit(sources.rules[1], 0, "green !important", css),
    ).toBe(css.replace("blue !important", "green !important"));
    const payload = JSON.stringify(ideCssPickRules(sources));
    expect(payload).not.toContain("source-sha");
    expect(payload).not.toContain("내 스타일");
  });
  it("rejects stale bytes, rule injection and invalid source without changing the caller buffer", () => {
    const css = '.card{color:red;background-image:url("a;b.png")}';
    const rule = ideCssSources(fixture(css)).rules[0];
    expect(() => ideCssDeclarationEdit(rule, 0, "green", css + " ")).toThrow(
      "변경",
    );
    expect(() =>
      ideCssDeclarationEdit(rule, 0, "green; width:900px", css),
    ).toThrow("하나");
    expect(() =>
      ideCssDeclarationEdit(rule, 0, "green} body{color:black", css),
    ).toThrow();
    expect(ideCssDeclarationEdit(rule, 1, 'url("safe;a.png")', css)).toContain(
      'url("safe;a.png")',
    );
    expect(css).toContain("color:red");
    expect(ideCssSources(fixture('.card{color:"broken}')).rules).toEqual([]);
  });
  it("leaves unsupported nesting and dynamic rules as source-only warnings", () => {
    const sources = ideCssSources(
      fixture(
        "@supports(display:grid){.card{display:grid}} .a{color:red; .b{color:blue}}",
      ),
    );
    expect(sources.warnings.length).toBeGreaterThan(0);
    expect(sources.rules.some((rule) => rule.selector === ".b")).toBe(false);
  });
});
