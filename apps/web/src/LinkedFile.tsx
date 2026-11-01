import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { codeHighlight, codeHighlightStyle } from "./codeHighlight";
import { CollaborativeText, Mermaid } from "./content";
import type { DocumentSession } from "./document";
import { fileCall, type FileSnapshot } from "./projectFiles";
import { linkedHtml, resourcePath } from "./linkedFilePreview";
import { Save, Code, Play, Square, Link, Download } from "lucide-react";
import "./project-files.css";

type FileState = {
  file?: FileSnapshot;
  draft?: string;
  version?: string;
  error: string;
  busy: boolean;
  generation: number;
};
class FileController {
  state: FileState = { error: "", busy: false, generation: 0 };
  listeners = new Set<() => void>();
  timer?: ReturnType<typeof setInterval>;
  reading = false;
  constructor(
    readonly project: string,
    readonly id: string,
  ) {}
  snapshot = () => this.state;
  update(next: Partial<FileState>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((l) => l());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.timer) {
      void this.read();
      this.timer = setInterval(() => void this.read(), 1500);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    };
  };
  async read() {
    if (this.reading || this.state.busy) return;
    this.reading = true;
    try {
      const file = await fileCall<FileSnapshot>("read", {
        project: this.project,
        id: this.id,
      });
      const old = this.state;
      const initial = !old.file;
      this.update({
        file,
        ...(initial
          ? { draft: file.draft?.text, version: file.draft?.version }
          : {}),
        generation:
          old.generation +
          (old.file?.version !== file.version && old.draft === undefined
            ? 1
            : 0),
        error: "",
      });
    } catch (e) {
      if (!this.state.file) {
        try {
          const recovery = await fileCall<{
            draft?: { text: string; version: string };
            name: string;
            kind: string;
          }>("recovery", { project: this.project, id: this.id });
          if (recovery.draft)
            this.update({
              file: {
                name: recovery.name,
                relative: "",
                kind: recovery.kind,
                version: "missing",
                text: "",
              },
              draft: recovery.draft.text,
              version: recovery.draft.version,
            });
        } catch {
          /* Retain the original read failure. */
        }
      }
      this.update({ error: String(e) });
    } finally {
      this.reading = false;
    }
  }
  edit(text: string) {
    const version = this.state.version ?? this.state.file?.version;
    this.update({ draft: text, version });
    void fileCall("draft", {
      project: this.project,
      id: this.id,
      text,
      version,
    }).catch((e) => this.update({ error: `초안 보관 실패: ${String(e)}` }));
  }
  async save() {
    if (this.state.draft === undefined || this.state.busy) return;
    const text = this.state.draft;
    this.update({ busy: true });
    try {
      await fileCall("save", {
        project: this.project,
        id: this.id,
        text,
        version: this.state.version,
      });
      this.update({
        draft: undefined,
        version: undefined,
        error: "",
        generation: this.state.generation + 1,
      });
    } catch (e) {
      this.update({ error: String(e) });
    } finally {
      this.update({ busy: false });
      await this.read();
    }
  }
}
const controllers = new Map<string, FileController>();
function controller(project: string, id: string) {
  const key = JSON.stringify([project, id]);
  let result = controllers.get(key);
  if (!result) {
    result = new FileController(project, id);
    controllers.set(key, result);
  }
  return result;
}
function FileEditor({
  value,
  kind,
  readOnly,
  onChange,
  project,
  id,
  relative,
}: {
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
          EditorView.contentAttributes.of({ "aria-label": "연결 파일 본문" }),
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
  }, [kind, readOnly, project, id, relative]);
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
export default function LinkedFile({
  session,
  objectId,
  project,
  id,
  enabled,
  readOnly,
  interactionActive,
  onExit,
}: {
  session: DocumentSession;
  objectId: string;
  project: string;
  id: string;
  enabled: boolean;
  readOnly: boolean;
  interactionActive: boolean;
  onExit: () => void;
}) {
  if (!enabled)
    return (
      <div className="object-error">
        이 기기의 개인 프로젝트에서 원본 파일을 연결하세요.
      </div>
    );
  return (
    <ConnectedFile
      session={session}
      objectId={objectId}
      key={`${project}:${id}`}
      project={project}
      id={id}
      readOnly={readOnly}
      interactionActive={interactionActive}
      onExit={onExit}
    />
  );
}
function ConnectedFile({
  session,
  objectId,
  project,
  id,
  readOnly,
  interactionActive,
  onExit,
}: {
  session: DocumentSession;
  objectId: string;
  project: string;
  id: string;
  readOnly: boolean;
  interactionActive: boolean;
  onExit: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (
        event.source === frame.current?.contentWindow &&
        event.data?.type === "wa-linked-file-escape"
      )
        onExit();
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [onExit]);
  const store = controller(project, id),
    state = useSyncExternalStore(store.subscribe, store.snapshot);
  const [source, setSource] = useState(false),
    [running, setRunning] = useState(false);
  const [html, setHtml] = useState(""),
    [previewError, setPreviewError] = useState("");
  const file = state.file,
    text = state.draft ?? file?.text ?? "";
  const conflict =
    state.draft !== undefined && file && state.version !== file.version;
  useEffect(() => {
    if (!running || file?.kind !== "html") return;
    let alive = true,
      pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await linkedHtml(project, id, file.relative, text);
        if (alive) {
          setHtml(result);
          setPreviewError("");
        }
      } catch (e) {
        if (alive) {
          setPreviewError(String(e));
          setHtml("");
        }
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [running, project, id, file?.relative, file?.kind, text]);
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = file?.name.split("/").pop() ?? "draft.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div
      className="linked-file"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (!readOnly && !conflict) void store.save();
        }
      }}
    >
      {file?.kind !== "markdown" && (
        <header>
          <Link size={14} aria-label="원본 파일 연결" />
          <span title={file?.name}>{file?.name ?? "파일 연결"}</span>
          {file?.text !== undefined && (
            <button
              title="원본 파일 저장 (⌘S)"
              aria-label="원본 파일 저장"
              disabled={
                readOnly ||
                state.busy ||
                state.draft === undefined ||
                !!conflict
              }
              onClick={() => void store.save()}
            >
              <Save size={16} />
            </button>
          )}
          {["mermaid", "html"].includes(file?.kind ?? "") && (
            <button
              title="소스 보기"
              aria-label="소스 보기"
              aria-pressed={source}
              onClick={() => setSource(!source)}
            >
              <Code size={16} />
            </button>
          )}
          {file?.kind === "html" && (
            <button
              title={running ? "정지" : "실행"}
              aria-label={running ? "정지" : "실행"}
              onClick={() => setRunning(!running)}
            >
              {running ? <Square size={16} /> : <Play size={16} />}
            </button>
          )}
        </header>
      )}
      {state.error && (
        <div role="alert">
          {state.error}
          <button onClick={() => void store.read()}>다시 읽기</button>
        </div>
      )}
      {previewError && <div role="alert">{previewError}</div>}
      {conflict && (
        <div role="alert">
          외부에서 원본이 변경되었습니다. 초안은 보존했습니다.
          <details>
            <summary>현재 원본 비교</summary>
            <pre>{file?.text}</pre>
          </details>
          <button
            onClick={() => {
              store.update({ version: file?.version });
              store.edit(text);
            }}
          >
            현재 원본 기준으로 초안 유지
          </button>
          <button onClick={download}>
            <Download size={14} />
            초안 내려받기
          </button>
        </div>
      )}
      {file?.kind === "markdown" ? (
        <CollaborativeText
          session={session}
          objectId={objectId}
          markdown
          label="문서 본문"
          readOnly={readOnly || state.busy}
          localSource={{
            value: text,
            generation: state.generation,
            onChange: (value) => store.edit(value),
            resolveImage: async (source, signal) => {
              const result = await fileCall<{ url: string }>("resource", {
                project,
                id,
                relative: resourcePath(file.relative, source),
              });
              if (signal.aborted || !result.url.startsWith("data:image/"))
                return null;
              const comma = result.url.indexOf(","),
                mime = result.url.slice(5, result.url.indexOf(";"));
              return URL.createObjectURL(
                new Blob(
                  [
                    Uint8Array.from(atob(result.url.slice(comma + 1)), (c) =>
                      c.charCodeAt(0),
                    ),
                  ],
                  { type: mime },
                ),
              );
            },
          }}
          markdownAccessory={
            <>
              <span title={file.name} aria-label={`원본 파일: ${file.name}`}>
                <Link size={14} />
              </span>
              <button
                type="button"
                title="원본 파일 저장 (⌘S)"
                aria-label="원본 파일 저장"
                disabled={
                  readOnly ||
                  state.busy ||
                  state.draft === undefined ||
                  !!conflict
                }
                onClick={() => void store.save()}
              >
                <Save size={16} />
              </button>
            </>
          }
        />
      ) : file?.url ? (
        <img src={file.url} alt={file.name} />
      ) : file?.kind === "mermaid" && !source ? (
        <Mermaid text={text} />
      ) : file?.kind === "html" && !source && running ? (
        <div className="linked-file-preview">
          {html && (
            <iframe
              ref={frame}
              title={file.name}
              sandbox="allow-scripts"
              srcDoc={html}
              style={{
                pointerEvents: interactionActive && !readOnly ? "auto" : "none",
              }}
            />
          )}
          {(!interactionActive || readOnly) && (
            <div className="linked-file-cover" />
          )}
        </div>
      ) : file ? (
        <FileEditor
          project={project}
          id={id}
          relative={file.relative}
          key={`${id}:${state.generation}`}
          value={text}
          kind={file.kind}
          readOnly={readOnly || state.busy}
          onChange={(text) => store.edit(text)}
        />
      ) : (
        <p role="status">파일 읽는 중…</p>
      )}
    </div>
  );
}
