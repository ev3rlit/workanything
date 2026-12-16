import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileInput, RotateCcw, Save } from "lucide-react";
import type { CanvasObject, DocumentSession } from "../../document";
import { assertExecution, canonical, download, errorText } from "../model";
import { RunButton } from "../workbench";
import { databaseImage, savedDb, query, saveDb, publishDb } from "./database";
import { databaseBytes, type Output } from "./sql";
import type { Sheet } from "../workflow/sheet";

export function Results({
  sheet,
  limit = 500,
}: {
  sheet: Sheet;
  limit?: number;
}) {
  return (
    <div className="ade-results">
      <table>
        <thead>
          <tr>
            {sheet.columns.map((label, i) => (
              <th key={i}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.slice(0, limit).map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v === null ? <i>NULL</i> : String(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Staged = { result: Output; base: unknown; sql: string; dirty: boolean };
export function Sqlite({
  object,
  session,
  projectId,
  active,
  readOnly,
  slot,
}: {
  slot: HTMLElement | null;
  object: CanvasObject;
  session: DocumentSession;
  projectId?: string;
  active: boolean;
  readOnly: boolean;
}) {
  const saved = savedDb(object);
  const [sql, input] = useState(saved?.sql ?? "");
  const [stage, show] = useState<Staged>();
  const [busy, business] = useState<"query" | "save">();
  const [message, report] = useState(""),
    [published, sent] = useState<string>();
  const job = useRef<AbortController | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const blocked = readOnly || !active;
  const changed =
    stage && canonical(stage.base) !== canonical(object.data.adeSqlite);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (blocked) job.current?.abort();
    if (readOnly) show(undefined);
  }, [blocked, readOnly]);
  useEffect(() => {
    if (!stage) input(saved?.sql ?? "");
  }, [saved?.at]);
  const tables = stage?.result.tables ?? saved?.tables ?? [];
  const sheet = stage?.result.sheet;
  function reset() {
    job.current?.abort();
    show(undefined);
    sent(undefined);
    report("");
    input(saved?.sql ?? "");
  }
  async function work(action: "query" | "save", file?: File) {
    if (blocked || job.current || changed) return;
    const task = (job.current = new AbortController()),
      { signal } = task;
    report("");
    business(action);
    try {
      assertExecution(session, object.id);
      if (action === "save") {
        if (!stage) return;
        const value = await saveDb(
          session,
          object,
          projectId,
          stage.sql,
          stage.result,
          signal,
        );
        show({ ...stage, base: [value], dirty: false });
      } else {
        if (file && file.size > databaseBytes)
          throw Error("SQLite 사본은 최대 8 MiB입니다.");
        const bytes = file
          ? new Uint8Array(await file.arrayBuffer())
          : (stage?.result.bytes ??
            (await databaseImage(session, object, signal)));
        const statement =
          file || !sql.trim()
            ? "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name"
            : sql;
        const result = await query({ bytes, sql: statement }, signal);
        signal.throwIfAborted();
        assertExecution(session, object.id);
        const dirty =
          !!file ||
          !!stage?.dirty ||
          !bytes ||
          !!result.changes ||
          result.bytes.length !== bytes.length ||
          result.bytes.some((v, i) => bytes[i] !== v) ||
          saved?.sql !== statement;
        show({ result, sql: statement, base: object.data.adeSqlite, dirty });
        sent(undefined);
        if (file || !sql.trim()) input(statement);
      }
    } catch (e) {
      if (!signal.aborted) report(errorText(e));
    } finally {
      job.current = undefined;
      business(undefined);
    }
  }
  const inactive = blocked || !!busy || changed;
  const stale = stage && (sql !== stage.sql || message || changed);
  const actions = (
    <div className="wa-live-actions">
      <input
        type="file"
        accept=".sqlite,.sqlite3,.db"
        hidden
        ref={picker}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void work("query", file);
        }}
      />
      <button
        aria-label="SQLite 사본 열기"
        title="SQLite 사본 열기"
        disabled={inactive}
        onClick={() => picker.current?.click()}
      >
        <FileInput size={15} />
      </button>
      {tables.length ? (
        <select
          aria-label="테이블 조회"
          value=""
          disabled={inactive}
          onChange={(e) =>
            input(
              'SELECT * FROM "' +
                e.target.value.replaceAll('"', '""') +
                '" LIMIT 100',
            )
          }
        >
          <option disabled value="">
            테이블 {tables.length}
          </option>
          {tables.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      ) : null}
      <span />
      {stage ? (
        <>
          <button
            aria-label="저장 상태로 되돌리기"
            title="저장 상태로 되돌리기"
            disabled={!!busy}
            onClick={reset}
          >
            <RotateCcw size={15} />
          </button>
          <button
            aria-label="SQLite 파일 내보내기"
            title="SQLite 파일 내보내기"
            disabled={blocked}
            onClick={() =>
              download(
                "project.sqlite",
                new Blob([Uint8Array.from(stage.result.bytes)], {
                  type: "application/vnd.sqlite3",
                }),
              )
            }
          >
            <Download size={15} />
          </button>
          {stage.dirty ? (
            <button
              aria-label="사본 저장"
              title="SQL과 전체 사본 저장"
              disabled={inactive}
              onClick={() => void work("save")}
            >
              <Save size={15} />
              {session.personal ? "사본 저장" : "팀에 사본 저장"}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
  return (
    <section className="wa-sqlite">
      {slot ? createPortal(actions, slot) : null}
      <textarea
        aria-label="사본 SQL"
        spellCheck={false}
        placeholder="CREATE TABLE …"
        maxLength={64000}
        disabled={inactive}
        value={sql}
        onChange={(e) => input(e.target.value)}
        onKeyDown={(e) => {
          if (
            (e.ctrlKey || e.metaKey) &&
            !e.nativeEvent.isComposing &&
            e.key === "Enter"
          ) {
            e.preventDefault();
            void work("query");
          }
        }}
      />
      <div className="wa-live-actions">
        <RunButton
          label="SQL 실행"
          running={busy === "query"}
          disabled={!!inactive || !sql.trim()}
          run={() => void work("query")}
          cancel={() => job.current?.abort()}
        />
        {stage ? (
          <small>
            {stale ? "이전 결과 · " : ""}
            {stage.result.changes ? stage.result.changes + "행 수정 · " : ""}
            {sheet ? sheet.rows.length + "행" : "완료"}
          </small>
        ) : null}
        <span />
        {sheet?.rows.length && !stale && !readOnly ? (
          <button
            disabled={
              inactive ||
              (published !== undefined &&
                published === canonical(object.data.snapshot))
            }
            onClick={() => {
              try {
                publishDb(session, object, sheet);
                sent(
                  canonical(
                    session.snapshot().objects.find((o) => o.id === object.id)
                      ?.data.snapshot,
                  ),
                );
                report("");
              } catch (e) {
                report(errorText(e));
              }
            }}
          >
            {session.personal ? "결과 게시" : "팀에 결과 게시"}
          </button>
        ) : null}
      </div>
      {message || changed ? (
        <p role="alert">
          {changed
            ? "저장된 사본이 변경됐습니다. 되돌린 뒤 실행하세요."
            : message}
        </p>
      ) : null}
      {sheet?.columns.length ? <Results sheet={sheet} /> : null}
      {stage?.dirty ? (
        <small>
          저장하면 SQL과 사본 전체가 {session.personal ? "프로젝트" : "팀 문서"}
          에 남습니다.
        </small>
      ) : null}
    </section>
  );
}
