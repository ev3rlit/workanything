import {
  autocompletion,
  closeCompletion,
  completionStatus,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView, tooltips } from "@codemirror/view";

const commands = [
  { label: "제목 1", keywords: "heading h1", insert: "# " },
  { label: "제목 2", keywords: "heading h2", insert: "## " },
  { label: "제목 3", keywords: "heading h3", insert: "### " },
  { label: "글머리 목록", keywords: "bullet list 목록", insert: "- " },
  { label: "번호 목록", keywords: "ordered numbered list", insert: "1. " },
  {
    label: "체크 목록",
    keywords: "todo task checklist 할일",
    insert: "- [ ] ",
  },
  { label: "인용", keywords: "quote", insert: "> " },
  {
    label: "코드 블록",
    keywords: "code block",
    insert: "```\n\n```",
    cursor: 4,
  },
  { label: "구분선", keywords: "divider rule", insert: "---\n\n" },
  {
    label: "표",
    keywords: "table",
    insert: "| 제목 | 제목 |\n| --- | --- |\n|  |  |",
    cursor: 2,
    length: 2,
  },
  {
    label: "이미지",
    keywords: "image picture",
    insert: "![이미지 설명](https://)",
    cursor: 10,
    length: 8,
  },
  {
    label: "링크",
    keywords: "link url",
    insert: "[링크 텍스트](https://)",
    cursor: 9,
    length: 8,
  },
  {
    label: "굵게",
    keywords: "bold",
    insert: "**굵은 글씨**",
    cursor: 2,
    length: 5,
  },
  {
    label: "기울임",
    keywords: "italic",
    insert: "*기울임*",
    cursor: 1,
    length: 3,
  },
  {
    label: "원문 보기",
    keywords: "raw markdown source",
    insert: "",
    raw: true,
  },
] as const;

export type MarkdownSlashCommand = (typeof commands)[number];

/** Only an otherwise empty line is a command. URLs, paths and code stay literal. */
export function markdownSlashContext(state: EditorState) {
  const range = state.selection.main;
  if (!range.empty || state.selection.ranges.length !== 1 || state.readOnly)
    return null;
  const line = state.doc.lineAt(range.head);
  const match = /^([ \t]*)\/([^/\r\n]*)$/.exec(
    state.sliceDoc(line.from, range.head),
  );
  if (!match || state.sliceDoc(range.head, line.to).trim()) return null;
  for (
    let node = syntaxTree(state).resolveInner(range.head, -1);
    node;
    node = node.parent!
  ) {
    if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock)$/.test(node.name))
      return null;
  }
  return {
    from: line.from + match[1].length,
    to: range.head,
    query: match[2].toLocaleLowerCase(),
  };
}

export function markdownSlashCommands(query: string) {
  const search = query.toLocaleLowerCase();
  return commands.filter((command) =>
    `${command.label} ${command.keywords}`.toLocaleLowerCase().includes(search),
  );
}

/** Replace the trigger and insert its block in one shared-text/undo transaction. */
export function applyMarkdownSlash(
  view: EditorView,
  command: MarkdownSlashCommand,
) {
  const context = markdownSlashContext(view.state);
  if (!context || view.composing || !view.state.facet(EditorView.editable))
    return false;
  const separator = view.state.lineBreak;
  const insert = command.insert.replaceAll("\n", separator);
  const cursor = "cursor" in command ? command.cursor : command.insert.length;
  // CodeMirror positions count every line break as one, even with CRLF output.
  const from = context.from + cursor;
  view.dispatch({
    changes: { from: context.from, to: context.to, insert },
    selection: EditorSelection.range(
      from,
      from + ("length" in command ? command.length : 0),
    ),
    annotations: isolateHistory.of("full"),
    userEvent: "input.markdown.slash",
    scrollIntoView: true,
  });
  return true;
}

export function markdownSlash(options: {
  editable: () => boolean;
  isolate: () => void;
  onRaw: () => void;
  overlay?: HTMLElement | null;
}) {
  return [
    // A body parent escapes the canvas object's overflow and transformed viewport.
    tooltips({ parent: options.overlay ?? document.body }),
    EditorView.contentAttributes.of((view) => ({
      "data-editor-escape": completionStatus(view.state) ? "menu" : "",
    })),
    autocompletion({
      activateOnTypingDelay: 0,
      interactionDelay: 0,
      icons: false,
      tooltipClass: () => "wa-markdown-slash",
      override: [
        (context) => {
          if (!options.editable() || context.view?.composing) return null;
          const trigger = markdownSlashContext(context.state);
          if (!trigger) return null;
          return {
            from: trigger.from,
            filter: false,
            options: markdownSlashCommands(trigger.query).map((command) => ({
              label: command.label,
              apply: (view: EditorView) => {
                if (!options.editable()) return;
                options.isolate();
                const applied = applyMarkdownSlash(view, command);
                options.isolate();
                closeCompletion(view);
                if (applied && "raw" in command) options.onRaw();
              },
            })),
          };
        },
      ],
    }),
  ];
}
