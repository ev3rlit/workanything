import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { defaultHighlightStyle, syntaxTree } from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { markdown } from "@codemirror/lang-markdown";
import { codeLanguage, fencedCodeLanguages } from "./codeHighlight";
import { markdownLive } from "./markdownLive";

test.each([
  ["sample.ts", "TypeScript"],
  ["sample.tsx", "TSX"],
  ["app.jsx", "JSX"],
  ["py", "Python"],
  ["read.py", "Python"],
  ["main.rs", "Rust"],
  ["main.cs", "C#"],
  ["csharp", "C#"],
  ["query.sql", "SQL"],
  ["index.php", "PHP"],
  ["page.html", "HTML"],
  ["style.css", "CSS"],
  ["config.yaml", "YAML"],
  ["data.json", "JSON"],
  ["bash", "Shell"],
  ["src/main.cpp", "C++"],
  ["Program.java", "Java"],
])("%s selects %s", (input, name) =>
  expect(codeLanguage(input)?.name).toBe(name),
);
test("unknown language and explicit plain text stay unparsed", () => {
  for (const input of [
    "",
    "plain",
    "text",
    "plaintext",
    "file.unknown",
    "not-a-language",
  ])
    expect(codeLanguage(input)).toBeNull();
});
test.each([
  ["python", "def greet():\n    return 'hello'", "def"],
  ["rust", "fn main() { let value = 2; }", "fn"],
  ["csharp", "public class Hello {}", "public"],
  ["php", "<?php function greet() { return 'hi'; }", "function"],
  ["sql", "SELECT id FROM users", "SELECT"],
  ["json", '{"count": 42}', "42"],
])(
  "%s emits syntax colors without changing source",
  async (name, doc, keyword) => {
    const support = await codeLanguage(name)!.load();
    const state = EditorState.create({ doc, extensions: [support] });
    const tokens: string[] = [];
    highlightTree(syntaxTree(state), defaultHighlightStyle, (from, to) =>
      tokens.push(doc.slice(from, to)),
    );
    expect(tokens).toContain(keyword);
    expect(state.doc.toString()).toBe(doc);
  },
);
test.each(["\n", "\r\n"])(
  "Python fences highlight in raw and live Markdown with %j offsets",
  async (eol) => {
    await codeLanguage("python")!.load();
    const doc = [
      "# 한글🧪",
      "",
      "```python",
      "def greet():",
      "    return '안녕'",
      "```",
    ].join(eol);
    for (const extension of [
      markdown({ codeLanguages: fencedCodeLanguages }),
      markdownLive(),
    ]) {
      const state = EditorState.create({
        doc,
        extensions: [EditorState.lineSeparator.of("\n"), extension],
      });
      const tokens: string[] = [];
      highlightTree(syntaxTree(state), defaultHighlightStyle, (from, to) =>
        tokens.push(doc.slice(from, to)),
      );
      expect(tokens).toContain("def");
      expect(tokens).toContain("return");
      expect(state.doc.toString()).toBe(doc);
    }
  },
);
