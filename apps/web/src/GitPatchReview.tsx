import { useMemo, useState } from "react";
import parseDiff from "parse-diff";
import type { CanvasObject, DocumentSession } from "./document";
import type { Anchor } from "./dataObjects";
import AnchoredComments from "./AnchoredComments";
import "./review-changes.css";

type Snapshot = {
  type?: string;
  view?: string;
  text?: string;
  base?: string;
  head?: string;
  truncated?: boolean;
};
const bytePrefix = (text: string, max: number) => {
  const encoder = new TextEncoder();
  let result = "",
    size = 0;
  for (const character of text) {
    size += encoder.encode(character).length;
    if (size > max) return result + "…";
    result += character;
  }
  return result;
};
export default function GitPatchReview({
  object,
  session,
  readOnly = false,
}: {
  object: CanvasObject;
  session: DocumentSession;
  readOnly?: boolean;
}) {
  const snapshot = object.data.snapshot as Snapshot | undefined,
    text = typeof snapshot?.text === "string" ? snapshot.text : "";
  const [selection, setSelection] = useState<{
    anchor: Anchor;
    source: string;
  } | null>(null);
  const parsed = useMemo(() => {
    if (new TextEncoder().encode(text).length > 1048576)
      return {
        files: [],
        error:
          "1MiB를 넘는 패치는 행별 미리보기에서 제외합니다. 원문은 보존됩니다.",
      };
    try {
      return { files: parseDiff(text), error: "" };
    } catch {
      return {
        files: [],
        error: "이 패치를 해석하지 못했습니다. 고정 원문을 확인하세요.",
      };
    }
  }, [text]);
  if (snapshot?.type !== "git" || snapshot.view !== "diff") return null;
  const source = `${snapshot.base}\n${snapshot.head}\n${text}`,
    stale = !!selection && selection.source !== source;
  const fixed =
    /^[a-f0-9]{40,64}$/.test(snapshot.base ?? "") &&
    /^[a-f0-9]{40,64}$/.test(snapshot.head ?? "");
  let remaining = 3000;
  return (
    <section
      className="inspector-section git-patch-review"
      aria-label="고정 Git 변경 검토"
    >
      <h3>고정 패치의 변경별 의견</h3>
      <p className="fine-print">
        {snapshot.base} → {snapshot.head}
      </p>
      {(!fixed || snapshot.truncated) && (
        <p role="status">
          {!fixed
            ? "고정 commit 정보가 없어 새 행 의견을 남길 수 없습니다."
            : "일부만 고정된 패치입니다. 보이는 행의 의견만 연결합니다."}
        </p>
      )}
      {parsed.error && <p role="alert">{parsed.error}</p>}
      {parsed.files.slice(0, 100).map((file, fileIndex) => (
        <details key={fileIndex} open>
          <summary>
            {file.to ?? file.from ?? "파일"} · +{file.additions} −
            {file.deletions}
          </summary>
          {file.chunks.map((chunk, chunkIndex) => (
            <div key={chunkIndex}>
              {remaining > 0 && (
                <pre className="diff-hunk">{chunk.content}</pre>
              )}
              {chunk.changes.map((change, lineIndex) => {
                if (remaining-- <= 0) return null;
                const side = change.type === "del" ? "before" : "after",
                  line = change.type === "normal" ? change.ln2 : change.ln,
                  path = (side === "before" ? file.from : file.to) ?? "";
                const canAnchor =
                  fixed &&
                  !readOnly &&
                  path.length > 0 &&
                  new TextEncoder().encode(path).length <= 512 &&
                  Number.isInteger(line) &&
                  line > 0;
                return change.type === "normal" ? (
                  <div className="diff-context" key={lineIndex}>
                    <span>{line}</span>
                    <code>{change.content}</code>
                  </div>
                ) : (
                  <button
                    className={`diff-change diff-${change.type}`}
                    key={lineIndex}
                    disabled={!canAnchor}
                    aria-label={`${change.type === "add" ? "추가" : "삭제"} ${path} ${line}행 의견 위치`}
                    aria-pressed={
                      !stale &&
                      selection?.anchor.git?.path === path &&
                      selection.anchor.git.side === side &&
                      selection.anchor.git.line === line
                    }
                    onClick={() =>
                      setSelection({
                        source,
                        anchor: {
                          kind: "git-line",
                          git: {
                            path,
                            side,
                            line,
                            base: snapshot.base!,
                            head: snapshot.head!,
                            excerpt: bytePrefix(change.content, 420),
                          },
                        },
                      })
                    }
                  >
                    <span>{line}</span>
                    <code>{change.content}</code>
                  </button>
                );
              })}
            </div>
          ))}
          {!file.chunks.length && (
            <p className="fine-print">
              행이 없는 파일 메타데이터·바이너리 변경입니다. 오브젝트 전체
              의견을 이용하세요.
            </p>
          )}
        </details>
      ))}
      {(remaining < 0 || parsed.files.length > 100) && (
        <p>화면은 100개 파일·3,000행까지 표시합니다. 고정 원문은 보존됩니다.</p>
      )}
      {stale && (
        <p role="status">
          고정 패치가 바뀌었습니다. 새 변경 행을 선택하세요. 기존 의견은 작성
          당시 commit을 유지합니다.
        </p>
      )}
      {!selection && (
        <p className="fine-print">
          추가·삭제 행을 선택하면 의견 입력이 열립니다.
        </p>
      )}
      <AnchoredComments
        object={object}
        session={session}
        anchor={selection?.anchor ?? { kind: "object" }}
        readOnly={readOnly || !selection || stale || !fixed}
      />
    </section>
  );
}
