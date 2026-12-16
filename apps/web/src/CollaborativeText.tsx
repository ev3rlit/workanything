import { isStoredAsset, readAsset } from "./assetSource";
import { safeUrl } from "./safeUrl";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { createPortal } from "react-dom";
import { EditorView, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  codeHighlight,
  codeHighlightStyle,
  fencedCodeLanguages,
  embeddedCodeHighlightStyle,
} from "./codeHighlight";
import { markdownLive } from "./markdownLive";
import { markdown as markdownLanguage } from "@codemirror/lang-markdown";
import type { MarkdownLiveOptions } from "./markdownLive";
import {
  applyMarkdownAction,
  markdownFormattingKeymap,
} from "./markdownCommands";
import { MarkdownToolbar } from "./MarkdownToolbar";
import { markdownSlash } from "./markdownSlash";
import "./markdown-editor.css";
import {
  yCollab,
  ySyncAnnotation,
  yUndoManagerKeymap,
} from "y-codemirror.next";
import type * as Y from "yjs";
import { objectFromMap, type DocumentSession } from "./document";
import { IDE_TEXT_LIMIT } from "./canvasIde";
import { ideTextEol, ideTextEolLabel, type IdeTextEol } from "./ideTextEol";
import "./ide-text-eol.css";
import { ideLanguageExtension } from "./ideLanguageClient";

export function CollaborativeText({
  session,
  objectId,
  code = false,
  markdown = false,
  readOnly = false,
  autoFocus = false,
  inheritFont = false,
  language,
  startLine = 1,
  label = "오브젝트 본문",
  reveal,
  ideViewId,
  localSource,
  markdownAccessory,
  markdownOverlay,
}: {
  session: DocumentSession;
  objectId: string;
  code?: boolean;
  markdown?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  inheritFont?: boolean;
  language?: string;
  startLine?: number;
  label?: string;
  reveal?: { line: number; column: number; requestId: number };
  ideViewId?: string;
  localSource?: {
    value: string;
    generation: number;
    onChange: (value: string) => void;
    resolveImage?: MarkdownLiveOptions["resolveImage"];
  };
  markdownAccessory?: ReactNode;
  /** Display menus in the same top layer as the expanded document. */
  markdownOverlay?: RefObject<HTMLElement | null>;
}) {
  const [raw, setRaw] = useState(false);
  const rawMode = useRef(raw);
  rawMode.current = raw;
  const [markdownTools, setMarkdownTools] = useState<{
    x: number;
    y: number;
    selection: boolean;
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const markdownMode = useRef(new Compartment());
  const local = useRef(localSource);
  local.current = localSource;
  const localSync = useRef(false);
  const localBacked = Boolean(localSource);
  const markdownExtensions = () =>
    raw
      ? [
          codeHighlightStyle,
          markdownLanguage({ codeLanguages: fencedCodeLanguages }),
          lineNumbers(),
        ]
      : [
          embeddedCodeHighlightStyle,
          markdownSlash({
            overlay: markdownOverlay?.current,
            editable: () => !readOnly && session.editable,
            isolate: () => {
              if (!localBacked) session.undoManager.stopCapturing();
            },
            onRaw: () => setRaw(true),
          }),
          markdownLive({
            isolateEdit: () => {
              if (!localBacked) session.undoManager.stopCapturing();
            },
            resolveImage: async (source, signal) => {
              if (local.current?.resolveImage)
                return local.current.resolveImage(source, signal);
              if (!isStoredAsset(source)) return safeUrl(source);
              const blob = await readAsset(source, session.auth.token, signal);
              return signal.aborted ? null : URL.createObjectURL(blob);
            },
            releaseImage: (url) => {
              if (url.startsWith("blob:")) URL.revokeObjectURL(url);
            },
          }),
        ];
  const ref = useRef<HTMLDivElement>(null);
  const [editError, setEditError] = useState("");
  const [eol, setEol] = useState<IdeTextEol>("none");
  const managedFile = session.objects.get(objectId)?.get("kind") === "ide-file";
  const initialAutoFocus = useRef(autoFocus);
  const editorRef = useRef<EditorView | null>(null),
    syntax = useRef(new Compartment());
  const syntaxExtensions = () => [
    lineNumbers({ formatNumber: (number) => String(number + startLine - 1) }),
    codeHighlight(language ?? "javascript"),
  ];
  useEffect(() => {
    const text = session.objects.get(objectId)?.get("text") as
      Y.Text | undefined;
    if ((!text && !localBacked) || !ref.current) return;
    setEditError("");
    if (managedFile && text) setEol(ideTextEol(text.toString()));
    const compositionOwner = Symbol("native-ime-editor");
    const measureTools = (view: EditorView) => {
      view.requestMeasure({
        key: toolbarRef,
        read: (current) => {
          if (
            !markdown ||
            (!current.hasFocus &&
              !toolbarRef.current?.contains(document.activeElement))
          )
            return null;
          const selection = !current.state.selection.main.empty;
          if (!selection && !rawMode.current && !markdownAccessory) return null;
          const bounds = current.dom.getBoundingClientRect();
          const cursor = selection
            ? current.coordsAtPos(current.state.selection.main.from)
            : null;
          return {
            x: Math.max(
              8,
              Math.min(
                cursor?.left ?? bounds.right - 80,
                window.innerWidth - 190,
              ),
            ),
            y: Math.max(
              8,
              Math.min(
                (cursor?.top ?? bounds.top + 44) - 40,
                window.innerHeight - 40,
              ),
            ),
            selection,
          };
        },
        write: (value) => setMarkdownTools(value),
      });
    };
    const editor = new EditorView({
      parent: ref.current,
      state: EditorState.create({
        doc: local.current?.value ?? text!.toString(),
        extensions: [
          ...(markdown ? [] : [codeHighlightStyle]),
          ...(managedFile && code && ideViewId
            ? [ideLanguageExtension(session, objectId, ideViewId)]
            : []),
          ...(managedFile
            ? [
                EditorState.transactionFilter.of((transaction) => {
                  // The Yjs document is authoritative for remote/undo updates. Filtering
                  // those would fork this view from its shared canonical text.
                  if (
                    !transaction.docChanged ||
                    transaction.annotation(ySyncAnnotation)
                  )
                    return transaction;
                  if (readOnly || !session.editable) {
                    setEditError(
                      "편집 권한이 없어 입력을 적용하지 않았습니다. 파일 원문은 유지됩니다.",
                    );
                    return [];
                  }
                  if (
                    new TextEncoder().encode(transaction.newDoc.toString())
                      .length > IDE_TEXT_LIMIT
                  ) {
                    setEditError(
                      transaction.isUserEvent("input.paste")
                        ? "붙여넣기를 적용하지 않았습니다. UTF-8 텍스트는 최대 1,000,000바이트입니다. 기존 파일과 클립보드 원문은 그대로 유지됩니다."
                        : "입력을 적용하지 않았습니다. UTF-8 텍스트는 최대 1,000,000바이트입니다. 기존 파일을 보존했으며, 본문을 한도 이내로 줄이면 편집을 계속할 수 있습니다.",
                    );
                    return [];
                  }
                  setEditError("");
                  return transaction;
                }),
              ]
            : []),
          ...(!markdown &&
          session.objects.get(objectId)?.get("kind") === "ide-file"
            ? [EditorState.lineSeparator.of("\n")]
            : []),
          ...(markdown
            ? [
                // Keep CRLF bytes as CR + LF so CM and canonical Y.Text share
                // UTF-16 offsets, including documents imported by the CLI.
                EditorState.lineSeparator.of(
                  local.current?.value.includes("\r\n") ? "\r\n" : "\n",
                ),
                keymap.of(
                  markdownFormattingKeymap.map((binding) => ({
                    ...binding,
                    run: (view: EditorView) => {
                      if (!session.editable) return false;
                      if (!localBacked) session.undoManager.stopCapturing();
                      const applied = binding.run?.(view) ?? false;
                      if (!localBacked) session.undoManager.stopCapturing();
                      return applied;
                    },
                  })),
                ),
                markdownMode.current.of(markdownExtensions()),
                EditorView.updateListener.of((update) => {
                  if (
                    update.docChanged ||
                    update.selectionSet ||
                    update.focusChanged ||
                    update.geometryChanged
                  )
                    measureTools(update.view);
                }),
              ]
            : []),
          ...(managedFile
            ? [
                EditorView.updateListener.of((update) => {
                  if (update.docChanged)
                    setEol(ideTextEol(update.state.doc.toString()));
                }),
              ]
            : []),
          keymap.of([
            ...(localBacked ? historyKeymap : yUndoManagerKeymap),
            ...defaultKeymap,
          ]),
          ...(localBacked
            ? [
                history(),
                EditorView.updateListener.of((update) => {
                  if (update.docChanged && !localSync.current)
                    local.current?.onChange(update.state.sliceDoc());
                }),
              ]
            : [
                yCollab(text!, session.awareness, {
                  undoManager: session.undoManager,
                }),
              ]),
          EditorView.lineWrapping,
          EditorView.editable.of(!readOnly),
          EditorState.readOnly.of(readOnly),
          EditorView.domEventHandlers({
            scroll: (_event, view) => {
              if (markdown) measureTools(view);
            },
            focus: () => {
              if (!readOnly) session.presence({ editing: objectId }, true);
            },
            blur: () => {
              session.endComposition(compositionOwner);
              session.presence({ editing: null }, true);
            },
            compositionstart: (_event, view) =>
              session.beginComposition(
                compositionOwner,
                () => view.composing && view.hasFocus,
              ),
            compositionupdate: (_event, view) =>
              session.beginComposition(
                compositionOwner,
                () => view.composing && view.hasFocus,
              ),
            compositionend: () => session.endComposition(compositionOwner),
            input: (event) => {
              // Native compositionend may precede the last insertText/input.
              // Delay remote DOM changes until this task and CM's observer settle.
              if (!(event as InputEvent).isComposing)
                session.endComposition(compositionOwner);
            },
          }),
          placeholder(markdown ? "/ 로 추가" : "내용을 입력하세요"),
          syntax.current.of(code ? syntaxExtensions() : []),
          EditorView.theme({
            "&": {
              fontSize: code ? "12px" : inheritFont ? "inherit" : "14px",
              backgroundColor: "transparent",
              height: "100%",
            },
            ".cm-content": {
              fontFamily: code ? "ui-monospace, monospace" : "inherit",
              padding: "12px",
              minHeight: "90px",
            },
            ".cm-scroller": { overflow: "auto", fontFamily: "inherit" },
            ".cm-focused": { outline: "none" },
            ".cm-gutters": {
              backgroundColor: "#f6f7f9",
              border: "none",
              color: "#606b7b",
            },
            ".cm-cursor": { borderLeftColor: "#2559d6" },
          }),
        ],
      }),
    });
    editor.contentDOM.setAttribute("aria-label", label);
    editorRef.current = editor;
    if (initialAutoFocus.current) editor.focus();
    return () => {
      if (editor.hasFocus) {
        editor.contentDOM.blur();
        session.presence({ editing: null }, true);
      }
      editor.destroy();
      session.endComposition(compositionOwner, true);
      editorRef.current = null;
      setMarkdownTools(null);
    };
  }, [
    session,
    objectId,
    code,
    markdown,
    readOnly,
    inheritFont,
    label,
    ideViewId,
    managedFile,
    localBacked,
    localSource?.generation,
  ]);
  useEffect(() => {
    const editor = editorRef.current;
    if (markdown && editor)
      editor.dispatch({
        effects: markdownMode.current.reconfigure(markdownExtensions()),
      });
  }, [raw, markdown, markdownOverlay]);
  useEffect(() => {
    const editor = editorRef.current;
    if (
      !editor ||
      !localSource ||
      editor.state.sliceDoc() === localSource.value
    )
      return;
    localSync.current = true;
    try {
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: localSource.value,
        },
      });
    } finally {
      localSync.current = false;
    }
  }, [localSource?.value]);
  useEffect(() => {
    editorRef.current?.dispatch({
      effects: syntax.current.reconfigure(code ? syntaxExtensions() : []),
    });
  }, [language, startLine, code]);
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !reveal) return;
    const line = editor.state.doc.line(
      Math.max(1, Math.min(reveal.line, editor.state.doc.lines)),
    );
    const anchor = Math.min(
      line.to,
      line.from + Math.max(0, reveal.column - 1),
    );
    editor.dispatch({
      selection: { anchor },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    editor.focus();
  }, [reveal, objectId]);
  const editor = (
    <div
      className="collaborative-text"
      ref={ref}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
  const errorNotice = editError ? (
    <p role="alert" className="field-error ide-text-input-error">
      {editError}
    </p>
  ) : null;
  const eolNotice = managedFile ? (
    <details className="ide-text-eol-policy" aria-label="파일 줄바꿈 정책">
      <summary>{ideTextEolLabel(eol)}</summary>
      <p>
        기존 CRLF·LF·CR 원문을 자동 변환하지 않습니다. 새 Enter는 LF이므로 CRLF
        원문과 섞일 수 있습니다.
      </p>
      <p>
        붙여넣기는 브라우저가 전달한 text/plain을 사용합니다. OS 클립보드의 원래
        바이트·인코딩까지 보장하지 않습니다. Backspace로 CRLF 경계의 줄을 합치면
        LF만 지워지고 CR이 남을 수 있습니다.
      </p>
    </details>
  ) : null;
  return markdown ? (
    <div
      className="markdown-editor"
      data-markdown-mode={raw ? "raw" : "wysiwyg"}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {markdownTools &&
        createPortal(
          <div
            ref={toolbarRef}
            className="markdown-floating-tools"
            style={{ left: markdownTools.x, top: markdownTools.y }}
            onPointerDown={(event) => event.stopPropagation()}
            onBlur={(event) => {
              if (
                !event.currentTarget.contains(event.relatedTarget) &&
                !editorRef.current?.hasFocus
              )
                setMarkdownTools(null);
            }}
          >
            <MarkdownToolbar
              raw={raw}
              readOnly={readOnly}
              formatting={markdownTools.selection}
              accessory={markdownAccessory}
              onToggleRaw={() => {
                if (!editorRef.current?.composing) setRaw((value) => !value);
              }}
              onAction={(action) => {
                const view = editorRef.current;
                const current = session.objects.get(objectId);
                if (
                  !view ||
                  view.state.readOnly ||
                  readOnly ||
                  !current ||
                  !session.editable ||
                  session.viewOnly
                )
                  return;
                const kind = current.get("kind");
                const data =
                  kind === "ade" ? objectFromMap(current).data : undefined;
                if (
                  data?.locked ||
                  (!["markdown", "ide-file"].includes(String(kind)) &&
                    (data?.ade as { tool?: string } | undefined)?.tool !==
                      "document")
                )
                  return;
                if (!localBacked) session.undoManager.stopCapturing();
                applyMarkdownAction(view, action);
                if (!localBacked) session.undoManager.stopCapturing();
                view.focus();
              }}
            />
          </div>,
          markdownOverlay?.current ?? document.body,
        )}
      {errorNotice}
      {eolNotice}
      {editor}
    </div>
  ) : (
    <>
      {errorNotice}
      {eolNotice}
      {editor}
    </>
  );
}
