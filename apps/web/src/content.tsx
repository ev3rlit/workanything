import { ActiveEditorSurface } from "./EditorActivity";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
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
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FileCode,
  ImageOff,
  Puzzle,
} from "lucide-react";
import type { CanvasObject, DocumentSession } from "./document";
import { isDesignObject } from "./design";
import { isStoredAsset, readAsset } from "./assetSource";
import { DATA_KINDS } from "./dataObjects";
import { IDE_TEXT_LIMIT } from "./canvasIde";
import { ideTextEol, ideTextEolLabel, type IdeTextEol } from "./ideTextEol";
import "./ide-text-eol.css";
import { ideLanguageExtension } from "./ideLanguageClient";
import { codeReference } from "./objectViews";
import "./object-views.css";
import ImageViewport from "./ImageViewport";
import { useAssetSource } from "./useAssetSource";
import { isImageDataUrl } from "./imageInput";
const DataObjects = lazy(() => import("./DataObjectView"));
const DesignSystemObject = lazy(() => import("./DesignSystemObject"));
const UiDesignObject = lazy(() => import("./UiDesignObject"));
const HtmlSurface = lazy(() =>
  import("./HtmlObject").then((module) => ({ default: module.HtmlSurface })),
);
const CanvasIdeContent = lazy(() =>
  import("./CanvasIdePanel").then((module) => ({
    default: module.CanvasIdeContent,
  })),
);
const ProgressiveContent = lazy(() =>
  import("./ProgressivePanel").then((module) => ({
    default: module.ProgressiveContent,
  })),
);
const ShaderContent = lazy(() =>
  import("./ShaderPanel").then((module) => ({ default: module.ShaderContent })),
);
const ScriptContent = lazy(() =>
  import("./ScriptPanel").then((module) => ({ default: module.ScriptContent })),
);
const BrowserContent = lazy(() =>
  import("./BrowserPanel").then((module) => ({
    default: module.BrowserContent,
  })),
);
const NativeWindowContent = lazy(() =>
  import("./NativeWindowPanel").then((module) => ({
    default: module.NativeWindowContent,
  })),
);
const DesignContent = lazy(() => import("./DesignContent"));
const ExtensionView = lazy(() =>
  import("./ExtensionView").then((module) => ({
    default: module.ExtensionView,
  })),
);
const RuntimeContent = lazy(() =>
  import("./RuntimePanel").then((module) => ({
    default: module.RuntimeContent,
  })),
);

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
  }, [raw, markdown]);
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
                if (
                  !view ||
                  !session.editable ||
                  !["markdown", "ide-file"].includes(
                    String(session.objects.get(objectId)?.get("kind")),
                  )
                )
                  return;
                if (!localBacked) session.undoManager.stopCapturing();
                applyMarkdownAction(view, action);
                if (!localBacked) session.undoManager.stopCapturing();
                view.focus();
              }}
            />
          </div>,
          document.body,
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

export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  if (/^personal-asset:[\da-f-]{36}$/i.test(value)) return value;
  try {
    const url = new URL(value, location.origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function Mermaid({ text }: { text: string }) {
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const readingView = useRef<HTMLDivElement>(null);
  const readingToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (reading) readingView.current?.focus({ preventScroll: true });
  }, [reading]);
  const diagramSize = useMemo(() => {
    if (!svg) return undefined;
    const root = new DOMParser().parseFromString(
      svg,
      "image/svg+xml",
    ).documentElement;
    const [, , width, height] = (root.getAttribute("viewBox") ?? "")
      .trim()
      .split(/\s+/)
      .map(Number);
    return Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
      ? { width, height }
      : undefined;
  }, [svg]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void import("mermaid").then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "neutral",
          suppressErrorRendering: true,
        });
        try {
          const result = await mermaid.render(
            `mermaid-${crypto.randomUUID()}`,
            text,
          );
          if (active) {
            setSvg(result.svg);
            setError("");
          }
        } catch (err) {
          if (active) {
            setSvg("");
            setError(
              err instanceof Error
                ? err.message.split("\n")[0]
                : "문법을 확인해 주세요",
            );
          }
        }
      });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text]);
  return error ? (
    <div className="object-error">
      <AlertCircle size={18} />
      <span>
        Mermaid 구문 오류
        <br />
        {error}
      </span>
    </div>
  ) : (
    <div className="mermaid-object">
      <div
        ref={readingView}
        className={`mermaid-view${reading ? " mermaid-reading" : ""}`}
        role="region"
        aria-label="Mermaid 확대 읽기"
        tabIndex={reading ? 0 : -1}
        onPointerDown={(event) => {
          if (reading) event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (!reading) return;
          if (
            [
              "ArrowLeft",
              "ArrowRight",
              "ArrowUp",
              "ArrowDown",
              "Home",
              "End",
              "PageUp",
              "PageDown",
              " ",
            ].includes(event.key)
          )
            event.stopPropagation();
          if (event.key === "Escape") {
            event.stopPropagation();
            setReading(false);
            readingToggle.current?.focus();
          }
        }}
      >
        <div
          className="mermaid-diagram"
          style={reading ? diagramSize : undefined}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      {svg && diagramSize ? (
        <button
          ref={readingToggle}
          className="mermaid-read-toggle"
          aria-pressed={reading}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setReading((value) => !value)}
        >
          {reading ? "전체 보기" : "원래 크기로 읽기"}
        </button>
      ) : null}
    </div>
  );
}

export function Media({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const [failed, setFailed] = useState(false);
  const url =
    object.kind === "image" && isImageDataUrl(object.data.url)
      ? object.data.url
      : safeUrl(object.data.url);
  const { source, error, loading, retry, attempt } = useAssetSource(
    url,
    session.auth.token,
    session.auth.projectSession ?? null,
    object.kind === "image",
  );
  useEffect(() => setFailed(false), [url, attempt]);
  if (!url || failed || error)
    return (
      <div className="object-error" role={url ? "alert" : undefined}>
        <ImageOff size={24} />
        <span>
          {url
            ? error ||
              "원본에 접근할 수 없습니다. 이미지 파일 형식과 접근 권한을 확인하세요."
            : "오른쪽 속성에서 URL을 입력하세요"}
        </span>
        {url ? <button onClick={retry}>이미지 다시 불러오기</button> : null}
        {source ? (
          <a
            href={source}
            target={!isStoredAsset(url ?? "") ? "_blank" : undefined}
            rel="noreferrer"
            download={isStoredAsset(url ?? "") ? object.title : undefined}
          >
            {isStoredAsset(url ?? "") ? "원본 파일 저장" : "원본 열기"}{" "}
            <ExternalLink size={12} />
          </a>
        ) : null}
      </div>
    );
  if (loading || !source) return <p role="status">이미지를 불러오는 중…</p>;
  return object.kind === "video" ? (
    <video
      key={attempt}
      src={source ?? undefined}
      controls
      preload="metadata"
      onError={() => setFailed(true)}
      onPointerDown={(e) => e.stopPropagation()}
    />
  ) : (
    <ImageViewport
      key={`${url}:${attempt}`}
      object={object}
      session={session}
      source={source}
      onError={() => setFailed(true)}
    />
  );
}

function CodeSource({
  object,
  session,
  editing,
  readOnly,
}: {
  object: CanvasObject;
  session: DocumentSession;
  editing: boolean;
  readOnly: boolean;
}) {
  const reference = codeReference(object),
    [copied, setCopied] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setCopied(false);
    setError("");
  }, [object.text]);
  return (
    <div className="code-source-body">
      <div className="code-source-header">
        <div className="code-source-caption" aria-label="코드 소스 참조">
          {reference.language}{" "}
          {reference.repository ? `· ${reference.repository}` : ""}{" "}
          {reference.file
            ? `· ${reference.file}:${reference.startLine}–${reference.endLine}`
            : ""}
        </div>
        <button
          type="button"
          aria-label="코드 복사"
          title="코드 본문 복사"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(object.text);
              setCopied(true);
              setError("");
            } catch {
              setError(
                "클립보드에 접근할 수 없습니다. 편집기에서 코드를 선택해 복사하세요.",
              );
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "복사됨" : "복사"}
        </button>
      </div>
      {error ? (
        <p className="fine-print" role="alert">
          {error}
        </p>
      ) : null}
      {editing ? (
        <CollaborativeText
          session={session}
          objectId={object.id}
          code
          language={reference.language}
          startLine={reference.startLine}
          readOnly={readOnly}
          autoFocus
        />
      ) : (
        <div className="text-preview code-preview">
          {object.text || "두 번 클릭해 코드 편집"}
        </div>
      )}
    </div>
  );
}

export type PluginField = {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "color";
};
export type PluginType = {
  kind: string;
  title: string;
  fields: PluginField[];
  defaults?: Record<string, unknown>;
  pluginId?: string;
  pluginVersion?: string;
  schemaVersion?: number;
  recommended?: boolean;
};
export type Plugin = {
  id: string;
  version: string;
  title: string;
  objectTypes: PluginType[];
};

export const ObjectContent = memo(function ObjectContent({
  object,
  session,
  editing,
  readOnly,
  viewOnly = session.viewOnly,
  plugin,
  selectedIds = [],
  onSelectObject,
  interactionActive = true,
}: {
  object: CanvasObject;
  session: DocumentSession;
  editing: boolean;
  readOnly: boolean;
  viewOnly?: boolean;
  plugin?: PluginType;
  selectedIds?: string[];
  onSelectObject?: () => void;
  interactionActive?: boolean;
}) {
  if (object.data.localFileId)
    return (
      <div className="object-error">
        로컬 연결 파일은 원본 프로젝트의 캔버스에서 확인하세요.
      </div>
    );
  if (object.kind === "design-system")
    return (
      <Suspense
        fallback={<div className="object-error">디자인 시스템 준비 중…</div>}
      >
        <DesignSystemObject object={object} />
      </Suspense>
    );
  if (object.kind === "html")
    return (
      <Suspense fallback={null}>
        <HtmlSurface session={session} object={object} />
      </Suspense>
    );
  if (["ide-project", "ide-view"].includes(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">프로젝트 파일 준비 중…</div>}
      >
        <CanvasIdeContent object={object} session={session} />
      </Suspense>
    );
  if (object.kind === "ui-design")
    return (
      <Suspense fallback={<div role="status">UI 시안 준비 중…</div>}>
        <UiDesignObject
          object={object}
          session={session}
          selected={interactionActive && selectedIds.includes(object.id)}
          onSelectObject={onSelectObject ?? (() => {})}
        />
      </Suspense>
    );
  if (object.kind === "ui-screen")
    return (
      <Suspense fallback={<div className="object-error">UI 화면 준비 중…</div>}>
        <ProgressiveContent
          object={object}
          session={session}
          selected={selectedIds.includes(object.id)}
          onSelectObject={onSelectObject}
        />
      </Suspense>
    );
  if (object.kind === "shader")
    return (
      <Suspense fallback={<div className="object-error">Shader 준비 중…</div>}>
        <ActiveEditorSurface>
          <ShaderContent object={object} session={session} />
        </ActiveEditorSurface>
      </Suspense>
    );
  if (object.kind === "script")
    return (
      <Suspense fallback={<div className="object-error">Script 준비 중…</div>}>
        <ScriptContent object={object} />
      </Suspense>
    );
  if (object.kind.startsWith("plugin:"))
    return (
      <Suspense
        fallback={<div className="object-error">확장을 확인하는 중…</div>}
      >
        <ExtensionView object={object} session={session} />
      </Suspense>
    );
  if (object.kind === "native-window")
    return (
      <Suspense fallback={<div className="object-error">창 연결 확인 중…</div>}>
        <ActiveEditorSurface>
          <NativeWindowContent
            object={object}
            session={session}
            readOnly={readOnly}
          />
        </ActiveEditorSurface>
      </Suspense>
    );
  if (["browser", "preview"].includes(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">브라우저 연결 확인 중…</div>}
      >
        <ActiveEditorSurface>
          <BrowserContent
            object={object}
            session={session}
            readOnly={readOnly}
          />
        </ActiveEditorSurface>
      </Suspense>
    );
  if (DATA_KINDS.has(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">데이터 화면 준비 중…</div>}
      >
        <DataObjects object={object} session={session} />
      </Suspense>
    );
  if (isDesignObject(object))
    return (
      <Suspense
        fallback={<div className="object-error">디자인을 불러오는 중…</div>}
      >
        <DesignContent
          object={object}
          session={session}
          editing={editing}
          selectedIds={selectedIds}
        />
      </Suspense>
    );
  if (["terminal", "database", "git", "workspace"].includes(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">실행 화면을 불러오는 중…</div>}
      >
        <ActiveEditorSurface>
          <RuntimeContent
            object={object}
            session={session}
            readOnly={viewOnly}
          />
        </ActiveEditorSurface>
      </Suspense>
    );
  if (object.kind === "image" || object.kind === "video")
    return <Media object={object} session={session} />;
  if (object.kind === "emoji")
    return <div className="emoji-object">{object.text}</div>;
  if (object.kind === "shape")
    return editing ? (
      <CollaborativeText
        session={session}
        objectId={object.id}
        readOnly={readOnly}
        autoFocus
      />
    ) : (
      <div
        className={`shape-content ${object.data.shape === "ellipse" ? "ellipse" : ""}`}
      >
        {object.text}
      </div>
    );
  if (object.kind === "section" || object.kind === "group") return null;
  if (object.kind === "mermaid" && !editing)
    return <Mermaid text={object.text} />;
  if (object.kind === "code")
    return (
      <CodeSource
        object={object}
        session={session}
        editing={editing}
        readOnly={readOnly}
      />
    );
  if (object.kind === "markdown")
    return (
      <CollaborativeText
        session={session}
        objectId={object.id}
        markdown
        readOnly={readOnly}
        autoFocus={editing}
        label="문서 본문"
      />
    );
  if (
    [
      "text",
      "sticky",
      "markdown",
      "code",
      "mermaid",
      "openapi",
      "comment",
    ].includes(object.kind)
  )
    return editing ? (
      <CollaborativeText
        session={session}
        objectId={object.id}
        code={["code", "mermaid", "openapi"].includes(object.kind)}
        readOnly={readOnly}
        autoFocus
      />
    ) : (
      <div
        className={`text-preview ${object.kind === "code" || object.kind === "openapi" ? "code-preview" : ""}`}
      >
        {object.text || "두 번 클릭해 내용 편집"}
      </div>
    );
  if (plugin)
    return (
      <div className="plugin-content">
        <div className="plugin-kind">
          <Puzzle size={16} />
          {plugin.title}
        </div>
        {plugin.fields.map((field) => (
          <div className="plugin-field" key={field.key}>
            <span>{field.label}</span>
            <strong>{String(object.data[field.key] ?? "")}</strong>
          </div>
        ))}
      </div>
    );
  return (
    <div className="object-fallback">
      <FileCode size={22} />
      <strong>{object.kind}</strong>
      <span>
        이 형식의 보기를 사용할 수 없습니다. 원문과 데이터는 보존됩니다.
      </span>
      {object.text ? <pre aria-label="보존된 본문">{object.text}</pre> : null}
      <pre aria-label="보존된 데이터">
        {JSON.stringify(object.data, null, 2)}
      </pre>
    </div>
  );
});
