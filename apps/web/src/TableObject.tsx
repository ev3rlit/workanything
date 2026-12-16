import { useLayoutEffect, useRef, useState } from "react";
import type { DataProps } from "./ReviewObjects";
import {
  addDataObjects,
  createDataObject,
  orderedData,
  patchData,
  setCell,
  tableFromCsv,
  tableToCsv,
  visibleRows,
  type TableData,
} from "./dataObjects";
export function downloadText(
  name: string,
  text: string,
  mime = "text/plain;charset=utf-8",
) {
  const url = URL.createObjectURL(new Blob([text], { type: mime })),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function TableObject({
  object,
  session,
  preview,
  onEdit,
}: DataProps & { preview?: boolean; onEdit?: () => void }) {
  const table = (object.data.table ?? { columns: {}, rows: {} }) as TableData,
    [filter, setFilter] = useState(""),
    [sort, setSort] = useState(""),
    [descending, setDescending] = useState(false),
    [error, setError] = useState(""),
    columns = orderedData(table.columns),
    rows = visibleRows(table, filter, sort, descending);
  const pending = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (preview || !pending.current) return;
    const input = root.current?.querySelector<HTMLInputElement>(
      '[aria-label="' + CSS.escape(pending.current) + '"]',
    );
    pending.current = null;
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
    input?.select();
  }, [preview]);
  if (preview) {
    const visible = columns.slice(
      0,
      Math.min(8, Math.max(2, Math.floor((object.width - 24) / 60))),
    );
    const values = orderedData(table.rows);
    const shown = values.slice(
      0,
      Math.min(12, Math.max(1, Math.floor((object.height - 100) / 32))),
    );
    const more =
      visible.length < columns.length || shown.length < values.length;
    return (
      <div
        className="ade-table-read"
        onClick={(e) => {
          if (!onEdit || e.shiftKey || e.ctrlKey || e.metaKey) return;
          pending.current =
            (e.target as Element).closest<HTMLElement>("[data-cell]")?.dataset
              .cell ?? null;
          setFilter("");
          setSort("");
          setDescending(false);
          onEdit();
        }}
      >
        <table aria-label={object.title}>
          {more || object.title !== "표" ? (
            <caption>
              {object.title !== "표" ? object.title : null}
              {more ? (
                <small>
                  {values.length}행 · {columns.length}열
                </small>
              ) : null}
            </caption>
          ) : null}
          <thead>
            <tr>
              {visible.map((c) => (
                <th
                  scope="col"
                  key={c.id}
                  data-cell={"열 이름 " + c.id}
                  title={c.label}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                {visible.map((c) => (
                  <td
                    key={c.id}
                    title={r.cells?.[c.id]}
                    data-cell={"셀 " + r.id + " " + c.id}
                  >
                    {r.cells?.[c.id]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div ref={root} className="table-object">
      <div className="data-actions">
        <input
          aria-label="표 검색"
          placeholder="셀 내용 검색"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label="표 정렬 열"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="">원래 순서</option>
          {columns.map((column) => (
            <option key={column.id} value={column.id}>
              {column.label}
            </option>
          ))}
        </select>
        <button
          aria-pressed={descending}
          onClick={() => setDescending((value) => !value)}
        >
          {descending ? "내림차순" : "오름차순"}
        </button>
        <button
          onClick={() =>
            downloadText(
              `${object.title}.csv`,
              "\ufeff" + tableToCsv(table),
              "text/csv;charset=utf-8",
            )
          }
        >
          CSV 내보내기
        </button>
      </div>
      <div className="data-table-scroll">
        <table aria-label={object.title}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.id}>
                  <input
                    aria-label={`열 이름 ${column.id}`}
                    value={column.label}
                    disabled={!session.editable}
                    onChange={(e) =>
                      patchData(session, object.id, {
                        [`table.columns.${column.id}.label`]: e.target.value,
                      })
                    }
                  />
                </th>
              ))}
              <th>
                <span className="sr-only">행 작업</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((column) => (
                  <td key={column.id}>
                    <input
                      aria-label={`셀 ${row.id} ${column.id}`}
                      value={row.cells?.[column.id] ?? ""}
                      disabled={!session.editable}
                      onChange={(e) =>
                        setCell(
                          session,
                          object.id,
                          row.id,
                          column.id,
                          e.target.value,
                        )
                      }
                    />
                  </td>
                ))}
                <td>
                  <button
                    aria-label={`행 ${row.id} 삭제`}
                    disabled={!session.editable}
                    onClick={() =>
                      patchData(session, object.id, {
                        [`table.rows.${row.id}`]: undefined,
                      })
                    }
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="data-actions">
        <button
          disabled={!session.editable || Object.keys(table.rows).length >= 1000}
          onClick={() => {
            const id = crypto.randomUUID();
            patchData(session, object.id, {
              [`table.rows.${id}`]: {
                id,
                order:
                  Math.max(
                    -1,
                    ...orderedData(table.rows).map((row) => row.order),
                  ) + 1,
                cells: Object.fromEntries(
                  columns.map((column) => [column.id, ""]),
                ),
              },
            });
          }}
        >
          행 추가
        </button>
        <button
          disabled={!session.editable || columns.length >= 100}
          onClick={() => {
            const id = crypto.randomUUID();
            patchData(session, object.id, {
              [`table.columns.${id}`]: {
                id,
                label: `열 ${columns.length + 1}`,
                order: columns.length,
              },
            });
          }}
        >
          열 추가
        </button>
        <label className="data-file">
          CSV를 새 표로 가져오기
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="CSV 가져오기"
            disabled={!session.editable}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file
                .text()
                .then((source) => {
                  const data = tableFromCsv(source),
                    next = createDataObject(
                      "table",
                      object.x + 60,
                      object.y + 60,
                      Math.max(
                        0,
                        ...session.snapshot().objects.map((item) => item.z),
                      ) + 1,
                      file.name,
                    );
                  next.data.table = data;
                  addDataObjects(session, [next]);
                  setError("");
                })
                .catch((error) => setError(String(error)));
              event.target.value = "";
            }}
          />
        </label>
      </div>
      <p className="fine-print">
        {rows.length} / {Object.keys(table.rows).length}행 · 정렬과 검색은
        나에게만 적용됩니다. 가져오기는 원래 표를 보존합니다.
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
