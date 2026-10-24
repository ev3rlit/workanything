import { describe, expect, it } from "vitest";
import {
  Compartment,
  EditorSelection,
  EditorState,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  applyMarkdownAction,
  markdownFormattingKeymap,
  type MarkdownAction,
} from "../src/markdownCommands";

// Real CM state/transactions, with no DOM or independent editor history.
function editor(doc: string, anchor = 0, head = anchor) {
  const permission = new Compartment();
  let state = EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [
      permission.of([]),
      EditorState.allowMultipleSelections.of(true),
    ],
  });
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
  return {
    view,
    transactions,
    text: () => state.doc.toString(),
    selected: () =>
      state.sliceDoc(state.selection.main.from, state.selection.main.to),
    apply: (action: MarkdownAction) => applyMarkdownAction(view, action),
    compose: (active: boolean) =>
      Object.defineProperty(view, "composing", {
        value: active,
        configurable: true,
      }),
    select: (from: number, to = from) =>
      view.dispatch({ selection: { anchor: from, head: to } }),
    permission: (readOnly: boolean, editable = true) =>
      view.dispatch({
        effects: permission.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(editable),
        ]),
      }),
  };
}

describe("Markdown formatting transactions", () => {
  it("wraps only selection boundaries and toggles the existing strong syntax", () => {
    const e = editor("before selected after", 7, 15);
    expect(e.apply("bold")).toBe(true);
    expect(e.text()).toBe("before **selected** after");
    expect(e.selected()).toBe("selected");
    const changes: number[][] = [];
    e.transactions[0].changes.iterChanges((from, to) =>
      changes.push([from, to]),
    );
    expect(changes).toEqual([
      [7, 7],
      [15, 15],
    ]);
    expect(e.transactions[0].isUserEvent("input.markdown")).toBe(true);
    e.apply("bold");
    expect(e.text()).toBe("before selected after");
    expect(e.selected()).toBe("selected");
  });

  it("removes selected delimiters, supports underscores and combines italic with strong", () => {
    for (const [source, action, expected] of [
      ["**한글**", "bold", "한글"],
      ["__한글__", "bold", "한글"],
      ["_한글_", "italic", "한글"],
      ["***한글***", "italic", "**한글**"],
    ] as const) {
      const e = editor(source, 0, source.length);
      e.apply(action);
      expect(e.text()).toBe(expected);
    }
    const e = editor("**한글**", 2, 4);
    e.apply("italic");
    expect(e.text()).toBe("***한글***");
    e.apply("italic");
    expect(e.text()).toBe("**한글**");
  });

  it("selects a placeholder on empty inline formatting and keeps UTF-16 emoji selections", () => {
    for (const action of ["bold", "italic", "code", "link"] as const) {
      const e = editor("앞뒤", 1);
      e.apply(action);
      expect(e.selected().length).toBeGreaterThan(0);
      expect(e.text().startsWith("앞")).toBe(true);
      expect(e.text().endsWith("뒤")).toBe(true);
    }
    const e = editor("앞😀뒤", 3, 1);
    e.apply("bold");
    expect(e.text()).toBe("앞**😀**뒤");
    expect(e.selected()).toBe("😀");
    expect(e.view.state.selection.main.anchor).toBeGreaterThan(
      e.view.state.selection.main.head,
    );
    e.apply("bold");
    expect(e.text()).toBe("앞😀뒤");
    const invalid = editor("앞😀뒤", 2, 3);
    expect(invalid.apply("italic")).toBe(false);
    expect(invalid.transactions).toHaveLength(0);
  });

  it("formats multiple selections in one transaction", () => {
    const e = editor("one 😀 two");
    e.view.dispatch({
      selection: EditorSelection.create(
        [EditorSelection.range(0, 3), EditorSelection.range(7, 10)],
        1,
      ),
    });
    e.apply("bold");
    expect(e.text()).toBe("**one** 😀 **two**");
    expect(
      e.view.state.selection.ranges.map((range) =>
        e.view.state.sliceDoc(range.from, range.to),
      ),
    ).toEqual(["one", "two"]);
    expect(e.view.state.selection.mainIndex).toBe(1);
  });

  it("normalizes headings to H2, toggles H2 off and preserves a cursor in content", () => {
    const e = editor("# first\n### second\nuntouched", 2, 18);
    e.apply("heading");
    expect(e.text()).toBe("## first\n## second\nuntouched");
    e.apply("heading");
    expect(e.text()).toBe("first\nsecond\nuntouched");
    const cursor = editor("hello", 3);
    cursor.apply("heading");
    expect(cursor.text()).toBe("## hello");
    expect(cursor.view.state.selection.main.head).toBe(6);
    cursor.apply("heading");
    expect(cursor.view.state.selection.main.head).toBe(3);
  });

  it("converts list types on multiple lines, keeps indentation and blank separators", () => {
    const e = editor("  - [x] first\n\n  4. second", 0, 26);
    e.apply("ordered");
    expect(e.text()).toBe("  1. first\n\n  2. second");
    e.apply("task");
    expect(e.text()).toBe("  - [ ] first\n\n  - [ ] second");
    e.apply("task");
    expect(e.text()).toBe("  first\n\n  second");
    e.apply("bullet");
    expect(e.text()).toBe("  - first\n\n  - second");
    e.apply("bullet");
    expect(e.text()).toBe("  first\n\n  second");
  });

  it("excludes a next line when selection ends at its start and handles empty block cursors", () => {
    const e = editor("first\nsecond\nthird", 0, 13);
    e.apply("quote");
    expect(e.text()).toBe("> first\n> second\nthird");
    e.apply("quote");
    expect(e.text()).toBe("first\nsecond\nthird");
    for (const [action, expected] of [
      ["heading", "## "],
      ["bullet", "- "],
      ["ordered", "1. "],
      ["task", "- [ ] "],
      ["quote", "> "],
    ] as const) {
      const empty = editor("");
      empty.apply(action);
      expect(empty.text()).toBe(expected);
      expect(empty.view.state.selection.main.head).toBe(expected.length);
    }
  });

  it("uses collision-free inline code delimiters and toggles padded code without losing spaces", () => {
    for (const source of ["hello", "hi `x`", "`edge", " spaced ", "😀"]) {
      const e = editor(source, 0, source.length);
      e.apply("code");
      expect(e.selected()).toBe(source);
      e.apply("code");
      expect(e.text()).toBe(source);
    }
    const e = editor("`code`", 0, 6);
    e.apply("code");
    expect(e.text()).toBe("code");
  });

  it("fences complete selected lines, chooses a safe fence and toggles existing language fences", () => {
    const e = editor("before\none\n``` literal\ntwo\nafter", 7, 25);
    e.apply("code");
    expect(e.text()).toBe("before\n````\none\n``` literal\ntwo\n````\nafter");
    e.apply("code");
    expect(e.text()).toBe("before\none\n``` literal\ntwo\nafter");
    for (const source of ["```js\nconst 한글 = '😀';\n```", "~~~\na\nb\n~~~"]) {
      const body = source.split("\n").slice(1, -1).join("\n");
      const inside = editor(source, source.indexOf("\n") + 2);
      inside.apply("code");
      expect(inside.text()).toBe(body);
    }
    const empty = editor("```\n```", 0, 7);
    expect(() => empty.apply("code")).not.toThrow();
    expect(empty.text()).toBe("");
    const newline = editor("a\nb\nnext", 0, 4);
    newline.apply("code");
    expect(newline.text()).toBe("```\na\nb\n```\nnext");
    expect(newline.selected()).toBe("a\nb");
    const blank = editor("\nnext", 0, 1);
    blank.apply("code");
    expect(blank.text()).toBe("```\n코드\n```\nnext");
    expect(blank.selected()).toBe("코드");
  });

  it("wraps links and selects the URL, then removes full or surrounding existing link syntax", () => {
    const e = editor("앞 WorkAnything 뒤", 2, 14);
    e.apply("link");
    expect(e.text()).toBe("앞 [WorkAnything](https://example.com) 뒤");
    expect(e.selected()).toBe("https://example.com");
    for (const source of [
      "[한글](https://example.com)",
      "[한글](https://example.com/a_(b))",
    ]) {
      const full = editor(source, 0, source.length);
      full.apply("link");
      expect(full.text()).toBe("한글");
      const label = editor(source, 1, 3);
      label.apply("link");
      expect(label.text()).toBe("한글");
    }
  });

  it("checks current permission facets on every command including keyboard bindings", () => {
    const e = editor("content", 0, 7);
    const actions: MarkdownAction[] = [
      "heading",
      "bold",
      "italic",
      "bullet",
      "ordered",
      "task",
      "quote",
      "code",
      "link",
    ];
    e.compose(true);
    for (const action of actions) expect(e.apply(action)).toBe(false);
    expect(e.transactions).toHaveLength(0);
    e.compose(false);
    for (const [readOnly, editable] of [
      [true, true],
      [false, false],
    ]) {
      e.permission(readOnly, editable);
      const before = e.transactions.length;
      for (const action of actions) expect(e.apply(action)).toBe(false);
      expect(markdownFormattingKeymap[0].run!(e.view)).toBe(false);
      expect(e.text()).toBe("content");
      expect(e.transactions).toHaveLength(before);
    }
    e.permission(false);
    expect(
      markdownFormattingKeymap.find((item) => item.key === "Mod-b")!.run!(
        e.view,
      ),
    ).toBe(true);
    expect(e.text()).toBe("**content**");
  });
});
