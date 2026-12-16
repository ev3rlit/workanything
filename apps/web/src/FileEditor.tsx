import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { codeHighlight, codeHighlightStyle } from "./codeHighlight";

export function FileEditor({
  label = "연결 파일 본문",
  value,
  kind,
  readOnly,
  onChange,
  project,
  id,
  relative,
}: {
  label?: string;
  value: string;
  kind: string;
  readOnly: boolean;
  onChange: (text: string) => void;
  project: string;
  id: string;
  relative: string;
}) {
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<EditorView | null>(null),
    change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (!host.current) return;
    const eol = value.includes("\r\n") ? "\r\n" : "\n";
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorState.lineSeparator.of(eol),
          EditorView.lineWrapping,
          EditorView.editable.of(!readOnly),
          EditorState.readOnly.of(readOnly),
          EditorView.contentAttributes.of({ "aria-label": label }),
          codeHighlightStyle,
          ...[lineNumbers(), codeHighlight(relative)],
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !syncing.current)
              change.current(update.state.sliceDoc());
          }),
        ],
      }),
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = null;
    };
  }, [kind, readOnly, project, id, relative, label]);
  const syncing = useRef(false);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.sliceDoc() !== value) {
      syncing.current = true;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      });
      syncing.current = false;
    }
  }, [value]);
  return <div className="linked-file-editor" ref={host} />;
}
