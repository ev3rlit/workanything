import { useState } from "react";
import { orderedData, type TableData } from "../../dataObjects";
import type { CanvasObject } from "../../document";
import { errorText } from "../model";
import type { SurfaceProps } from "../types";
import { columns, editCell } from "./store";
export function Manager({
  props,
  table,
}: {
  props: SurfaceProps;
  table: CanvasObject;
}) {
  const [filter, search] = useState("");
  const [draft, edit] = useState<{
    source: CanvasObject;
    row: string;
    col: string;
    value: string;
  }>();
  const fields = columns(table);
  const rows = orderedData((table.data.table as TableData).rows).filter((r) =>
    Object.values(r.cells).some((s) =>
      s.toLowerCase().includes(filter.toLowerCase()),
    ),
  );
  return (
    <>
      <input
        type="search"
        aria-label="행 검색"
        placeholder="검색"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <div className="ade-generated-data">
        <table>
          <thead>
            <tr>
              {fields.map((c) => (
                <th key={c.id}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 125).map((r) => (
              <tr key={r.id}>
                {fields.map((c) => (
                  <td key={c.id}>
                    <button
                      type="button"
                      disabled={props.readOnly || !!table.data.locked}
                      aria-label={c.label + " " + (r.order + 1)}
                      onClick={() =>
                        edit({
                          source: table,
                          row: r.id,
                          col: c.id,
                          value: r.cells[c.id] ?? "",
                        })
                      }
                    >
                      {r.cells[c.id] || "—"}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 125 ? (
          <small>처음 125행 · 전체 {rows.length}행</small>
        ) : null}
      </div>
      {draft ? (
        <form
          className="ade-row"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              editCell(
                props.session,
                props.object,
                draft.source,
                draft.row,
                draft.col,
                draft.value,
              );
              edit(undefined);
              props.report("");
            } catch (e) {
              props.report(errorText(e));
            }
          }}
        >
          <label>
            {fields.find((c) => c.id === draft.col)?.label}
            <input
              aria-label="셀 값"
              autoFocus
              value={draft.value}
              onChange={(e) => edit({ ...draft, value: e.target.value })}
            />
          </label>
          <button type="button" onClick={() => edit(undefined)}>
            취소
          </button>
          <button
            className="ade-primary"
            type="submit"
            disabled={props.readOnly}
          >
            원본에 적용
          </button>
        </form>
      ) : null}
    </>
  );
}
