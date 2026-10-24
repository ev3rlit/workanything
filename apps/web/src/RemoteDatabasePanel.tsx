import { useEffect, useRef, useState } from "react";
import { Database, X } from "lucide-react";
import { api } from "./api";
import { normalizeDatabaseDsn } from "./databaseDsn";
import DatabaseBrowserView from "./DatabaseBrowserView";
import type { CanvasObject, DocumentSession } from "./document";
import "./remote-database.css";

export function DatabaseCanvas(props: {
  session: DocumentSession;
  object: CanvasObject;
  readOnly?: boolean;
}) {
  return <DatabaseDialog {...props} inline onClose={() => {}} />;
}

type Result = {
  columns: { name: string; dataType: string }[];
  rows: unknown[][];
  truncated: boolean;
  bytes: number;
};
type Catalog = {
  engine: string;
  currentDatabase: string;
  databases: string[];
  schemas: string[];
  tables: { schema: string; name: string; kind: string }[];
  truncated: boolean;
};
export type DatabaseCatalog = Catalog;
export type DatabaseResult = Result;
export default function RemoteDatabasePanel({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>
        <Database size={14} />
        MySQL · PostgreSQL 연결
      </button>
      <p className="fine-print">
        내 기기에서 읽기 전용으로 조회합니다. 연결과 결과는 공유되지 않습니다.
      </p>
      {open ? (
        <DatabaseDialog
          session={session}
          object={object}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
function DatabaseDialog({
  session,
  object,
  onClose,
  inline = false,
  readOnly = false,
}: {
  session: DocumentSession;
  object: CanvasObject;
  onClose: () => void;
  inline?: boolean;
  readOnly?: boolean;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const browsing = inline && object.data.databaseView === "tables";
  const [resultTable, setResultTable] = useState("");
  const sqlFocused = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null),
    connection = useRef(""),
    job = useRef(""),
    cancelRequested = useRef(false),
    epoch = useRef(0),
    mounted = useRef(true);
  const root = `/canvases/${session.canvasId}/runtime`,
    token = session.auth.token;
  const [engine, setEngine] = useState("postgres"),
    [dsnMode, setDsnMode] = useState(false),
    [dsn, setDsn] = useState(""),
    [host, setHost] = useState("127.0.0.1"),
    [port, setPort] = useState("5432"),
    [database, setDatabase] = useState(""),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [tls, setTls] = useState("verifyFull"),
    [ca, setCa] = useState("");
  const [catalog, setCatalog] = useState<Catalog>(),
    [tableIndex, setTableIndex] = useState(0),
    [columns, setColumns] = useState<
      { name: string; dataType: string; nullable: boolean }[]
    >([]),
    [sort, setSort] = useState(""),
    [descending, setDescending] = useState(false),
    [filterColumn, setFilterColumn] = useState(""),
    [filterValue, setFilterValue] = useState(""),
    [offset, setOffset] = useState(0),
    [sql, setSql] = useState(
      typeof object.data.query === "string"
        ? object.data.query
        : "SELECT 1 AS value",
    ),
    [timeout, setTimeoutMs] = useState(5000),
    [result, setResult] = useState<Result>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [querying, setQuerying] = useState(false),
    [notice, setNotice] = useState("");
  const table = catalog?.tables[tableIndex];
  useEffect(() => {
    if (inline && session.personal && !sqlFocused.current)
      setSql(
        typeof object.data.query === "string"
          ? object.data.query
          : "SELECT 1 AS value",
      );
  }, [inline, session.personal, object.data.query]);
  const snapshot = object.data.snapshot as
    | {
        columns?: string[];
        rows?: unknown[][];
        truncated?: boolean;
        query?: string;
        table?: string;
      }
    | undefined;
  const savedResult: Result | undefined =
    Array.isArray(snapshot?.columns) && Array.isArray(snapshot?.rows)
      ? {
          columns: snapshot.columns.map((name) => ({ name, dataType: "" })),
          rows: snapshot.rows,
          truncated: snapshot.truncated ?? false,
          bytes: 0,
        }
      : undefined;
  const displayedResult =
    result ?? (inline && (!browsing || !catalog) ? savedResult : undefined);
  const [resultQuery, setResultQuery] = useState("");
  function storeResult(value: Result, executedSql: string) {
    const currentObject = session
      .snapshot()
      .objects.find((item) => item.id === object.id);
    if (!currentObject || !session.editable)
      throw new Error("결과를 저장할 문서의 편집 권한을 확인하세요.");
    session.undoManager.stopCapturing();
    session.update(object.id, {
      data: {
        ...currentObject.data,
        ...(executedSql ? { query: executedSql } : {}),
        snapshot: {
          type: "database",
          ...(executedSql ? { query: executedSql } : {}),
          ...(browsing && resultTable ? { table: resultTable } : {}),
          columns: value.columns.map((column) => column.name),
          rows: value.rows,
          observedAt: new Date().toISOString(),
          truncated: value.truncated,
        },
      },
    });
    session.undoManager.stopCapturing();
  }
  function publishResult() {
    if (!displayedResult) return;
    try {
      storeResult(
        displayedResult,
        inline && !browsing
          ? result
            ? resultQuery
            : (snapshot?.query ?? sql)
          : "",
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "결과 저장에 실패했습니다.",
      );
      return;
    }
    setNotice(
      session.personal
        ? "개인 문서에 조회 결과를 고정했습니다."
        : "검토한 결과를 팀 문서에 고정했습니다.",
    );
  }
  const stop = async () => {
    cancelRequested.current = true;
    const id = job.current;
    job.current = "";
    if (id) await api(`${root}/db-jobs/${id}`, token, "DELETE");
  };
  const disconnect = async () => {
    epoch.current++;
    await stop().catch(() => {});
    const id = connection.current;
    connection.current = "";
    if (id) await api(`${root}/connections/${id}`, token, "DELETE");
    if (mounted.current) {
      setCatalog(undefined);
      if (!inline) setResult(undefined);
      setColumns([]);
      setNotice("연결을 해제했습니다. 다시 연결할 때 인증정보를 입력하세요.");
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!inline || settingsOpen) dialog.current?.showModal();
    else dialog.current?.close();
  }, [inline, settingsOpen]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void disconnect().catch(() => {});
    };
  }, []);
  async function run(action: (current: number) => Promise<void>) {
    const current = ++epoch.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action(current);
    } catch (failure) {
      if (mounted.current && current === epoch.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "DB 요청에 실패했습니다.",
        );
    } finally {
      if (mounted.current && current === epoch.current) {
        setBusy(false);
        setQuerying(false);
      }
    }
  }
  const active = (value: number) => mounted.current && value === epoch.current;
  async function connect(current: number) {
    const normalized = dsnMode ? normalizeDatabaseDsn(dsn, engine) : null;
    if (normalized?.tls) setTls(normalized.tls);
    const response = await api<{ connectionId: string }>(
      `${root}/connections`,
      token,
      "POST",
      {
        engine,
        ...(dsnMode
          ? { dsn: normalized!.dsn }
          : { host, port: Number(port), database, username, password }),
        tls: normalized?.tls ?? tls,
        ...(ca.trim() ? { tlsCa: ca.trim() } : {}),
        connectTimeoutMs: 5000,
      },
    );
    if (!active(current)) {
      await api(
        `${root}/connections/${response.connectionId}`,
        token,
        "DELETE",
      );
      return;
    }
    connection.current = response.connectionId;
    setPassword("");
    setDsn("");
    const value = await api<Catalog>(
      `${root}/connections/${response.connectionId}/catalog`,
      token,
    ).catch(async (error) => {
      await api(
        `${root}/connections/${response.connectionId}`,
        token,
        "DELETE",
      ).catch(() => {});
      connection.current = "";
      throw error;
    });
    if (active(current)) {
      setCatalog(value);
      setTableIndex(value.tables.length ? 0 : -1);
      setOffset(0);
      setNotice("내 기기에 연결됨 · 자격증명은 연결 해제 시 폐기됩니다.");
      if (inline) setSettingsOpen(false);
      if (browsing && value.tables.length)
        await rows(current, 0, "", false, {
          table: value.tables[0],
          filterColumn: "",
          filterValue: "",
        });
    }
  }
  async function rows(
    current: number,
    nextOffset = 0,
    nextSort = sort,
    nextDescending = descending,
    options: {
      table?: Catalog["tables"][number];
      filterColumn?: string;
      filterValue?: string;
    } = {},
  ) {
    const target = options.table ?? table;
    if (!target) return;
    const appliedColumn = options.filterColumn ?? filterColumn;
    const appliedValue = options.filterValue ?? filterValue;
    const query = new URLSearchParams({
      schema: target.schema,
      table: target.name,
    });
    const [info, values] = await Promise.all([
      api<{ columns: typeof columns }>(
        `${root}/connections/${connection.current}/columns?${query}`,
        token,
      ),
      api<{ result: Result }>(
        `${root}/connections/${connection.current}/rows`,
        token,
        "POST",
        {
          schema: target.schema,
          table: target.name,
          sort: nextSort || null,
          descending: nextDescending,
          filter: appliedColumn
            ? { column: appliedColumn, value: appliedValue }
            : null,
          limit: 100,
          offset: nextOffset,
        },
      ),
    ]);
    if (active(current)) {
      setColumns(info.columns);
      setResult(values.result);
      setResultQuery("");
      setResultTable(`${target.schema}.${target.name}`);
      setOffset(nextOffset);
      setNotice(
        `${nextOffset + 1}번째부터 ${values.result.rows.length}개 행 · 개인 결과`,
      );
    }
  }
  async function query(current: number) {
    cancelRequested.current = false;
    const executedSql = sql;
    if (!inline) setResult(undefined);
    const started = await api<{ jobId: string }>(
      `${root}/connections/${connection.current}/query`,
      token,
      "POST",
      {
        sql: executedSql,
        params: [],
        limits: {
          timeoutMs: timeout,
          maxRows: 500,
          maxCellBytes: 65536,
          maxResultBytes: 2097152,
        },
      },
    );
    job.current = started.jobId;
    if (!active(current)) {
      await api(`${root}/db-jobs/${started.jobId}`, token, "DELETE");
      return;
    }
    setQuerying(true);
    if (cancelRequested.current) await stop();
    while (active(current)) {
      const state = await api<{
        status: string;
        result?: Result;
        error?: { message: string };
      }>(`${root}/db-jobs/${started.jobId}`, token);
      if (!active(current)) return;
      if (state.status !== "running") {
        job.current = "";
        if (state.result) {
          setResult(state.result);
          setResultQuery(executedSql);
          if (inline && session.personal && session.editable) {
            storeResult(state.result, executedSql);
            setResult(undefined);
          }
          setNotice(`${state.result.rows.length}개 행 · 개인 결과`);
        } else
          throw new Error(state.error?.message ?? "조회가 중지되었습니다.");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  async function close() {
    try {
      await disconnect();
      onClose();
    } catch (failure) {
      setError(String(failure));
    }
  }
  function chooseTable(index: number) {
    const target = catalog?.tables[index];
    if (!target || readOnly) return;
    setTableIndex(index);
    setColumns([]);
    setResult(undefined);
    setSort("");
    setDescending(false);
    setFilterColumn("");
    setFilterValue("");
    setOffset(0);
    void run((current) =>
      rows(current, 0, "", false, {
        table: target,
        filterColumn: "",
        filterValue: "",
      }),
    );
  }
  async function refreshCatalog(current: number) {
    const next = await api<Catalog>(
      `${root}/connections/${connection.current}/catalog`,
      token,
    );
    if (!active(current)) return;
    setCatalog(next);
    const index = next.tables.findIndex(
      (item) => item.schema === table?.schema && item.name === table?.name,
    );
    setTableIndex(index);
    setColumns([]);
    setResult(undefined);
    if (index >= 0)
      await rows(current, 0, sort, descending, { table: next.tables[index] });
  }
  const connectionForm = (
    <form
      className="remote-db-connect"
      onSubmit={(event) => {
        event.preventDefault();
        void run(connect);
      }}
    >
      <label>
        DB 종류
        <select
          aria-label="원격 DB 종류"
          value={engine}
          onChange={(event) => {
            setEngine(event.target.value);
            setPort(event.target.value === "postgres" ? "5432" : "3306");
          }}
        >
          <option value="postgres">PostgreSQL</option>
          <option value="mysql">MySQL</option>
        </select>
      </label>
      <label className="remote-db-check">
        <input
          type="checkbox"
          checked={dsnMode}
          onChange={(event) => setDsnMode(event.target.checked)}
        />
        URL / DSN으로 연결
      </label>
      {dsnMode ? (
        <label>
          연결 URL / DSN
          <input
            aria-label="DB 연결 URL"
            type="password"
            value={dsn}
            onChange={(event) => {
              const value = event.target.value;
              setDsn(value);
              try {
                const parsed = normalizeDatabaseDsn(value, engine);
                if (parsed.tls) {
                  setDsn(parsed.dsn);
                  setTls(parsed.tls);
                }
              } catch {
                /* Validate on submit. */
              }
            }}
            autoComplete="off"
            required
          />
          <span className="fine-print">
            PostgreSQL URL의 sslmode는 아래 TLS 설정에 반영됩니다.
          </span>
        </label>
      ) : (
        <>
          <label>
            호스트
            <input
              aria-label="DB 호스트"
              value={host}
              onChange={(event) => setHost(event.target.value)}
              required
            />
          </label>
          <label>
            포트
            <input
              aria-label="DB 포트"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(event) => setPort(event.target.value)}
              required
            />
          </label>
          <label>
            데이터베이스
            <input
              aria-label="원격 DB 이름"
              value={database}
              onChange={(event) => setDatabase(event.target.value)}
              required
            />
          </label>
          <label>
            사용자
            <input
              aria-label="DB 사용자"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
          <label>
            비밀번호
            <input
              aria-label="DB 비밀번호"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="off"
            />
          </label>
        </>
      )}
      <label>
        TLS
        <select
          aria-label="DB TLS"
          value={tls}
          onChange={(event) => setTls(event.target.value)}
        >
          <option value="verifyFull">인증서와 호스트 확인</option>
          <option value="verifyCa">인증기관 확인</option>
          <option value="required">암호화만 확인</option>
          <option value="disabled">사용 안 함</option>
        </select>
      </label>
      <label>
        내 기기의 CA 파일 경로 (선택)
        <input
          aria-label="DB CA 파일"
          value={ca}
          onChange={(event) => setCa(event.target.value)}
          placeholder="기본 시스템 인증기관 사용"
        />
      </label>
      <p>
        연결 정보는 이 기기에만 유지하며 문서에 저장하지 않습니다. 작업 폴더
        설정은 필요하지 않습니다.
      </p>
      <button className="primary" disabled={busy}>
        {busy ? "연결 확인 중…" : "DB에 연결"}
      </button>
    </form>
  );
  if (inline)
    return (
      <section
        className={`database-canvas${browsing ? " database-browser" : ""}`}
        aria-label={browsing ? "DB 테이블 탐색기" : "캔버스 SQL 클라이언트"}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div className="database-connection">
          <span>
            {catalog
              ? `${engine === "postgres" ? "PostgreSQL" : "MySQL"} · ${catalog.currentDatabase}`
              : "DB 연결 안 됨"}
          </span>
          <button
            disabled={busy || readOnly}
            onClick={() =>
              catalog
                ? void disconnect().catch((failure) =>
                    setError(failure.message),
                  )
                : setSettingsOpen(true)
            }
          >
            {catalog ? "연결 해제" : "DB 연결"}
          </button>
        </div>
        {browsing ? (
          <DatabaseBrowserView
            catalog={catalog}
            selected={tableIndex}
            columns={columns}
            result={displayedResult}
            resultTable={result ? resultTable : (snapshot?.table ?? "")}
            busy={busy}
            readOnly={readOnly}
            sort={sort}
            descending={descending}
            filterColumn={filterColumn}
            filterValue={filterValue}
            offset={offset}
            error={error}
            notice={notice}
            personal={session.personal}
            canPublish={session.editable}
            onSelect={chooseTable}
            onRefresh={() => void run(refreshCatalog)}
            onSort={(column) => {
              const direction = sort === column ? !descending : false;
              setSort(column);
              setDescending(direction);
              void run((current) => rows(current, 0, column, direction));
            }}
            onFilterColumn={setFilterColumn}
            onFilterValue={setFilterValue}
            onFilter={() => void run((current) => rows(current))}
            onPage={(offset) => void run((current) => rows(current, offset))}
            onPublish={publishResult}
          />
        ) : (
          <>
            <label className="database-query">
              SQL
              <textarea
                aria-label="캔버스 SQL"
                value={sql}
                spellCheck={false}
                readOnly={readOnly}
                onFocus={() => {
                  sqlFocused.current = true;
                }}
                onChange={(event) => setSql(event.target.value)}
                onBlur={() => {
                  sqlFocused.current = false;
                  if (!session.personal || !session.editable || readOnly)
                    return;
                  const current = session
                    .snapshot()
                    .objects.find((item) => item.id === object.id);
                  if (current && current.data.query !== sql)
                    try {
                      session.update(object.id, {
                        data: { ...current.data, query: sql },
                      });
                    } catch (failure) {
                      setError(
                        failure instanceof Error
                          ? failure.message
                          : "SQL 저장에 실패했습니다.",
                      );
                    }
                }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing &&
                    catalog &&
                    !busy &&
                    sql.trim() &&
                    !readOnly
                  ) {
                    event.preventDefault();
                    void run(query);
                  }
                }}
              />
            </label>
            <div className="database-actions">
              <button
                className="primary"
                disabled={!catalog || busy || !sql.trim() || readOnly}
                onClick={() => void run(query)}
              >
                SQL 실행
              </button>
              {querying ? (
                <button
                  onClick={() =>
                    void stop().catch((failure) => setError(failure.message))
                  }
                >
                  조회 취소
                </button>
              ) : null}
              <span>{busy ? "조회 중…" : "읽기 전용 · ⌘/Ctrl+Enter"}</span>
              {displayedResult && !session.personal ? (
                <button
                  disabled={!session.editable || busy || readOnly}
                  onClick={publishResult}
                >
                  팀 문서에 결과 고정
                </button>
              ) : null}
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            {displayedResult ? (
              <>
                <div className="database-result-label" role="status">
                  {displayedResult.rows.length}개 행 ·{" "}
                  {session.personal
                    ? result
                      ? "개인 조회 결과"
                      : "개인 문서 결과"
                    : result
                      ? "나만 보는 결과"
                      : "공유된 결과"}
                  {(result ? resultQuery : snapshot?.query) !== sql
                    ? " · 이전 실행 결과"
                    : ""}
                  {displayedResult.truncated
                    ? " · 크기 제한으로 일부만 표시"
                    : ""}
                </div>
                <div
                  className="database-result"
                  tabIndex={0}
                  aria-label="캔버스 SQL 결과"
                >
                  <table>
                    <thead>
                      <tr>
                        {displayedResult.columns.map((column, index) => (
                          <th key={index}>{column.name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {displayedResult.rows.map((row, index) => (
                        <tr key={index}>
                          {row.map((cell, column) => (
                            <td key={column}>
                              {cell === null ? (
                                <i>NULL</i>
                              ) : typeof cell === "object" ? (
                                JSON.stringify(cell)
                              ) : (
                                String(cell)
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!displayedResult.rows.length ? (
                    <p>조회 결과가 없습니다.</p>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="database-empty">
                {catalog
                  ? "SQL을 실행하면 여기에 결과가 표시됩니다."
                  : "DB에 연결하고 SQL을 실행하세요."}
              </p>
            )}
          </>
        )}
        <dialog
          ref={dialog}
          className="remote-db-dialog"
          aria-label="DB 연결 설정"
          onCancel={(event) => {
            event.preventDefault();
            setSettingsOpen(false);
          }}
        >
          <header>
            <h2>DB 연결 설정</h2>
            <button
              aria-label="연결 설정 닫기"
              onClick={() => setSettingsOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          {connectionForm}
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </dialog>
      </section>
    );
  return (
    <dialog
      ref={dialog}
      className="remote-db-dialog"
      aria-label="개인 DB 클라이언트"
      onCancel={(event) => {
        event.preventDefault();
        void close();
      }}
    >
      <header>
        <div>
          <h2>개인 DB 클라이언트</h2>
          <p>실행 위치: 내 기기 · 읽기 전용</p>
        </div>
        <button aria-label="연결 해제하고 닫기" onClick={() => void close()}>
          <X size={18} />
        </button>
      </header>
      {!catalog ? (
        connectionForm
      ) : (
        <>
          <div className="remote-db-toolbar">
            <strong>
              {engine === "postgres" ? "PostgreSQL" : "MySQL"} ·{" "}
              {catalog.currentDatabase}
            </strong>
            <button
              disabled={busy}
              onClick={() =>
                void disconnect().catch((failure) => setError(failure.message))
              }
            >
              DB 연결 해제
            </button>
          </div>
          <div className="remote-db-browse">
            <label>
              테이블
              <select
                aria-label="원격 DB 테이블"
                value={tableIndex}
                onChange={(event) => {
                  setTableIndex(Number(event.target.value));
                  setResult(undefined);
                  setColumns([]);
                  setSort("");
                  setFilterColumn("");
                  setOffset(0);
                }}
              >
                {catalog.tables.map((item, index) => (
                  <option key={`${item.schema}.${item.name}`} value={index}>
                    {item.schema}.{item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy || !table}
              onClick={() => void run((current) => rows(current))}
            >
              행 조회
            </button>
            <label>
              필터 열
              <select
                aria-label="DB 필터 열"
                value={filterColumn}
                onChange={(event) => setFilterColumn(event.target.value)}
              >
                <option value="">필터 없음</option>
                {columns.map((column) => (
                  <option key={column.name}>{column.name}</option>
                ))}
              </select>
            </label>
            <label>
              포함하는 값
              <input
                aria-label="DB 필터 값"
                value={filterValue}
                onChange={(event) => setFilterValue(event.target.value)}
                disabled={!filterColumn}
              />
            </label>
            <button
              disabled={busy || !table}
              onClick={() => void run((current) => rows(current))}
            >
              필터 적용
            </button>
          </div>
          {catalog.truncated ? (
            <p role="status">
              카탈로그 일부만 표시했습니다. 필요한 데이터베이스로 다시
              연결하세요.
            </p>
          ) : null}
          <details className="remote-db-sql">
            <summary>읽기 전용 SQL</summary>
            <label>
              SQL
              <textarea
                aria-label="원격 읽기 전용 SQL"
                value={sql}
                onChange={(event) => setSql(event.target.value)}
                spellCheck={false}
              />
            </label>
            <label>
              제한 시간 (ms)
              <input
                aria-label="DB 조회 제한 시간"
                type="number"
                min={1}
                max={30000}
                value={timeout}
                onChange={(event) => setTimeoutMs(Number(event.target.value))}
              />
            </label>
            <button
              disabled={busy || !sql.trim()}
              onClick={() => void run(query)}
            >
              SQL 조회
            </button>
            <button
              disabled={!busy}
              onClick={() =>
                void stop().catch((failure) => setError(failure.message))
              }
            >
              조회 취소
            </button>
          </details>
          {result ? (
            <>
              <div
                className="remote-db-result"
                tabIndex={0}
                aria-label="개인 DB 조회 결과"
              >
                <table>
                  <thead>
                    <tr>
                      {result.columns.map((column) => (
                        <th key={column.name}>
                          <div className="remote-db-column">
                            <button
                              disabled={busy || !table}
                              onClick={() => {
                                const direction =
                                  sort === column.name ? !descending : false;
                                setSort(column.name);
                                setDescending(direction);
                                void run((current) =>
                                  rows(current, 0, column.name, direction),
                                );
                              }}
                            >
                              {column.name}
                              {sort === column.name
                                ? descending
                                  ? " ↓"
                                  : " ↑"
                                : ""}
                            </button>
                            <small>{column.dataType}</small>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, index) => (
                      <tr key={index}>
                        {row.map((cell, column) => (
                          <td key={column}>
                            {cell === null ? (
                              <i>NULL</i>
                            ) : typeof cell === "object" ? (
                              JSON.stringify(cell)
                            ) : (
                              String(cell)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!result.rows.length ? <p>조건에 맞는 행이 없습니다.</p> : null}
              </div>
              <div className="remote-db-footer">
                <button
                  disabled={busy || offset === 0}
                  onClick={() =>
                    void run((current) =>
                      rows(current, Math.max(0, offset - 100)),
                    )
                  }
                >
                  이전 100행
                </button>
                <button
                  disabled={busy || result.rows.length < 100}
                  onClick={() =>
                    void run((current) => rows(current, offset + 100))
                  }
                >
                  다음 100행
                </button>
                {result.truncated ? (
                  <span role="status">
                    행·셀·결과 크기 제한으로 일부만 표시했습니다.
                  </span>
                ) : null}
                <button
                  disabled={!session.editable || busy}
                  onClick={publishResult}
                >
                  {session.personal
                    ? "개인 문서에 결과 고정"
                    : "팀 문서에 결과 고정"}
                </button>
              </div>
            </>
          ) : null}
        </>
      )}
      {busy ? (
        <p role="status">{querying ? "DB에서 조회 중…" : "요청 중…"}</p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </dialog>
  );
}
