import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
} from "@codemirror/state";
import { EditorView, type KeyBinding } from "@codemirror/view";

export type MarkdownAction =
  | "heading"
  | "bold"
  | "italic"
  | "bullet"
  | "ordered"
  | "task"
  | "quote"
  | "code"
  | "link";

const selectedRange = (range: SelectionRange, from: number, to: number) =>
  range.anchor > range.head
    ? EditorSelection.range(to, from)
    : EditorSelection.range(from, to);

function backtickMarker(source: string, minimum = 1) {
  let size = minimum;
  for (const match of source.matchAll(/`+/g))
    size = Math.max(size, match[0].length + 1);
  return "`".repeat(size);
}

function unicodeBoundary(state: EditorState, position: number) {
  const before = state
      .sliceDoc(Math.max(0, position - 1), position)
      .charCodeAt(0),
    after = state
      .sliceDoc(position, Math.min(state.doc.length, position + 1))
      .charCodeAt(0);
  return !(
    before >= 0xd800 &&
    before <= 0xdbff &&
    after >= 0xdc00 &&
    after <= 0xdfff
  );
}

function markerPresent(text: string, marker: string, side: "start" | "end") {
  if (!(side === "start" ? text.startsWith(marker) : text.endsWith(marker)))
    return false;
  // A strong delimiter alone is not an italic delimiter. Triple emphasis has both.
  if (marker.length === 1 && (marker === "*" || marker === "_")) {
    const count = (side === "start" ? text : [...text].reverse().join(""))
      .split("")
      .findIndex((character) => character !== marker);
    return (count < 0 ? text.length : count) % 2 === 1;
  }
  return true;
}

function emphasis(state: EditorState, action: "bold" | "italic") {
  return state.changeByRange((range) => {
    const { from, to } = range,
      source = state.sliceDoc(from, to),
      before = state.sliceDoc(state.doc.lineAt(from).from, from),
      after = state.sliceDoc(to, state.doc.lineAt(to).to),
      markers = action === "bold" ? ["**", "__"] : ["*", "_"];
    for (const marker of markers) {
      const size = marker.length;
      if (
        source.length >= size * 2 &&
        markerPresent(source, marker, "start") &&
        markerPresent(source, marker, "end")
      )
        return {
          changes: [
            { from, to: from + size },
            { from: to - size, to },
          ],
          range: selectedRange(range, from, to - size * 2),
        };
      if (
        markerPresent(before, marker, "end") &&
        markerPresent(after, marker, "start")
      )
        return {
          changes: [
            { from: from - size, to: from },
            { from: to, to: to + size },
          ],
          range: selectedRange(range, from - size, to - size),
        };
    }
    const marker = markers[0],
      text = range.empty
        ? action === "bold"
          ? "굵은 글씨"
          : "기울임"
        : source;
    return {
      changes: range.empty
        ? { from, insert: marker + text + marker }
        : [
            { from, insert: marker },
            { from: to, insert: marker },
          ],
      range: selectedRange(
        range,
        from + marker.length,
        from + marker.length + text.length,
      ),
    };
  });
}

function linesFor(state: EditorState, range: SelectionRange) {
  const first = state.doc.lineAt(range.from),
    end = state.doc.lineAt(range.to),
    last =
      !range.empty && end.from === range.to
        ? state.doc.lineAt(range.to - 1)
        : end;
  return { first, last };
}

function mappedSelection(state: EditorState, changes: ChangeSpec) {
  const set = state.changes(changes);
  return {
    changes: set,
    selection: EditorSelection.create(
      state.selection.ranges.map((range) =>
        range.empty
          ? EditorSelection.cursor(set.mapPos(range.head, 1))
          : selectedRange(
              range,
              set.mapPos(range.from, 1),
              set.mapPos(range.to, -1),
            ),
      ),
      state.selection.mainIndex,
    ),
  };
}

function lineAction(state: EditorState, action: MarkdownAction) {
  const selected = new Map<number, ReturnType<EditorState["doc"]["line"]>>();
  for (const range of state.selection.ranges) {
    const { first, last } = linesFor(state, range);
    for (let number = first.number; number <= last.number; number++)
      selected.set(number, state.doc.line(number));
  }
  const lines = [...selected.values()].sort((a, b) => a.number - b.number),
    active = lines.filter(
      (line) =>
        line.text.trim() ||
        state.selection.ranges.some(
          (range) =>
            range.empty && state.doc.lineAt(range.head).number === line.number,
        ),
    );
  if (!active.length) active.push(lines[0]);
  const entries = active.map((line) => {
    const indent = /^[ \t]*/.exec(line.text)![0],
      content = line.text.slice(indent.length),
      heading = /^(#{1,6})(?:[ \t]+|$)/.exec(content),
      list = /^(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\](?:[ \t]+|$))?/.exec(content),
      task = /^(?:[-+*]|\d+[.)])[ \t]+\[[ xX]\](?:[ \t]+|$)/.test(content),
      quote = /^>[ \t]?/.exec(content),
      prefix =
        action === "heading"
          ? (heading?.[0] ?? "")
          : action === "quote"
            ? (quote?.[0] ?? "")
            : (list?.[0] ?? ""),
      matches =
        action === "heading"
          ? heading?.[1] === "##"
          : action === "quote"
            ? Boolean(quote)
            : action === "task"
              ? task
              : action === "ordered"
                ? Boolean(list && /^\d+[.)]/.test(content) && !task)
                : Boolean(list && /^[-+*]/.test(content) && !task);
    return { line, indent, prefix, matches };
  });
  const remove = entries.every((entry) => entry.matches),
    changes: ChangeSpec[] = [];
  entries.forEach(({ line, indent, prefix }, index) => {
    const next = remove
      ? ""
      : action === "heading"
        ? "## "
        : action === "quote"
          ? "> "
          : action === "task"
            ? "- [ ] "
            : action === "ordered"
              ? `${index + 1}. `
              : "- ";
    if (prefix !== next)
      changes.push({
        from: line.from + indent.length,
        to: line.from + indent.length + prefix.length,
        insert: next,
      });
  });
  return mappedSelection(state, changes);
}

function enclosingFence(state: EditorState, range: SelectionRange) {
  const { first, last } = linesFor(state, range);
  let open: { number: number; marker: string } | undefined;
  for (let number = 1; number <= state.doc.lines; number++) {
    const text = state.doc.line(number).text;
    if (!open) {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
      if (match && !(match[1][0] === "`" && match[2].includes("`")))
        open = { number, marker: match[1] };
    } else if (
      new RegExp(
        `^ {0,3}${open.marker[0]}{${open.marker.length},}[ \\t]*$`,
      ).test(text)
    ) {
      if (first.number >= open.number && last.number <= number)
        return {
          first: state.doc.line(open.number),
          last: state.doc.line(number),
        };
      open = undefined;
    }
  }
  return undefined;
}

function code(state: EditorState) {
  const range = state.selection.main,
    fence = enclosingFence(state, range);
  if (fence)
    return mappedSelection(state, [
      { from: fence.first.from, to: fence.first.to + 1 },
      {
        from:
          fence.last.number > fence.first.number + 1
            ? state.doc.line(fence.last.number - 1).to
            : fence.last.from,
        to: fence.last.to,
      },
    ]);
  if (state.sliceDoc(range.from, range.to).includes("\n")) {
    const { first, last } = linesFor(state, range),
      source = state.sliceDoc(first.from, last.to),
      marker = backtickMarker(source, 3);
    if (!source.length) {
      const changes = state.changes({
        from: first.from,
        insert: `${marker}\n코드\n${marker}`,
      });
      return {
        changes,
        selection: state.selection
          .map(changes)
          .replaceRange(
            EditorSelection.range(
              first.from + marker.length + 1,
              first.from + marker.length + 3,
            ),
          ),
      };
    }
    const mapped = mappedSelection(state, [
      { from: first.from, insert: marker + "\n" },
      { from: last.to, insert: "\n" + marker },
    ]);
    return {
      ...mapped,
      selection: mapped.selection.replaceRange(
        selectedRange(
          range,
          mapped.changes.mapPos(first.from, 1),
          mapped.changes.mapPos(last.to, -1),
        ),
      ),
    };
  }
  return state.changeByRange((item) => {
    const { from, to } = item,
      source = state.sliceDoc(from, to),
      opening = /^`+/.exec(source)?.[0],
      inner = opening ? source.slice(opening.length, -opening.length) : "";
    if (
      opening &&
      source.length >= opening.length * 2 &&
      source.endsWith(opening) &&
      !inner.startsWith("`") &&
      !inner.endsWith("`")
    ) {
      const size = opening.length,
        padded = /^ .* $/.test(inner) && inner.trim().length > 0 ? 1 : 0;
      return {
        changes: [
          { from, to: from + size + padded },
          { from: to - size - padded, to },
        ],
        range: selectedRange(item, from, to - 2 * (size + padded)),
      };
    }
    const before = /(`+)( ?)$/.exec(
        state.sliceDoc(state.doc.lineAt(from).from, from),
      ),
      after = /^( ?)(`+)/.exec(state.sliceDoc(to, state.doc.lineAt(to).to));
    if (before && after && before[1] === after[2] && before[2] === after[1]) {
      const size = before[0].length;
      return {
        changes: [
          { from: from - size, to: from },
          { from: to, to: to + size },
        ],
        range: selectedRange(item, from - size, to - size),
      };
    }
    const text = item.empty ? "코드" : source,
      marker = backtickMarker(text),
      padding =
        text.startsWith("`") ||
        text.endsWith("`") ||
        (/^ .* $/.test(text) && text.trim())
          ? " "
          : "",
      prefix = marker + padding,
      suffix = padding + marker;
    return {
      changes: item.empty
        ? { from, insert: prefix + text + suffix }
        : [
            { from, insert: prefix },
            { from: to, insert: suffix },
          ],
      range: selectedRange(
        item,
        from + prefix.length,
        from + prefix.length + text.length,
      ),
    };
  });
}

function linkEnd(source: string, opening: number) {
  let depth = 0;
  for (let index = opening; index < source.length; index++) {
    if (source[index] === "\n") return -1;
    if (source[index] === "\\") {
      index++;
      continue;
    }
    if (source[index] === "(") depth++;
    if (source[index] === ")" && --depth === 0) return index;
  }
  return -1;
}

function link(state: EditorState) {
  return state.changeByRange((range) => {
    const { from, to } = range,
      source = state.sliceDoc(from, to),
      split = source.indexOf("]("),
      line = state.doc.lineAt(to),
      after = state.sliceDoc(to, line.to);
    if (
      source.startsWith("[") &&
      split >= 1 &&
      linkEnd(source, split + 1) === source.length - 1
    )
      return {
        changes: [
          { from, to: from + 1 },
          { from: from + split, to },
        ],
        range: selectedRange(range, from, from + split - 1),
      };
    if (
      from > 0 &&
      state.sliceDoc(from - 1, from) === "[" &&
      after.startsWith("](")
    ) {
      const end = linkEnd(after, 1);
      if (end >= 0)
        return {
          changes: [
            { from: from - 1, to: from },
            { from: to, to: to + end + 1 },
          ],
          range: selectedRange(range, from - 1, to - 1),
        };
    }
    const label = range.empty ? "링크 텍스트" : source,
      url = "https://example.com",
      suffix = `](${url})`;
    return {
      changes: range.empty
        ? { from, insert: `[${label}${suffix}` }
        : [
            { from, insert: "[" },
            { from: to, insert: suffix },
          ],
      range: range.empty
        ? EditorSelection.range(from + 1, from + 1 + label.length)
        : EditorSelection.range(to + 3, to + 3 + url.length),
    };
  });
}

/** Formatting is one CM transaction; its existing Y.Text binding owns sync and undo. */
export function applyMarkdownAction(
  view: EditorView,
  action: MarkdownAction,
): boolean {
  const { state } = view;
  if (
    view.composing ||
    state.readOnly ||
    !state.facet(EditorView.editable) ||
    state.selection.ranges.some(
      (range) =>
        !unicodeBoundary(state, range.from) ||
        !unicodeBoundary(state, range.to),
    )
  )
    return false;
  const transaction =
    action === "bold" || action === "italic"
      ? emphasis(state, action)
      : action === "code"
        ? code(state)
        : action === "link"
          ? link(state)
          : lineAction(state, action);
  view.dispatch({
    ...transaction,
    userEvent: "input.markdown",
    scrollIntoView: true,
  });
  return true;
}

export const markdownFormattingKeymap: KeyBinding[] = [
  {
    key: "Mod-b",
    run: (view) => applyMarkdownAction(view, "bold"),
    preventDefault: true,
  },
  {
    key: "Mod-i",
    run: (view) => applyMarkdownAction(view, "italic"),
    preventDefault: true,
  },
];
