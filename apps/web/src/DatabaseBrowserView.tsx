import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { DatabaseCatalog, DatabaseResult } from "./RemoteDatabasePanel";

type Props = {
  catalog?: DatabaseCatalog;
  selected: number;
  columns: { name: string; dataType: string; nullable: boolean }[];
  result?: DatabaseResult;
  resultTable: string;
  busy: boolean;
  readOnly: boolean;
  sort: string;
  descending: boolean;
  filterColumn: string;
  filterValue: string;
  offset: number;
  error: string;
  notice: string;
  personal: boolean;
  canPublish: boolean;
  onSelect: (index: number) => void;
  onRefresh: () => void;
  onSort: (column: string) => void;
  onFilterColumn: (column: string) => void;
  onFilterValue: (value: string) => void;
  onFilter: () => void;
  onPage: (offset: number) => void;
  onPublish: () => void;
};

export default function DatabaseBrowserView(props: Props) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"rows" | "columns">("rows");
  const tables = (props.catalog?.tables ?? [])
    .map((table, index) => ({ ...table, index }))
    .filter((table) =>
      `${table.schema}.${table.name}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
    );
  const schemas = [...new Set(tables.map((table) => table.schema))];
  const selected = props.catalog?.tables[props.selected];
  const canRead = Boolean(props.catalog && selected && !props.readOnly);
  return (
    <div className="database-browser-layout">
      <nav className="database-browser-list" aria-label="DB 테이블 목록">
        <div className="database-browser-search">
          <label>
            테이블 검색
            <input
              aria-label="테이블 검색"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="스키마 또는 테이블"
              disabled={!props.catalog}
            />
          </label>
          <div className="database-browser-list-heading">
            <span>
              {props.catalog ? `${tables.length}개 테이블·뷰` : "연결 대기"}
            </span>
            <button
              aria-label="테이블 목록 새로고침"
              title="테이블 목록 새로고침"
              disabled={!props.catalog || props.busy || props.readOnly}
              onClick={props.onRefresh}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>
        <div className="database-browser-tree">
          {schemas.map((schema) => (
            <details key={schema} open>
              <summary title={schema}>{schema}</summary>
              <div>
                {tables
                  .filter((table) => table.schema === schema)
                  .map((table) => (
                    <button
                      key={table.index}
                      aria-label={`${table.schema}.${table.name}`}
                      aria-pressed={props.selected === table.index}
                      disabled={props.readOnly}
                      onClick={() => props.onSelect(table.index)}
                    >
                      <span>{table.name}</span>
                      <small>
                        {table.kind.toLowerCase().includes("view")
                          ? "뷰"
                          : "테이블"}
                      </small>
                    </button>
                  ))}
              </div>
            </details>
          ))}
          {!tables.length && props.catalog ? (
            <p>
              {search
                ? "검색에 맞는 테이블이 없습니다."
                : "조회할 테이블이 없습니다."}
            </p>
          ) : null}
          {props.catalog?.truncated ? <p>목록 일부만 표시했습니다.</p> : null}
        </div>
      </nav>
      <section className="database-browser-detail" aria-label="선택한 테이블">
        <header>
          <strong>
            {selected
              ? `${selected.schema}.${selected.name}`
              : props.resultTable || "테이블을 선택하세요"}
          </strong>
          <div className="database-browser-tabs">
            <button
              aria-pressed={view === "rows"}
              onClick={() => setView("rows")}
            >
              행 데이터
            </button>
            <button
              aria-pressed={view === "columns"}
              onClick={() => setView("columns")}
            >
              컬럼 구조
            </button>
          </div>
        </header>
        {view === "rows" ? (
          <form
            className="database-browser-filter"
            onSubmit={(event) => {
              event.preventDefault();
              props.onFilter();
            }}
          >
            <select
              aria-label="탐색 필터 열"
              value={props.filterColumn}
              onChange={(event) => props.onFilterColumn(event.target.value)}
              disabled={!canRead || props.busy}
            >
              <option value="">필터 없음</option>
              {props.columns.map((column) => (
                <option key={column.name} value={column.name}>
                  {column.name}
                </option>
              ))}
            </select>
            <input
              aria-label="탐색 필터 값"
              value={props.filterValue}
              onChange={(event) => props.onFilterValue(event.target.value)}
              disabled={!canRead || !props.filterColumn || props.busy}
              placeholder="포함하는 값"
            />
            <button disabled={!canRead || props.busy}>필터 적용</button>
          </form>
        ) : null}
        {props.error ? (
          <p className="field-error" role="alert">
            {props.error}
          </p>
        ) : null}
        {props.busy ? (
          <p className="database-browser-status" role="status">
            테이블을 불러오는 중…
          </p>
        ) : null}
        {view === "columns" ? (
          <div
            className="database-result"
            tabIndex={0}
            aria-label="테이블 컬럼 구조"
          >
            <table>
              <thead>
                <tr>
                  <th>컬럼</th>
                  <th>타입</th>
                  <th>NULL 허용</th>
                </tr>
              </thead>
              <tbody>
                {props.columns.map((column) => (
                  <tr key={column.name}>
                    <td>{column.name}</td>
                    <td>{column.dataType}</td>
                    <td>{column.nullable ? "예" : "아니요"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!props.columns.length ? (
              <p>연결 후 테이블을 선택하면 구조를 표시합니다.</p>
            ) : null}
          </div>
        ) : props.result ? (
          <div
            className="database-result"
            tabIndex={0}
            aria-label="테이블 행 데이터"
          >
            <table>
              <thead>
                <tr>
                  {props.result.columns.map((column, index) => (
                    <th
                      key={index}
                      aria-sort={
                        props.sort === column.name
                          ? props.descending
                            ? "descending"
                            : "ascending"
                          : "none"
                      }
                    >
                      <button
                        disabled={!canRead || props.busy}
                        aria-label={`${column.name} 정렬`}
                        onClick={() => props.onSort(column.name)}
                      >
                        {column.name}
                        {props.sort === column.name
                          ? props.descending
                            ? " ↓"
                            : " ↑"
                          : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {props.result.rows.map((row, index) => (
                  <tr key={index}>
                    {row.map((cell, index) => (
                      <td key={index}>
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
            {!props.result.rows.length ? (
              <p>조건에 맞는 행이 없습니다.</p>
            ) : null}
          </div>
        ) : (
          <p className="database-empty">
            {props.catalog
              ? "왼쪽 목록에서 테이블을 선택하세요."
              : "DB에 연결하면 테이블 목록을 표시합니다."}
          </p>
        )}
        <footer className="database-browser-footer">
          {view === "rows" ? (
            <div>
              <button
                disabled={!canRead || props.busy || props.offset === 0}
                onClick={() => props.onPage(Math.max(0, props.offset - 100))}
              >
                이전 100행
              </button>
              <button
                disabled={
                  !canRead ||
                  props.busy ||
                  !props.result ||
                  props.result.rows.length < 100
                }
                onClick={() => props.onPage(props.offset + 100)}
              >
                다음 100행
              </button>
              <button
                disabled={
                  !props.result ||
                  !props.canPublish ||
                  props.busy ||
                  props.readOnly
                }
                onClick={props.onPublish}
              >
                {props.personal
                  ? "개인 문서에 결과 고정"
                  : "팀 문서에 결과 고정"}
              </button>
            </div>
          ) : null}
          <span role="status">
            {view === "columns"
              ? `${props.columns.length}개 컬럼`
              : props.notice || "조회 결과는 내 기기에만 표시됩니다."}
            {view === "rows" && props.result?.truncated
              ? " · 결과 제한에 도달했습니다."
              : ""}
          </span>
        </footer>
      </section>
    </div>
  );
}
