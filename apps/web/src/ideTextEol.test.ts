import { describe, expect, it } from "vitest";
import { ideTextEol, ideTextEolLabel } from "./ideTextEol";

describe("read-only managed file EOL policy", () => {
  it.each([
    ["", "none"],
    ["\ufeff한글😀", "none"],
    ["한글😀\n끝\n", "lf"],
    ["\ufeff한글😀\r\n끝\r\n", "crlf"],
    ["한글😀\r끝\r", "cr"],
    ["한글😀\r\n끝\n", "mixed"],
    ["한글😀\r\n끝\r", "mixed"],
    ["한글😀\r끝\n", "mixed"],
  ] as const)("classifies without rewriting %j", (source, kind) => {
    const bytes = new TextEncoder().encode(source);
    expect(ideTextEol(source)).toBe(kind);
    expect(new TextEncoder().encode(source)).toEqual(bytes);
  });
  it("states the current new-line policy and warns about CRLF/mixed input", () => {
    expect(ideTextEolLabel("crlf")).toContain("새 줄 LF · 혼합 가능");
    expect(ideTextEolLabel("mixed")).toContain("현재 줄바꿈 혼합");
    expect(ideTextEolLabel("lf")).toBe("현재 LF · 새 줄 LF");
  });
});
