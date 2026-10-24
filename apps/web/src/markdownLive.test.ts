import { describe, expect, test, vi } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, type Decoration } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { deleteCharBackward, deleteCharForward } from "@codemirror/commands";
import {
  markdownComposition,
  markdownFocus,
  markdownLinkUrl,
  markdownLive,
  toggleMarkdownTask,
  deleteMarkdownBoundary,
  splitMarkdownBoundary,
} from "./markdownLive";

function editor(doc: string, readOnly = false, anchor = doc.length) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [markdownLive(), EditorState.readOnly.of(readOnly)],
  });
}
function decorations(state: EditorState) {
  const values: { from: number; to: number; value: Decoration }[] = [];
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === "function")
      throw Error("Live layout must be a direct decoration set");
    set.between(0, state.doc.length, (from, to, value) => {
      values.push({ from, to, value });
    });
  }
  return values;
}
function kinds(state: EditorState, kind: string) {
  return decorations(state).filter(
    (item) => item.value.spec.markdownKind === kind,
  );
}
function hasClass(state: EditorState, name: string) {
  return decorations(state).some((item) =>
    String(item.value.spec.class).split(" ").includes(name),
  );
}

describe("source-preserving Markdown presentation", () => {
  test("edge deletion removes both inline delimiters in one edit without orphan syntax", () => {
    for (const [source, start, end, plain] of [
      ["**abc**", 2, 5, "abc"],
      ["*abc*", 1, 4, "abc"],
      ["~~한글~~", 2, 4, "한글"],
      ["`abc`", 1, 4, "abc"],
    ] as const) {
      for (const [position, direction] of [
        [start, "backward"],
        [end, "forward"],
      ] as const) {
        let state = editor(source, false, position);
        let count = 0;
        expect(
          deleteMarkdownBoundary(
            {
              get state() {
                return state;
              },
              dispatch(spec) {
                count++;
                state = state.update(spec).state;
              },
            },
            direction,
          ),
        ).toBe(true);
        expect(state.doc.toString()).toBe(plain);
        expect(count).toBe(1);
      }
    }
  });

  test("Enter at inline formatting edges preserves both delimiters on the same line", () => {
    for (const [source, start, end] of [
      ["**abc**", 2, 5],
      ["`abc`", 1, 4],
      ["***abc***", 3, 6],
    ] as const) {
      for (const position of [start, end]) {
        let state = editor(source, false, position);
        expect(
          splitMarkdownBoundary({
            get state() {
              return state;
            },
            dispatch(spec) {
              state = state.update(spec).state;
            },
          }),
        ).toBe(true);
        expect(state.doc.toString()).toBe(
          position === start ? "\n" + source : source + "\n",
        );
      }
    }
  });

  test("checkbox isolation surrounds only its valid source edit", () => {
    let state = editor("- [ ] 한글\n");
    const boundaries: string[] = [];
    const isolateEdit = () => boundaries.push(state.doc.toString());
    expect(
      toggleMarkdownTask(
        {
          get state() {
            return state;
          },
          dispatch(spec) {
            state = state.update(spec).state;
          },
        },
        2,
        { isolateEdit },
      ),
    ).toBe(true);
    expect(boundaries).toEqual(["- [ ] 한글\n", "- [x] 한글\n"]);
    expect(
      toggleMarkdownTask(
        { state: editor("- [ ] 한글", true), dispatch: vi.fn() },
        2,
        { isolateEdit },
      ),
    ).toBe(false);
    expect(boundaries).toHaveLength(2);
  });
  test("official GFM tree drives real formatting and hidden syntax without rewriting source", () => {
    const source = "# 제목\n\n**굵게** *기울임* ~~취소~~ `코드`\n\n> 인용\n\n";
    const state = editor(source);
    expect(syntaxTree(state).toString()).toContain("Strikethrough");
    for (const name of [
      "wa-md-h1",
      "wa-md-strong",
      "wa-md-em",
      "wa-md-strike",
      "wa-md-inline-code",
      "wa-md-quote",
    ])
      expect(hasClass(state, name), name).toBe(true);
    const hidden = decorations(state)
      .filter((item) => item.value.spec.markdownKind)
      .map((item) => source.slice(item.from, item.to));
    expect(hidden).toEqual(
      expect.arrayContaining(["# ", "**", "*", "~~", "`", "> "]),
    );
    const heading = decorations(state).find(
      (item) => item.value.spec.attributes?.role === "heading",
    );
    expect(heading?.value.spec.attributes["aria-level"]).toBe("1");
    expect(state.doc.toString()).toBe(source);
  });

  test("an empty heading is already a heading immediately after '# '", () => {
    const state = editor("# ");
    expect(hasClass(state, "wa-md-h1")).toBe(true);
    expect(
      kinds(state, "heading-marker").map((item) => [item.from, item.to]),
    ).toEqual([[0, 2]]);
    expect(state.doc.toString()).toBe("# ");
  });

  test("escaped punctuation and entities render their literal text without changing source or code", () => {
    const source =
      "\\*원문\\* &amp; &#x1F9EA; &#44032; &copy;\n\n`\\*원문\\* &amp;`\n\n";
    const state = editor(source, true);
    expect(
      kinds(state, "escape-marker").map(({ from, to }) =>
        source.slice(from, to),
      ),
    ).toEqual(["\\*", "\\*"]);
    expect(
      kinds(state, "escape-marker").map(({ value }) => value.spec.widget.value),
    ).toEqual(["*", "*"]);
    expect(
      kinds(state, "entity").map(({ value }) => value.spec.widget.value),
    ).toEqual(["&", "🧪", "가", "©"]);
    expect(hasClass(state, "wa-md-em")).toBe(false);
    expect(state.doc.toString()).toBe(source);
  });

  test("deleting a visible escaped character atomically removes the backslash too", () => {
    for (const [anchor, command] of [
      [5, deleteCharBackward],
      [3, deleteCharForward],
    ] as const) {
      let state = editor("pre\\*post", false, anchor);
      // CM's real deletion command consults the extension's atomic ranges;
      // this view shell needs no layout or browser DOM for that contract.
      const view = Object.create(EditorView.prototype) as EditorView;
      Object.defineProperty(view, "state", { get: () => state });
      view.dispatch = ((transaction: { state: EditorState }) => {
        state = transaction.state;
      }) as EditorView["dispatch"];
      expect(command(view)).toBe(true);
      expect(state.doc.toString()).toBe("prepost");
    }
  });

  test("horizontal rules render as separators and reveal exact syntax only for focused editing", () => {
    const source = "본문\n\n---\n\n끝\n";
    let state = editor(source, false, source.indexOf("---") + 1);
    expect(kinds(state, "horizontal-rule")).toHaveLength(1);
    state = state.update({ effects: markdownFocus.of(true) }).state;
    expect(kinds(state, "horizontal-rule")).toHaveLength(0);
    expect(
      kinds(editor(source, true, source.indexOf("---") + 1), "horizontal-rule"),
    ).toHaveLength(1);
    expect(state.doc.toString()).toBe(source);
  });

  test("reference links and images use official definition nodes including collapsed and shortcut labels", () => {
    const source =
      "[**링크**][ SOME\tID ] [이미지][] [바로] ![대체][picture] [미정][없음]\n\n[some id]: <https://example.test/a&amp;b>\n[some ID]: https://ignored.test\n[이미지]: https://example.test/collapsed\n[바로]: https://example.test/shortcut\n[picture]: personal-asset:12345678-1234-1234-1234-123456789abc\n";
    const state = editor(source, true, 0);
    expect(
      decorations(state)
        .filter(({ value }) => value.spec.tagName === "a")
        .sort((a, b) => a.from - b.from)
        .map(({ value }) => value.spec.attributes.href),
    ).toEqual([
      "https://example.test/a&b",
      "https://example.test/collapsed",
      "https://example.test/shortcut",
    ]);
    expect(hasClass(state, "wa-md-strong")).toBe(true);
    expect(kinds(state, "image")[0].value.spec.widget.source).toBe(
      "personal-asset:12345678-1234-1234-1234-123456789abc",
    );
    expect(kinds(state, "link-reference")).toHaveLength(5);
    expect(
      kinds(state, "link-marker").some(({ from, to }) =>
        source.slice(from, to).includes("없음"),
      ),
    ).toBe(false);
    expect(state.doc.toString()).toBe(source);
  });

  test("table cells decode escapes/entities and resolve reference links without interpreting HTML", () => {
    const source =
      "| A |\n| --- |\n| \\*원문\\* &lt;script&gt; [링크][id] |\n\n[id]: https://example.test/\n";
    const state = editor(source, true, 0);
    const parts = kinds(state, "table")[0].value.spec.widget.rows[1][0].parts;
    expect(parts.map((part: { text: string }) => part.text).join("")).toBe(
      "*원문* <script> 링크",
    );
    expect(parts.find((part: { tag?: string }) => part.tag === "a").href).toBe(
      "https://example.test/",
    );
    expect(state.doc.toString()).toBe(source);
    const original = kinds(state, "table")[0].value.spec.widget;
    const target = source.indexOf("https://example.test/");
    const changed = state.update({
      changes: {
        from: target,
        to: target + "https://example.test/".length,
        insert: "https://changed.test/",
      },
    }).state;
    const updated = kinds(changed, "table")[0].value.spec.widget;
    expect(original.eq(updated)).toBe(false);
    expect(
      updated.rows[1][0].parts.find(
        (part: { tag?: string }) => part.tag === "a",
      ).href,
    ).toBe("https://changed.test/");
  });

  test("fenced and inline code preserve literal Markdown inside their code body", () => {
    const source = "```md\n# 본문 **원문**\n```\n\n`**literal**`\n\n";
    const state = editor(source);
    expect(hasClass(state, "wa-md-code-line")).toBe(true);
    expect(hasClass(state, "wa-md-inline-code")).toBe(true);
    expect(hasClass(state, "wa-md-h1")).toBe(false);
    expect(hasClass(state, "wa-md-strong")).toBe(false);
    expect(
      kinds(state, "code-marker").map((item) =>
        source.slice(item.from, item.to),
      ),
    ).toEqual(["```", "```", "`", "`"]);
    expect(state.doc.toString()).toBe(source);
  });

  test("ordered list numbering is rendered from its sequence and tasks replace their syntax", () => {
    const source = "3. 셋\n3. 넷\n\n- [ ] 할 일\n- [x] 끝\n\n";
    const state = editor(source);
    expect(syntaxTree(state).toString()).toContain("OrderedList");
    const widgets = kinds(state, "list-marker")
      .map((item) => item.value.spec.widget?.value)
      .filter(Boolean);
    expect(widgets).toEqual(["3.", "4."]);
    expect(
      kinds(state, "task-marker").map((item) => item.value.spec.widget.checked),
    ).toEqual([false, true]);
    expect(
      decorations(state).filter(
        (item) => item.value.spec.attributes?.role === "listitem",
      ),
    ).toHaveLength(4);
    expect(state.doc.toString()).toBe(source);
  });

  test("hidden syntax is atomic while visible heading and emphasis text remain editable", () => {
    const state = editor("# 제목\n\n**굵게**\n\n");
    const ranges: [number, number][] = [];
    for (const get of state.facet(EditorView.atomicRanges))
      get({ state } as EditorView).between(0, state.doc.length, (from, to) => {
        ranges.push([from, to]);
      });
    expect(ranges).toEqual([
      [0, 2],
      [6, 8],
      [10, 12],
    ]);
    expect(ranges.some(([from, to]) => from < 9 && to > 9)).toBe(false);
  });

  test("a task action changes exactly the checked character, not surrounding Korean text", () => {
    const source = "- [ ] 한글🙂 원문\n\n";
    let state = editor(source);
    const changes: { from: number; to: number; insert: string }[] = [];
    const view = {
      get state() {
        return state;
      },
      dispatch(spec: TransactionSpec) {
        const transaction = state.update(spec);
        transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) =>
          changes.push({ from, to, insert: inserted.toString() }),
        );
        state = transaction.state;
      },
    };
    expect(toggleMarkdownTask(view, 2)).toBe(true);
    expect(changes).toEqual([{ from: 3, to: 4, insert: "x" }]);
    expect(state.doc.toString()).toBe("- [x] 한글🙂 원문\n\n");
    expect(toggleMarkdownTask(view, 2)).toBe(true);
    expect(state.doc.toString()).toBe(source);
  });

  test("task writes are blocked in readonly/composition/plain-text contexts", () => {
    for (const [state, composing] of [
      [editor("- [ ] 원문", true), false],
      [editor("- [ ] 원문"), true],
      [editor("[ ] 일반 텍스트"), false],
    ] as const) {
      const dispatch = vi.fn();
      expect(toggleMarkdownTask({ state, dispatch, composing }, 2)).toBe(false);
      expect(dispatch).not.toHaveBeenCalled();
    }
  });

  test("link labels are formatted safely, while caret entry exposes the exact editable source", () => {
    const source = "[**굵은 링크**](https://example.test/path)\n\n";
    let state = editor(source);
    expect(hasClass(state, "wa-md-link")).toBe(true);
    expect(hasClass(state, "wa-md-strong")).toBe(true);
    expect(kinds(state, "inline-marker")).toHaveLength(2);
    expect(
      decorations(state).find((item) => item.value.spec.tagName === "a")?.value
        .spec.attributes.href,
    ).toBe("https://example.test/path");
    state = state.update({
      selection: { anchor: 4 },
      effects: markdownFocus.of(true),
    }).state;
    expect(hasClass(state, "wa-md-link")).toBe(false);
    expect(kinds(state, "link-marker")).toHaveLength(0);
    expect(state.doc.toString()).toBe(source);
  });

  test("only safe HTTP authorities are links; script, data, file, credentials and controls cannot execute", () => {
    for (const value of [
      "javascript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,bad",
      "file:///tmp/a",
      "https://secret@example.test/",
    ])
      expect(markdownLinkUrl(value), value).toBeNull();
    expect(markdownLinkUrl("https://example.test/한글")).toBe(
      "https://example.test/%ED%95%9C%EA%B8%80",
    );
    const state = editor("[위험](javascript:alert(1))\n\n");
    expect(hasClass(state, "wa-md-unsafe-link")).toBe(true);
    expect(
      decorations(state).some((item) => item.value.spec.tagName === "a"),
    ).toBe(false);
  });

  test("GFM tables use block widgets with parsed cell formatting, then expose source when selected", () => {
    const source = "| 제목 | 값 |\n| --- | --- |\n| **한글** | `a` |\n\n";
    let state = editor(source);
    const tables = kinds(state, "table");
    expect(tables).toHaveLength(1);
    expect(tables[0].value.spec.block).toBe(true);
    expect(tables[0].value.spec.widget.rows).toHaveLength(2);
    expect(tables[0].value.spec.widget.rows[1][0].parts[0].tag).toBe("strong");
    state = state.update({
      selection: { anchor: 2 },
      effects: markdownFocus.of(true),
    }).state;
    expect(kinds(state, "table")).toHaveLength(0);
    expect(state.doc.toString()).toBe(source);
  });

  test("readonly selection keeps rendered links, images and tables and disables task widgets", () => {
    for (const [source, kind] of [
      ["[링크](https://example.test/)", "link-marker"],
      ["![대체](https://example.test/image.png)", "image"],
      ["| A |\n| --- |\n| B |", "table"],
    ]) {
      const state = editor(source, true, 2);
      expect(kinds(state, kind), kind).not.toHaveLength(0);
      expect(state.doc.toString()).toBe(source);
    }
    expect(
      kinds(editor("- [ ] 원문", true), "task-marker")[0].value.spec.widget
        .readOnly,
    ).toBe(true);
  });

  test("an unfocused initial cursor at zero does not reveal a first link, image or table", () => {
    for (const [source, kind] of [
      ["[링크](https://example.test/)", "link-marker"],
      ["![대체](https://example.test/image.png)", "image"],
      ["| A |\n| --- |\n| B |", "table"],
    ]) {
      let state = editor(source, false, 0);
      expect(kinds(state, kind), `initial ${kind}`).not.toHaveLength(0);
      state = state.update({ effects: markdownFocus.of(true) }).state;
      expect(kinds(state, kind), `focused ${kind}`).toHaveLength(0);
      state = state.update({ effects: markdownFocus.of(false) }).state;
      expect(kinds(state, kind), `blurred ${kind}`).not.toHaveLength(0);
      expect(state.doc.toString()).toBe(source);
    }
  });

  test("GFM table alignment is rendered from its delimiter cells", () => {
    const state = editor(
      "| A | B | C |\n| :--- | :---: | ---: |\n| 한글 | a | b |\n\n",
    );
    expect(kinds(state, "table")[0].value.spec.widget.alignments).toEqual([
      "left",
      "center",
      "right",
    ]);
  });

  test("mixed CRLF/LF source and its Unicode offsets survive no-op and partial task edits", () => {
    const source = "# 제목🙂\r\n\r\n본문\n\n- [ ] 한글 원문\r\n";
    let state = editor(source);
    expect(state.doc.toString()).toBe(source);
    state = state.update({
      effects: markdownFocus.of(true),
      selection: { anchor: source.indexOf("원문") },
    }).state;
    expect(state.doc.toString()).toBe(source);
    const dispatch = (spec: TransactionSpec) => {
      state = state.update(spec).state;
    };
    expect(toggleMarkdownTask({ state, dispatch }, source.indexOf("[ ]"))).toBe(
      true,
    );
    expect(state.doc.toString()).toBe(source.replace("[ ]", "[x]"));
    expect(
      [...state.doc.toString()].filter((char) => char === "\r"),
    ).toHaveLength(3);
  });

  test("CRLF GFM tables render with exact source coordinates through partial edits", () => {
    const source =
      "앞🙂\r\n\r\n| 제목 | 값 |\r\n| :--- | ---: |\r\n| **한글** | `값` |\r\n\r\n```md\r\n**코드 원문**\r\n```\r\n\r\n- [ ] 끝\n";
    let state = editor(source, true, 0);
    const check = (expected: string) => {
      expect(state.doc.toString()).toBe(expected);
      const table = kinds(state, "table");
      expect(table).toHaveLength(1);
      expect(table[0].value.spec.widget.rows).toHaveLength(2);
      expect(
        table[0].value.spec.widget.rows[1].map(
          (cell: { text: string }) => cell.text,
        ),
      ).toEqual(["**한글**", "`값`"]);
      expect(table[0].value.spec.widget.alignments).toEqual(["left", "right"]);
      const cells: string[] = [];
      syntaxTree(state).iterate({
        enter(node) {
          if (node.name === "TableCell")
            cells.push(expected.slice(node.from, node.to));
        },
      });
      expect(cells).toEqual(["제목", "값", "**한글**", "`값`"]);
      expect(hasClass(state, "wa-md-code-line")).toBe(true);
      expect(
        kinds(state, "code-marker").map(({ from, to }) =>
          expected.slice(from, to),
        ),
      ).toEqual(["```", "```"]);
    };
    check(source);
    state = state.update({ changes: { from: 0, insert: "추가🧪 " } }).state;
    check("추가🧪 " + source);
    // Only one CRLF is changed to LF. The remaining mixed source stays exact.
    const at = state.doc.toString().indexOf("\r\n");
    state = state.update({ changes: { from: at, to: at + 1 } }).state;
    check(("추가🧪 " + source).replace("\r\n", "\n"));
  });

  test("image decoration creation is lazy and never fetches resources or mutates the source", () => {
    const resolveImage = vi.fn(async () => "blob:fixture");
    const source =
      "![개인 이미지](personal-asset:12345678-1234-1234-1234-123456789abc)\n\n";
    const state = EditorState.create({
      doc: source,
      selection: { anchor: source.length },
      extensions: [markdownLive({ resolveImage })],
    });
    expect(kinds(state, "image")).toHaveLength(1);
    expect(resolveImage).not.toHaveBeenCalled();
    expect(state.doc.toString()).toBe(source);
  });

  test("composition maps existing decoration positions and defers DOM reshaping until commit", () => {
    let state = editor("본문\n\n");
    state = state.update({ effects: markdownComposition.of(true) }).state;
    state = state.update({ changes: { from: 0, insert: "# " } }).state;
    state = state.update({
      changes: { from: 2, to: 4, insert: "조합중" },
    }).state;
    expect(hasClass(state, "wa-md-h1")).toBe(false);
    expect(state.doc.toString()).toBe("# 조합중\n\n");
    state = state.update({ effects: markdownComposition.of(false) }).state;
    expect(hasClass(state, "wa-md-h1")).toBe(true);
    expect(state.doc.toString()).toBe("# 조합중\n\n");
  });
});
