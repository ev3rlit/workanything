import { describe, expect, it } from "vitest";
import { readUiGenerationMarkdown } from "./UiGenerationComposer";
import { UI_DESIGN_RULE_LIMITS } from "./uiGenerationContext";

describe("generation document input preserves local UTF-8 source", () => {
  it("preserves Korean, BOM, CRLF and trailing whitespace without rewriting", async () => {
    const text =
      "\uFEFF# 문화센터 디자인\r\n\r\n본문 #202631 · 주요색 #236346  \r\n";
    const bytes = new TextEncoder().encode(text);
    const file = new File([bytes], "DESIGN.MD", { type: "text/markdown" });
    await expect(readUiGenerationMarkdown(file)).resolves.toEqual({
      name: "DESIGN.MD",
      text,
      bytes: bytes.length,
    });
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  });

  it("uses UTF-8 byte limits, including a Korean document exactly at the limit", async () => {
    const text = "한".repeat(21_845) + "a";
    expect(new TextEncoder().encode(text).length).toBe(
      UI_DESIGN_RULE_LIMITS.bytes,
    );
    await expect(
      readUiGenerationMarkdown(new File([text], "규칙.txt")),
    ).resolves.toMatchObject({ text, bytes: UI_DESIGN_RULE_LIMITS.bytes });
    await expect(
      readUiGenerationMarkdown(new File([text + "b"], "큰 규칙.md")),
    ).rejects.toThrow("UTF-8 바이트 이내");
  });

  it("rejects invalid UTF-8 instead of inserting replacement characters", async () => {
    const bytes = new Uint8Array([0x23, 0x20, 0xc3, 0x28]);
    const file = new File([bytes], "손상된 원문.md");
    await expect(readUiGenerationMarkdown(file)).rejects.toThrow(
      "UTF-8로 읽을 수 없는 파일",
    );
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  });

  it("accepts only explicit local Markdown or text files", async () => {
    await expect(
      readUiGenerationMarkdown(new File(["<html>원문</html>"], "website.html")),
    ).rejects.toThrow(".md 또는 .txt");
    await expect(
      readUiGenerationMarkdown(new File([""], "empty.txt")),
    ).resolves.toEqual({ name: "empty.txt", text: "", bytes: 0 });
  });
});
