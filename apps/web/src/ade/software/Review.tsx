import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Download, Play, RotateCcw, Square, X } from "lucide-react";
import { FileEditor } from "../../FileEditor";
import {
  fileCall,
  type FileProposal,
  type FileSnapshot,
} from "../../projectFiles";
import type { FileController } from "../../projectFileController";
import { download, errorText } from "../model";
import { changedLines, normalize, runTests } from "./cases";
import "./review.css";

type Item = { hash: string; subject: string; time: number };
type Outcome = Awaited<ReturnType<typeof runTests>>;
const modes = {
  source: "변경안",
  tests: "테스트",
  review: "원본과 비교",
  history: "Git 이력",
};
type Mode = keyof typeof modes;
function initial(file: FileSnapshot): FileProposal {
  const { text, entry, version, tests } = file.proposal ?? {
    version: file.version,
    text: file.text ?? "",
    entry:
      file.text?.match(/\bfunction\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/)?.[1] ??
      "main",
    tests: '[\n  {"args": [], "want": null}\n]',
  };
  return { text, entry, version, tests };
}

function Diff({ a, b }: { a: string; b: string }) {
  const lines = useMemo(() => changedLines(a, b), [a, b]);
  if (a === b) return <div className="ade-code-equal">차이 없음</div>;
  if (!lines)
    return (
      <div className="ade-code-fallback">
        <pre>{a}</pre>
        <pre>{b}</pre>
      </div>
    );
  return (
    <pre className="ade-code-patch">
      {lines.map(({ value, mark }, i) => (
        <span key={i} data-change={mark}>
          {value}
        </span>
      ))}
    </pre>
  );
}

function Log({ store, source }: { store: FileController; source: string }) {
  const [items, set] = useState<Item[]>();
  const [hash, select] = useState("");
  const [version, loaded] = useState<string>();
  const [error, fail] = useState("");
  useEffect(() => {
    let alive = true;
    void fileCall<{ entries: Item[] }>(
      "history",
      { project: store.project, id: store.id },
      store.session,
    )
      .then(({ entries }) => {
        if (alive) {
          set(entries);
          select(entries[0]?.hash ?? "");
        }
      })
      .catch((e) => {
        if (alive) fail(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, [store]);
  useEffect(() => {
    if (!hash) return;
    let alive = true;
    loaded(undefined);
    fail("");
    void fileCall<{ text: string }>(
      "history",
      { project: store.project, id: store.id, at: hash },
      store.session,
    )
      .then((result) => {
        if (alive) loaded(result.text);
      })
      .catch((e) => {
        if (alive) fail(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, [hash, store]);
  return (
    <>
      {items?.length ? (
        <div className="ade-code-log">
          <select
            aria-label="비교할 커밋"
            value={hash}
            onChange={(event) => select(event.target.value)}
          >
            {items.map((row) => (
              <option key={row.hash} value={row.hash}>
                {row.hash.slice(0, 8)} · {row.subject} ·{" "}
                {new Date(row.time).toLocaleDateString()}
              </option>
            ))}
          </select>
          <span>→ 변경안</span>
        </div>
      ) : null}
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <span role="status">이력 읽는 중…</span>
      ) : !items.length ? (
        <span>이 파일의 커밋 없음</span>
      ) : version !== undefined ? (
        <Diff a={version} b={source} />
      ) : null}
    </>
  );
}

export default function Review({
  store,
  file,
  close,
}: {
  store: FileController;
  file: FileSnapshot;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const runner = useRef<AbortController | null>(null);
  const [mode, setMode] = useState<Mode>("source");
  const [start] = useState(() => initial(file));
  const revision = useRef(file.proposal?.revision ?? null);
  const [value, set] = useState(start);
  const [outcome, show] = useState<Outcome>();
  const [error, report] = useState("");
  const [busy, work] = useState<"run" | "save">();
  const [reset, confirm] = useState(false);
  const stale = file.version !== value.version;
  const updated = value.text !== file.text;
  const dirty = Object.keys(start).some(
    (k) => value[k as keyof FileProposal] !== start[k as keyof FileProposal],
  );
  const passed = outcome?.results.every((r) => r.passed);
  const locked = !!busy;
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => {
      runner.current?.abort();
      d.close();
    };
  }, []);
  function patch(fields: Partial<FileProposal>) {
    set((old) => ({ ...old, ...fields }));
    show(undefined);
    confirm(false);
    report("");
  }
  function modeTo(m: Mode) {
    setMode(m);
    confirm(false);
    report("");
  }
  async function run() {
    if (busy) return;
    const job = new AbortController();
    runner.current = job;
    work("run");
    show(undefined);
    modeTo("tests");
    try {
      const result = await runTests(value, job.signal);
      job.signal.throwIfAborted();
      show(result);
    } catch (e) {
      if (!job.signal.aborted) report(errorText(e));
    } finally {
      work(undefined);
      runner.current = null;
    }
  }
  async function finish(action: "keep" | "adopt" | "discard") {
    if (busy === "run") {
      runner.current?.abort();
      return;
    }
    if (busy) return;
    if (
      (action === "keep" && !dirty) ||
      (action === "discard" && !revision.current)
    ) {
      close();
      return;
    }
    if (
      action === "adopt" &&
      (!passed || !updated || stale || mode !== "review")
    )
      return;
    work("save");
    try {
      await store.storeProposal(
        action === "discard" ? null : value,
        revision.current,
        action === "adopt",
      );
      close();
    } catch (e) {
      const latest = store.snapshot().file?.proposal;
      if (
        latest?.text === value.text &&
        latest.entry === value.entry &&
        latest.tests === value.tests &&
        latest.version === value.version
      )
        revision.current = latest.revision;
      report(errorText(e));
    } finally {
      work(undefined);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="ade-local-review"
      aria-label="로컬 코드 검토"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          void run();
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void finish("keep");
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        void finish("keep");
      }}
    >
      <div className="ade-code-bar">
        <select
          aria-label="코드 작업"
          value={mode}
          disabled={locked}
          onChange={(event) => modeTo(event.target.value as Mode)}
        >
          {Object.entries(modes).map(([k, label]) => (
            <option value={k} key={k}>
              {label}
            </option>
          ))}
        </select>
        <strong title={file.name}>{file.relative}</strong>
        {busy === "run" ? (
          <button
            title="검사 취소"
            aria-label="검사 취소"
            onClick={() => runner.current?.abort()}
          >
            <Square size={16} />
          </button>
        ) : mode === "review" && passed && !stale && updated ? (
          <button
            className="ade-code-action"
            disabled={locked}
            onClick={() => void finish("adopt")}
          >
            <Check size={15} />
            원본에 적용
          </button>
        ) : mode === "tests" && passed && updated ? (
          <button
            className="ade-code-action"
            disabled={locked}
            onClick={() => modeTo("review")}
          >
            변경 검토
          </button>
        ) : (
          <button
            className="ade-code-action"
            disabled={locked}
            title="테스트 실행 (⌘/Ctrl + Enter)"
            onClick={() => void run()}
          >
            <Play size={14} />
            실행
          </button>
        )}
        <button
          disabled={locked}
          aria-label="변경안 보관 후 닫기"
          title="이 기기에 보관 후 닫기"
          onClick={() => void finish("keep")}
        >
          <X size={17} />
        </button>
      </div>
      {stale ? (
        <div className="ade-code-state" role="alert">
          <span>원본이 바뀌었습니다.</span>
          {mode === "review" ? (
            <button
              disabled={locked}
              onClick={() => {
                patch({
                  version: file.version,
                  text: normalize(value.text, file.text ?? ""),
                });
                modeTo("source");
              }}
            >
              현재 원본 기준으로 다시 검사
            </button>
          ) : (
            <button disabled={locked} onClick={() => modeTo("review")}>
              비교
            </button>
          )}
        </div>
      ) : null}
      {error ? (
        <div className="ade-code-state" role="alert">
          <span>{error}</span>
          <button
            aria-label="변경안 내려받기"
            onClick={() =>
              download(
                file.relative.split("/").at(-1) ?? "change.ts",
                value.text,
                "text/plain",
              )
            }
          >
            <Download size={15} />
          </button>
        </div>
      ) : null}
      {mode === "source" ? (
        <FileEditor
          project={store.project}
          id={store.id}
          relative={file.relative}
          kind="code"
          value={value.text}
          readOnly={locked}
          label="변경안 코드"
          onChange={(v) => patch({ text: normalize(v, value.text) })}
        />
      ) : mode === "tests" ? (
        <div className="ade-code-tests">
          <div>
            <label>
              함수
              <input
                disabled={locked}
                aria-label="검사 함수"
                maxLength={80}
                value={value.entry}
                onChange={(event) => patch({ entry: event.target.value })}
              />
            </label>
            <textarea
              aria-label="테스트 입력과 기댓값"
              maxLength={32768}
              disabled={locked}
              value={value.tests}
              spellCheck={false}
              onChange={(event) => patch({ tests: event.target.value })}
            />
          </div>
          <section aria-live="polite">
            {outcome ? (
              <>
                <output data-ok={passed}>
                  {outcome.results.filter((r) => r.passed).length} /{" "}
                  {outcome.results.length} 통과
                </output>
                {outcome.results.map((r, i) => (
                  <div className="ade-code-result" key={i} data-ok={r.passed}>
                    <code>
                      {value.entry}(
                      {r.args.map((a) => JSON.stringify(a)).join(", ")})
                    </code>
                    <code>→ {JSON.stringify(r.actual)}</code>
                    {!r.passed ? (
                      <code>기댓값 {JSON.stringify(r.want)}</code>
                    ) : (
                      <Check size={15} aria-label="통과" />
                    )}
                  </div>
                ))}
              </>
            ) : busy === "run" ? (
              <span role="status">검사 중…</span>
            ) : null}
          </section>
        </div>
      ) : mode === "review" ? (
        <Diff a={file.text ?? ""} b={value.text} />
      ) : (
        <Log store={store} source={value.text} />
      )}
      <div className="ade-code-foot">
        <span>
          {outcome ? "TypeScript " + outcome.version + " · " : ""}이 기기의
          변경안
        </span>
        {!outcome && mode === "tests" ? (
          <span>단일 파일 · 동기 함수 · JSON</span>
        ) : null}
        {(dirty || file.proposal) && !reset ? (
          <button
            disabled={locked}
            title="변경안 버리기"
            aria-label="변경안 버리기"
            onClick={() => confirm(true)}
          >
            <RotateCcw size={15} />
          </button>
        ) : reset ? (
          <>
            <button onClick={() => confirm(false)}>취소</button>
            <button disabled={locked} onClick={() => void finish("discard")}>
              변경안 버리고 닫기
            </button>
          </>
        ) : null}
      </div>
    </dialog>,
    document.body,
  );
}
