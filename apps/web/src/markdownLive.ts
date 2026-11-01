import {
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { fencedCodeLanguages } from "./codeHighlight";
import { decodeString } from "micromark-util-decode-string";
import { normalizeIdentifier } from "micromark-util-normalize-identifier";

export type MarkdownLiveOptions = {
  isolateEdit?: () => void;
  resolveImage?: (
    source: string,
    signal: AbortSignal,
  ) => Promise<string | null>;
  releaseImage?: (url: string) => void;
};
type MdNode = ReturnType<typeof syntaxTree>["topNode"];

/** View state only. It never writes Markdown or replaces the shared Y.Text. */
export const markdownComposition = StateEffect.define<boolean>();
export const markdownFocus = StateEffect.define<boolean>();

function baseUrl() {
  return typeof location === "undefined"
    ? "https://workanything.invalid/"
    : location.href;
}
/** No raw HTML, data/file/javascript URLs, credentials or external protocols. */
export function markdownLinkUrl(source: string): string | null {
  try {
    const value = source.trim().replace(/^<([^<>]*)>$/, "$1");
    const url = new URL(value, baseUrl());
    return ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
function children(node: MdNode) {
  const result: MdNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    result.push(child);
  return result;
}
function text(state: EditorState, node: MdNode) {
  return state.doc.sliceString(node.from, node.to);
}
function selected(
  state: EditorState,
  from: number,
  to: number,
  focused: boolean,
) {
  if (state.readOnly || !focused) return false;
  return state.selection.ranges.some((range) =>
    range.empty
      ? range.head >= from && range.head < to
      : range.from < to && range.to > from,
  );
}
function reveal(view: EditorView, position: number) {
  view.dispatch({
    selection: EditorSelection.cursor(position),
    scrollIntoView: true,
  });
  view.focus();
}
type References = ReadonlyMap<string, string>;
function referenceDefinitions(state: EditorState): References {
  const result = new Map<string, string>();
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name !== "LinkReference") return;
      const label = ref.node.getChild("LinkLabel");
      const url = ref.node.getChild("URL");
      if (label && url) {
        const key = normalizeIdentifier(text(state, label).slice(1, -1));
        // CommonMark keeps the first definition of a normalized label.
        if (!result.has(key)) result.set(key, text(state, url));
      }
      return false;
    },
  });
  return result;
}
function linkParts(state: EditorState, node: MdNode, references: References) {
  const parts = children(node);
  const url = parts.find((part) => part.name === "URL");
  const first = parts[0];
  const close = parts.find(
    (part) => part.name === "LinkMark" && text(state, part) === "]",
  );
  if (!first || !close) return null;
  const label = parts.find((part) => part.name === "LinkLabel");
  const identifier =
    (label ? text(state, label).slice(1, -1) : "") ||
    state.doc.sliceString(first.to, close.from);
  const source = url
    ? text(state, url)
    : references.get(normalizeIdentifier(identifier));
  return source === undefined
    ? null
    : {
        from: first.to,
        to: close.from,
        url: decodeString(source.replace(/^<([^<>]*)>$/, "$1")),
      };
}

/** A checkbox is one local CM transaction, hence one ordinary Y.Text edit. */
export function toggleMarkdownTask(
  view: {
    state: EditorState;
    dispatch: (spec: TransactionSpec) => void;
    composing?: boolean;
  },
  position: number,
  options: Pick<MarkdownLiveOptions, "isolateEdit"> = {},
): boolean {
  if (view.state.readOnly || view.composing) return false;
  let marker: { from: number; to: number } | undefined;
  syntaxTree(view.state).iterate({
    from: Math.max(0, position - 3),
    to: Math.min(view.state.doc.length, position + 3),
    enter(node) {
      if (
        node.name === "TaskMarker" &&
        node.from <= position &&
        node.to >= position
      )
        marker = { from: node.from, to: node.to };
    },
  });
  if (!marker) return false;
  const source = view.state.doc.sliceString(marker.from, marker.to);
  if (!/^\[[ xX]\]$/.test(source)) return false;
  options.isolateEdit?.();
  try {
    view.dispatch({
      changes: {
        from: marker.from + 1,
        to: marker.from + 2,
        insert: source[1] === " " ? "x" : " ",
      },
      userEvent: "input",
    });
  } finally {
    options.isolateEdit?.();
  }
  return true;
}

type EditView = {
  state: EditorState;
  dispatch: (spec: TransactionSpec) => void;
  composing?: boolean;
};
type InlineBoundary = { node: MdNode; open: MdNode; close: MdNode };
function inlineBoundary(
  state: EditorState,
  position: number,
  side: "start" | "end",
) {
  let result: InlineBoundary | undefined;
  syntaxTree(state).iterate({
    enter(ref) {
      if (
        !["StrongEmphasis", "Emphasis", "Strikethrough", "InlineCode"].includes(
          ref.name,
        )
      )
        return;
      const marks = children(ref.node).filter((child) =>
        ["EmphasisMark", "StrikethroughMark", "CodeMark"].includes(child.name),
      );
      if (marks.length < 2) return;
      const open = marks[0],
        close = marks[marks.length - 1];
      if ((side === "start" ? open.to : close.from) === position)
        result = { node: ref.node, open, close };
    },
  });
  return result;
}
/** Hidden paired syntax is removed as a pair, never as an orphaned delimiter. */
export function deleteMarkdownBoundary(
  view: EditView,
  direction: "backward" | "forward",
) {
  if (
    view.state.readOnly ||
    view.composing ||
    view.state.selection.ranges.length !== 1 ||
    !view.state.selection.main.empty
  )
    return false;
  const position = view.state.selection.main.head;
  const boundary = inlineBoundary(
    view.state,
    position,
    direction === "backward" ? "start" : "end",
  );
  if (!boundary) return false;
  view.dispatch({
    changes: [
      { from: boundary.open.from, to: boundary.open.to },
      { from: boundary.close.from, to: boundary.close.to },
    ],
    selection: { anchor: position - (boundary.open.to - boundary.open.from) },
    userEvent: "delete",
  });
  return true;
}
/** Enter at a formatted edge creates a neighbouring line outside both marks. */
export function splitMarkdownBoundary(view: EditView) {
  if (
    view.state.readOnly ||
    view.composing ||
    view.state.selection.ranges.length !== 1 ||
    !view.state.selection.main.empty
  )
    return false;
  const position = view.state.selection.main.head;
  let boundary = inlineBoundary(view.state, position, "start");
  const start = Boolean(boundary);
  boundary ??= inlineBoundary(view.state, position, "end");
  if (!boundary) return false;
  for (;;) {
    const parent: MdNode | null = boundary.node.parent;
    if (
      !parent ||
      !["StrongEmphasis", "Emphasis", "Strikethrough"].includes(parent.name)
    )
      break;
    const marks: MdNode[] = children(parent).filter((child) =>
      ["EmphasisMark", "StrikethroughMark"].includes(child.name),
    );
    const open: MdNode | undefined = marks[0];
    const close: MdNode | undefined = marks[marks.length - 1];
    if (
      !open ||
      !close ||
      open.to !== boundary.open.from ||
      boundary.close.to !== close.from
    )
      break;
    boundary = { node: parent, open, close };
  }
  const at = start ? boundary.open.from : boundary.close.to;
  view.dispatch({
    changes: { from: at, insert: "\n" },
    selection: { anchor: start ? position + 1 : at + 1 },
    userEvent: "input",
  });
  return true;
}

class ListMarker extends WidgetType {
  constructor(readonly value: string) {
    super();
  }
  eq(other: ListMarker) {
    return this.value === other.value;
  }
  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument.createElement("span");
    span.className = "wa-md-list-marker";
    span.textContent = this.value;
    span.setAttribute("aria-hidden", "true");
    return span;
  }
}
class LiteralText extends WidgetType {
  constructor(
    readonly value: string,
    readonly className = "wa-md-entity",
  ) {
    super();
  }
  eq(other: LiteralText) {
    return this.value === other.value && this.className === other.className;
  }
  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument.createElement("span");
    span.className = this.className;
    span.textContent = this.value;
    return span;
  }
}
class MarkdownRule extends WidgetType {
  constructor(readonly readOnly: boolean) {
    super();
  }
  eq(other: MarkdownRule) {
    return this.readOnly === other.readOnly;
  }
  get estimatedHeight() {
    return 24;
  }
  toDOM(view: EditorView) {
    const wrapper = view.dom.ownerDocument.createElement("div");
    wrapper.className = "wa-md-rule-wrap";
    const rule = view.dom.ownerDocument.createElement("hr");
    rule.className = "wa-md-rule";
    wrapper.append(rule);
    if (!this.readOnly) {
      wrapper.tabIndex = 0;
      wrapper.setAttribute("aria-label", "구분선 · Enter로 원문 보기");
      const edit = () =>
        reveal(
          view,
          Math.min(view.state.doc.length, view.posAtDOM(wrapper) + 1),
        );
      wrapper.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        edit();
      });
      wrapper.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          edit();
        }
      });
    }
    return wrapper;
  }
}
class TaskCheckbox extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly readOnly: boolean,
    readonly options: MarkdownLiveOptions,
  ) {
    super();
  }
  eq(other: TaskCheckbox) {
    return this.checked === other.checked && this.readOnly === other.readOnly;
  }
  updateDOM(dom: HTMLElement) {
    const input = dom as HTMLInputElement;
    input.checked = this.checked;
    input.disabled = this.readOnly;
    return true;
  }
  toDOM(view: EditorView) {
    const input = view.dom.ownerDocument.createElement("input");
    input.type = "checkbox";
    input.className = "wa-md-task";
    input.checked = this.checked;
    input.disabled = this.readOnly;
    input.setAttribute("aria-label", "작업 항목 완료");
    input.addEventListener("pointerdown", (event) => event.stopPropagation());
    input.addEventListener("change", (event) => {
      event.stopPropagation();
      // Resolve the current DOM position instead of retaining an offset that
      // became stale while another peer or an IME edited an earlier line.
      const position = view.posAtDOM(input);
      if (!toggleMarkdownTask(view, position, this.options))
        input.checked =
          view.state.doc
            .sliceString(position + 1, position + 2)
            .toLowerCase() === "x";
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        input.click();
      }
    });
    return input;
  }
}

const imageLifetimes = new WeakMap<HTMLElement, () => void>();
class MarkdownImage extends WidgetType {
  constructor(
    readonly source: string,
    readonly alt: string,
    readonly options: MarkdownLiveOptions,
    readonly readOnly: boolean,
  ) {
    super();
  }
  eq(other: MarkdownImage) {
    return (
      this.source === other.source &&
      this.alt === other.alt &&
      this.options === other.options &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument;
    const wrapper = document.createElement("span");
    wrapper.className = "wa-md-image";
    if (!this.readOnly) wrapper.tabIndex = 0;
    wrapper.setAttribute("role", this.readOnly ? "img" : "button");
    wrapper.setAttribute(
      "aria-label",
      this.readOnly
        ? this.alt || "이미지"
        : `${this.alt || "이미지"} · 원문 보기`,
    );
    const status = document.createElement("span");
    status.className = "wa-md-image-status";
    status.setAttribute("role", "status");
    status.textContent = `${this.alt || "이미지"} · 불러오는 중…`;
    wrapper.append(status);
    const controller = new AbortController();
    let disposed = false,
      resolved: string | null = null;
    const release = () => {
      if (resolved) this.options.releaseImage?.(resolved);
      resolved = null;
    };
    imageLifetimes.set(wrapper, () => {
      disposed = true;
      controller.abort();
      release();
    });
    const safeSource = markdownLinkUrl(this.source);
    const stored = /^personal-asset:[\da-f-]{36}$/i.test(this.source);
    const load = Promise.resolve().then(() =>
      safeSource || stored
        ? this.options.resolveImage
          ? this.options.resolveImage(this.source, controller.signal)
          : safeSource
        : null,
    );
    void load
      .then((url) => {
        resolved = url;
        if (disposed) {
          release();
          return;
        }
        const safe =
          url &&
          (markdownLinkUrl(url) ||
            (this.options.resolveImage && /^blob:/.test(url) ? url : null));
        if (!safe) throw Error("지원하지 않는 이미지 주소입니다.");
        const image = document.createElement("img");
        image.alt = this.alt;
        image.src = safe;
        image.addEventListener("load", () => {
          if (disposed) return;
          status.remove();
          view.requestMeasure();
        });
        image.addEventListener("error", () => {
          if (disposed) return;
          image.remove();
          status.textContent = `${this.alt || "이미지"} · 불러오지 못했습니다. 원문을 확인하세요.`;
          view.requestMeasure();
        });
        wrapper.append(image);
        view.requestMeasure();
      })
      .catch(() => {
        if (!disposed) {
          status.textContent = `${this.alt || "이미지"} · 불러오지 못했습니다. 원문을 확인하세요.`;
          view.requestMeasure();
        }
      });
    const edit = () =>
      reveal(view, Math.min(view.state.doc.length, view.posAtDOM(wrapper) + 2));
    if (!this.readOnly)
      wrapper.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        edit();
      });
    if (!this.readOnly)
      wrapper.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          edit();
        }
      });
    return wrapper;
  }
  destroy(dom: HTMLElement) {
    imageLifetimes.get(dom)?.();
    imageLifetimes.delete(dom);
  }
}

type Cell = { from: number; text: string; parts: InlinePart[] };
type InlinePart = {
  text: string;
  tag?: "strong" | "em" | "del" | "code" | "a";
  href?: string;
  children?: InlinePart[];
};
function inlineParts(
  state: EditorState,
  node: MdNode,
  references: References,
  from = node.from,
  to = node.to,
): InlinePart[] {
  const output: InlinePart[] = [];
  let position = from;
  for (const child of children(node)) {
    if (child.from < from || child.to > to) continue;
    if (child.from > position)
      output.push({ text: state.doc.sliceString(position, child.from) });
    const tag = (
      {
        StrongEmphasis: "strong",
        Emphasis: "em",
        Strikethrough: "del",
        InlineCode: "code",
      } as const
    )[child.name as "Emphasis"];
    if (tag)
      output.push({
        text: "",
        tag,
        children: inlineParts(state, child, references),
      });
    else if (child.name === "Link") {
      const parts = linkParts(state, child, references);
      if (parts)
        output.push({
          text: decodeString(state.doc.sliceString(parts.from, parts.to)),
          tag: "a",
          href: markdownLinkUrl(parts.url) ?? undefined,
          children: inlineParts(state, child, references, parts.from, parts.to),
        });
      else output.push({ text: text(state, child) });
    } else if (child.name === "Escape" || child.name === "Entity") {
      output.push({ text: decodeString(text(state, child)) });
    } else if (
      !["EmphasisMark", "StrikethroughMark", "CodeMark"].includes(child.name)
    )
      output.push({ text: text(state, child) });
    position = child.to;
  }
  if (position < to) output.push({ text: state.doc.sliceString(position, to) });
  return output;
}
function appendInline(parent: HTMLElement, parts: InlinePart[]) {
  for (const part of parts) {
    if (!part.tag || (part.tag === "a" && !part.href)) {
      if (part.children) appendInline(parent, part.children);
      else parent.append(parent.ownerDocument.createTextNode(part.text));
      continue;
    }
    const element = parent.ownerDocument.createElement(part.tag);
    if (part.tag === "a" && part.href) {
      element.setAttribute("href", part.href);
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
    }
    if (part.children) appendInline(element, part.children);
    else element.textContent = part.text;
    parent.append(element);
  }
}
class MarkdownTable extends WidgetType {
  readonly renderKey: string;
  constructor(
    readonly source: string,
    readonly rows: Cell[][],
    readonly readOnly: boolean,
    readonly alignments: ("left" | "center" | "right")[],
  ) {
    super();
    this.renderKey = JSON.stringify(
      rows.map((row) => row.map((cell) => cell.parts)),
    );
  }
  eq(other: MarkdownTable) {
    return (
      this.source === other.source &&
      this.readOnly === other.readOnly &&
      this.renderKey === other.renderKey
    );
  }
  get estimatedHeight() {
    return this.rows.length * 36 + 12;
  }
  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument;
    const wrapper = document.createElement("div");
    wrapper.className = "wa-md-table-wrap";
    if (!this.readOnly) wrapper.tabIndex = 0;
    wrapper.setAttribute(
      "aria-label",
      this.readOnly ? "Markdown 표" : "Markdown 표 · Enter로 원문 보기",
    );
    const table = document.createElement("table");
    table.className = "wa-md-table";
    table.setAttribute("aria-label", "Markdown 표");
    const head = document.createElement("thead"),
      body = document.createElement("tbody");
    this.rows.forEach((row, index) => {
      const tr = document.createElement("tr");
      row.forEach((cell, column) => {
        const element = document.createElement(index ? "td" : "th");
        element.style.textAlign = this.alignments[column] ?? "left";
        if (!index) element.setAttribute("scope", "col");
        appendInline(element, cell.parts);
        tr.append(element);
      });
      (index ? body : head).append(tr);
    });
    table.append(head, body);
    wrapper.append(table);
    const edit = () =>
      reveal(view, Math.min(view.state.doc.length, view.posAtDOM(wrapper) + 1));
    if (!this.readOnly)
      wrapper.addEventListener("pointerdown", (event) => {
        if ((event.target as Element).closest("a")) return;
        event.preventDefault();
        event.stopPropagation();
        edit();
      });
    if (!this.readOnly)
      wrapper.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          edit();
        }
      });
    wrapper.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    });
    return wrapper;
  }
}

function buildDecorations(
  state: EditorState,
  options: MarkdownLiveOptions,
  focused = false,
) {
  const references = referenceDefinitions(state);
  const ranges: Range<Decoration>[] = [],
    atomic: Range<Decoration>[] = [];
  const hide = (
    from: number,
    to: number,
    kind: string,
    widget?: WidgetType,
    block = false,
  ) => {
    if (to <= from) return;
    const value = Decoration.replace({
      widget,
      block,
      inclusive: false,
      markdownKind: kind,
    });
    ranges.push(value.range(from, to));
    atomic.push(value.range(from, to));
  };
  const mark = (
    from: number,
    to: number,
    className: string,
    tagName?: string,
    attributes?: Record<string, string>,
  ) => {
    if (to > from)
      ranges.push(
        Decoration.mark({ class: className, tagName, attributes }).range(
          from,
          to,
        ),
      );
  };
  const line = (
    position: number,
    className: string,
    attributes?: Record<string, string>,
  ) =>
    ranges.push(
      Decoration.line({ class: className, attributes }).range(
        state.doc.lineAt(position).from,
      ),
    );
  syntaxTree(state).iterate({
    enter(ref) {
      const node = ref.node,
        name = node.name;
      if (name === "Table") {
        if (!selected(state, node.from, node.to, focused)) {
          const rows = children(node)
            .filter(
              (row) => row.name === "TableHeader" || row.name === "TableRow",
            )
            .map((row) =>
              children(row)
                .filter((cell) => cell.name === "TableCell")
                .map((cell) => ({
                  from: cell.from,
                  text: text(state, cell),
                  parts: inlineParts(state, cell, references),
                })),
            );
          const delimiter = children(node).find(
            (child) => child.name === "TableDelimiter",
          );
          const alignments = (delimiter ? text(state, delimiter) : "")
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((value): "left" | "center" | "right" => {
              const cell = value.trim();
              return cell.startsWith(":") && cell.endsWith(":")
                ? "center"
                : cell.endsWith(":")
                  ? "right"
                  : "left";
            });
          hide(
            node.from,
            node.to,
            "table",
            new MarkdownTable(
              text(state, node),
              rows,
              state.readOnly,
              alignments,
            ),
            true,
          );
        }
        return false;
      }
      if (name === "Image") {
        if (!selected(state, node.from, node.to, focused)) {
          const parts = linkParts(state, node, references);
          if (parts)
            hide(
              node.from,
              node.to,
              "image",
              new MarkdownImage(
                parts.url,
                decodeString(state.doc.sliceString(parts.from, parts.to)),
                options,
                state.readOnly,
              ),
            );
        }
        return false;
      }
      if (name === "Link" || name === "Autolink") {
        if (selected(state, node.from, node.to, focused)) return false;
        const parts =
          name === "Link"
            ? linkParts(state, node, references)
            : (() => {
                const url = children(node).find(
                  (child) => child.name === "URL",
                );
                return url
                  ? { from: url.from, to: url.to, url: text(state, url) }
                  : null;
              })();
        if (parts) {
          const href = markdownLinkUrl(parts.url);
          mark(
            parts.from,
            parts.to,
            href ? "wa-md-link" : "wa-md-unsafe-link",
            href ? "a" : "span",
            href
              ? { href, target: "_blank", rel: "noopener noreferrer" }
              : undefined,
          );
          hide(node.from, parts.from, "link-marker");
          hide(parts.to, node.to, "link-marker");
          // The label may itself contain strong/emphasis nodes. URL punctuation
          // must not be separately interpreted as visible Markdown.
          return true;
        }
        return false;
      }
      if (name === "LinkReference") {
        if (!selected(state, node.from, node.to, focused))
          hide(node.from, node.to, "link-reference", undefined, true);
        return false;
      }
      if (name === "Escape")
        hide(
          node.from,
          node.to,
          "escape-marker",
          new LiteralText(decodeString(text(state, node)), "wa-md-escape"),
        );
      if (name === "Entity" && !selected(state, node.from, node.to, focused))
        hide(
          node.from,
          node.to,
          "entity",
          new LiteralText(decodeString(text(state, node))),
        );
      if (
        name === "HorizontalRule" &&
        !selected(state, node.from, node.to, focused)
      )
        hide(
          node.from,
          node.to,
          "horizontal-rule",
          new MarkdownRule(state.readOnly),
          true,
        );
      const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
      if (heading)
        line(node.from, `wa-md-heading wa-md-h${heading[1]}`, {
          role: "heading",
          "aria-level": heading[1],
        });
      if (name === "HeaderMark") {
        const end =
          state.doc.sliceString(node.to, node.to + 1) === " "
            ? node.to + 1
            : node.to;
        hide(node.from, end, "heading-marker");
      }
      if (name === "StrongEmphasis")
        mark(node.from, node.to, "wa-md-strong", "strong");
      if (name === "Emphasis") mark(node.from, node.to, "wa-md-em", "em");
      if (name === "Strikethrough")
        mark(node.from, node.to, "wa-md-strike", "del");
      if (name === "InlineCode")
        mark(node.from, node.to, "wa-md-inline-code", "code");
      if (["EmphasisMark", "StrikethroughMark"].includes(name))
        hide(node.from, node.to, "inline-marker");
      if (name === "CodeMark") hide(node.from, node.to, "code-marker");
      if (name === "CodeInfo") mark(node.from, node.to, "wa-md-code-language");
      if (name === "FencedCode" || name === "CodeBlock") {
        for (
          let number = state.doc.lineAt(node.from).number;
          number <= state.doc.lineAt(node.to).number;
          number++
        )
          line(state.doc.line(number).from, "wa-md-code-line");
      }
      if (name === "QuoteMark") {
        line(node.from, "wa-md-quote");
        hide(
          node.from,
          state.doc.sliceString(node.to, node.to + 1) === " "
            ? node.to + 1
            : node.to,
          "quote-marker",
        );
      }
      if (name === "ListItem")
        line(node.from, "wa-md-list", { role: "listitem" });
      if (name === "ListMark") {
        const item = node.parent;
        const task =
          item && children(item).some((child) => child.name === "Task");
        let label = "•";
        if (item?.parent?.name === "OrderedList") {
          const items = children(item.parent).filter(
            (child) => child.name === "ListItem",
          );
          const first = items[0]?.getChild("ListMark");
          label =
            String(
              Number.parseInt(first ? text(state, first) : "1", 10) +
                items.findIndex((child) => child.from === item.from),
            ) + ".";
        }
        hide(
          node.from,
          state.doc.sliceString(node.to, node.to + 1) === " "
            ? node.to + 1
            : node.to,
          "list-marker",
          task ? undefined : new ListMarker(label),
        );
      }
      if (name === "TaskMarker")
        hide(
          node.from,
          node.to,
          "task-marker",
          new TaskCheckbox(
            text(state, node).toLowerCase() === "[x]",
            state.readOnly,
            options,
          ),
        );
    },
  });
  return {
    decorations: Decoration.set(ranges, true),
    atomic: Decoration.set(atomic, true),
    composing: false,
    focused,
    tree: syntaxTree(state),
  };
}

const theme = EditorView.baseTheme({
  ".wa-md-rule-wrap": { padding: "10px 0" },
  ".wa-md-rule": {
    border: "none",
    borderTop: "1px solid var(--line)",
    margin: "0",
  },
  ".wa-md-heading": {
    fontWeight: "700",
    lineHeight: "1.35",
    paddingTop: ".25em",
    paddingBottom: ".15em",
  },
  ".wa-md-h1": { fontSize: "1.8em" },
  ".wa-md-h2": { fontSize: "1.5em" },
  ".wa-md-h3": { fontSize: "1.3em" },
  ".wa-md-h4": { fontSize: "1.15em" },
  ".wa-md-h5, .wa-md-h6": { fontSize: "1em" },
  ".wa-md-strong": { fontWeight: "700" },
  ".wa-md-em": { fontStyle: "italic" },
  ".wa-md-strike": { textDecoration: "line-through" },
  ".wa-md-inline-code": {
    fontFamily: "ui-monospace, monospace",
    fontSize: ".9em",
    backgroundColor: "var(--surface)",
    borderRadius: "var(--radius)",
    padding: "1px 3px",
  },
  ".wa-md-code-line": {
    fontFamily: "ui-monospace, monospace",
    fontSize: ".9em",
    backgroundColor: "var(--surface)",
    paddingLeft: "10px",
    paddingRight: "10px",
    lineHeight: "1.55",
  },
  ".wa-md-code-language": { color: "var(--muted)", fontSize: ".85em" },
  ".wa-md-quote": {
    borderLeft: "3px solid var(--line)",
    color: "var(--muted)",
    paddingLeft: "12px",
  },
  ".wa-md-list": { lineHeight: "1.6" },
  ".wa-md-list-marker": {
    display: "inline-block",
    minWidth: "1.35em",
    color: "var(--muted)",
    userSelect: "none",
  },
  ".wa-md-task": {
    margin: "0 7px 0 0",
    verticalAlign: "middle",
    accentColor: "var(--accent)",
    cursor: "pointer",
  },
  ".wa-md-link": {
    color: "var(--accent)",
    textDecoration: "underline",
    cursor: "pointer",
  },
  ".wa-md-unsafe-link": {
    textDecoration: "underline dotted",
    color: "var(--muted)",
  },
  ".wa-md-image": {
    display: "inline-block",
    maxWidth: "100%",
    verticalAlign: "top",
    cursor: "text",
  },
  ".wa-md-image img": {
    display: "block",
    maxWidth: "100%",
    maxHeight: "320px",
    objectFit: "contain",
  },
  ".wa-md-image-status": { fontSize: ".85em", color: "var(--muted)" },
  ".wa-md-table-wrap": {
    maxWidth: "100%",
    margin: "6px 0",
    border: "1px solid var(--line)",
    borderRadius: "var(--radius)",
  },
  ".wa-md-table": {
    borderCollapse: "collapse",
    width: "100%",
    fontSize: ".92em",
    lineHeight: "1.5",
  },
  ".wa-md-table th, .wa-md-table td": {
    padding: "7px 10px",
    border: "1px solid var(--line)",
    minWidth: "80px",
    maxWidth: "360px",
    overflowWrap: "anywhere",
    textAlign: "left",
  },
  ".wa-md-table th": {
    backgroundColor: "var(--surface)",
    fontWeight: "700",
    position: "sticky",
    top: "0",
  },
});

/** Source-preserving live Markdown. Pass the existing yCollab/UndoManager separately. */
export function markdownLive(options: MarkdownLiveOptions = {}): Extension {
  const fencedParser = markdown({
    base: markdownLanguage,
    codeLanguages: fencedCodeLanguages,
  }).language.parser;
  let openedAnchor: Element | null = null;
  const linkGesture = (
    event: MouseEvent,
    view: EditorView,
    phase: "pointer" | "mouse" | "click",
  ) => {
    const anchor = (event.target as Element).closest?.("a.wa-md-link");
    if (!anchor) return false;
    if (!(event.ctrlKey || event.metaKey || view.state.readOnly)) {
      if (phase === "click") event.preventDefault();
      return phase === "click";
    }
    event.preventDefault();
    event.stopPropagation();
    const href = markdownLinkUrl(anchor.getAttribute("href") ?? "");
    if (
      href &&
      (phase === "pointer" ||
        openedAnchor !== anchor ||
        (phase === "click" && event.detail === 0))
    )
      view.dom.ownerDocument.defaultView?.open(
        href,
        "_blank",
        "noopener,noreferrer",
      );
    openedAnchor = phase === "click" ? null : anchor;
    return true;
  };
  const field = StateField.define<ReturnType<typeof buildDecorations>>({
    create: (state) => buildDecorations(state, options),
    update(value, transaction) {
      let composing = value.composing;
      let focused = value.focused;
      for (const effect of transaction.effects) {
        if (effect.is(markdownComposition)) composing = effect.value;
        if (effect.is(markdownFocus)) focused = effect.value;
      }
      if (composing)
        return {
          ...value,
          composing,
          focused,
          decorations: value.decorations.map(transaction.changes),
          atomic: value.atomic.map(transaction.changes),
        };
      if (
        value.composing ||
        value.focused !== focused ||
        transaction.docChanged ||
        transaction.selection ||
        transaction.reconfigured ||
        syntaxTree(transaction.state) !== value.tree
      )
        return buildDecorations(transaction.state, options, focused);
      return value;
    },
    provide: (self) =>
      EditorView.decorations.from(self, (value) => value.decorations),
  });
  const composition = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      disposed = false;
      constructor(readonly view: EditorView) {}
      begin() {
        clearTimeout(this.timer);
        this.view.dispatch({ effects: markdownComposition.of(true) });
      }
      end() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (this.disposed) return;
          if (this.view.composing) this.end();
          else this.view.dispatch({ effects: markdownComposition.of(false) });
        }, 20);
      }
      focusChanged() {
        queueMicrotask(() => {
          if (
            !this.disposed &&
            this.view.state.field(field).focused !== this.view.hasFocus
          )
            this.view.dispatch({
              effects: markdownFocus.of(this.view.hasFocus),
            });
        });
      }
      destroy() {
        this.disposed = true;
        clearTimeout(this.timer);
      }
    },
    {
      eventHandlers: {
        compositionstart() {
          this.begin();
          return false;
        },
        compositionend() {
          this.end();
          return false;
        },
        focus() {
          this.focusChanged();
          return false;
        },
        blur() {
          this.focusChanged();
          if (this.view.state.field(field).composing) this.end();
          return false;
        },
      },
    },
  );
  return [
    // Keep CRLF's CR as a source character; CM/Y.Text offsets must agree.
    EditorState.lineSeparator.of("\n"),
    markdown({
      base: markdownLanguage,
      codeLanguages: fencedCodeLanguages,
      completeHTMLTags: false,
      pasteURLAsLink: false,
      extensions: {
        wrap(inner, input, _fragments, ranges) {
          // The official table grammar expects LF line content. Its public
          // ranges API skips CRLF's CR and injects that gap back into the tree,
          // preserving every original CM/Y.Text position (including Unicode).
          // Keep isolated CR characters literal and leave the LF fast path's
          // incremental fragments intact. Reparse CRLF with the same official
          // GFM base; markdown() applies its code/HTML wrapper afterwards.
          const parseRanges: { from: number; to: number }[] = [];
          let changed = false;
          for (const range of ranges) {
            let from = range.from;
            for (const match of input
              .read(range.from, range.to)
              .matchAll(/\r(?=\n)/g)) {
              const at = range.from + match.index;
              if (from < at) parseRanges.push({ from, to: at });
              from = at + 1;
              changed = true;
            }
            if (from < range.to) parseRanges.push({ from, to: range.to });
          }
          return changed
            ? fencedParser.startParse(input, [], parseRanges)
            : inner;
        },
      },
    }),
    Prec.highest(
      keymap.of([
        {
          key: "Backspace",
          run: (view) => deleteMarkdownBoundary(view, "backward"),
        },
        {
          key: "Delete",
          run: (view) => deleteMarkdownBoundary(view, "forward"),
        },
        { key: "Enter", run: splitMarkdownBoundary },
        { key: "Shift-Enter", run: splitMarkdownBoundary },
      ]),
    ),
    field,
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    composition,
    Prec.highest(
      EditorView.domEventHandlers({
        pointerdown: (event, view) => linkGesture(event, view, "pointer"),
        mousedown: (event, view) => linkGesture(event, view, "mouse"),
        click: (event, view) => linkGesture(event, view, "click"),
        keydown(event, view) {
          if (event.key !== "Enter") return false;
          const anchor = (event.target as Element).closest?.("a.wa-md-link");
          const href =
            anchor && markdownLinkUrl(anchor.getAttribute("href") ?? "");
          if (!href) return false;
          event.preventDefault();
          event.stopPropagation();
          view.dom.ownerDocument.defaultView?.open(
            href,
            "_blank",
            "noopener,noreferrer",
          );
          return true;
        },
      }),
    ),
    theme,
  ];
}
