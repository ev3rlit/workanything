import { describe, expect, it } from "vitest";
import {
  EditorState,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  applyMarkdownSlash,
  markdownSlashCommands,
  markdownSlashContext,
} from "../src/markdownSlash";

function editor(doc: string, readOnly = false, crlf = false) {
  let state = EditorState.create({
    doc,
    extensions: [
      markdown(),
      EditorState.readOnly.of(readOnly),
      ...(crlf ? [EditorState.lineSeparator.of("\r\n")] : []),
    ],
  });
  state = state.update({ selection: { anchor: state.doc.length } }).state;
  const transactions: Transaction[] = [];
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec) {
      const transaction = state.update(spec);
      transactions.push(transaction);
      state = transaction.state;
    },
  } as unknown as EditorView;
  return { view, transactions };
}

describe("Markdown slash commands", () => {
  it("recognizes an empty line trigger, with Korean and English search", () => {
    const { view } = editor("앞 문단\n\n  /체크");
    expect(markdownSlashContext(view.state)).toEqual({
      from: 8,
      to: 11,
      query: "체크",
    });
    expect(
      markdownSlashCommands("체크").map((command) => command.label),
    ).toEqual(["체크 목록"]);
    expect(
      markdownSlashCommands("HEADING").map((command) => command.label),
    ).toEqual(["제목 1", "제목 2", "제목 3"]);
    expect(markdownSlashContext(editor("/코드 블록").view.state)?.query).toBe(
      "코드 블록",
    );
  });

  it.each([
    "https://example.com/heading",
    "/Users/name",
    "일반 /heading",
    "\\/heading",
    "    /heading",
    "```js\n/heading",
    "~~~\n/heading",
    "`/heading",
    "<script>\n/heading",
  ])("keeps paths, prose and code literal: %s", (source) => {
    expect(markdownSlashContext(editor(source).view.state)).toBeNull();
  });

  it("does not replace a selection, trailing text, a read-only document or an IME composition", () => {
    const { view } = editor("/heading 뒤의 본문");
    view.dispatch({ selection: { anchor: 8 } });
    expect(markdownSlashContext(view.state)).toBeNull();
    view.dispatch({ selection: { anchor: 0, head: 8 } });
    expect(markdownSlashContext(view.state)).toBeNull();
    const command = markdownSlashCommands("code")[0];
    const locked = editor("/code", true);
    expect(applyMarkdownSlash(locked.view, command)).toBe(false);
    expect(locked.transactions).toHaveLength(0);
    const composing = editor("/code");
    Object.defineProperty(composing.view, "composing", { value: true });
    expect(applyMarkdownSlash(composing.view, command)).toBe(false);
    expect(composing.transactions).toHaveLength(0);
  });

  it("replaces only the trigger in one transaction and positions the code caret between fences", () => {
    const { view, transactions } = editor("앞 문단\n\n/code");
    expect(applyMarkdownSlash(view, markdownSlashCommands("code")[0])).toBe(
      true,
    );
    expect(view.state.sliceDoc()).toBe("앞 문단\n\n```\n\n```");
    expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe("");
    expect(transactions).toHaveLength(1);
    expect(transactions[0].isUserEvent("input.markdown.slash")).toBe(true);
    const ranges: number[][] = [];
    transactions[0].changes.iterChangedRanges((from, to) =>
      ranges.push([from, to]),
    );
    expect(ranges).toEqual([[6, 11]]);
  });

  it("preserves CRLF bytes and caret offsets in multi-line blocks", () => {
    const { view } = editor("한글\r\n\r\n/code", false, true);
    applyMarkdownSlash(view, markdownSlashCommands("code")[0]);
    expect(view.state.sliceDoc()).toBe("한글\r\n\r\n```\r\n\r\n```");
    expect(view.state.selection.main.head).toBe(8);
  });

  it.each(["image", "link"])(
    "selects the URL for immediate replacement: %s",
    (query) => {
      const { view } = editor(`/${query}`);
      applyMarkdownSlash(view, markdownSlashCommands(query)[0]);
      const { from, to } = view.state.selection.main;
      expect(view.state.sliceDoc(from, to)).toBe("https://");
    },
  );
});
