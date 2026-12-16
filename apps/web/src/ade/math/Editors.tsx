import { useState } from "react";
import { Plus, Trash2, ChevronUp } from "lucide-react";
import { TextEntry, setFields, updateFields } from "../workbench";
import { fmt, gridSchema, matrix, codeSchema, type Code } from "./experiments";
import type { SurfaceProps } from "../types";

function MatrixGrid({ value, label }: { value: number[][]; label: string }) {
  const max = Math.max(1, ...value.flat().map(Math.abs));
  return (
    <div className="matrix-grid" aria-label={label} role="table">
      {value.map((row, i) => (
        <div key={i} role="row">
          {row.map((n, j) => (
            <span
              key={j}
              role="cell"
              style={{
                backgroundColor:
                  (n < 0 ? "rgba(205,81,42," : "rgba(37,89,214,") +
                  (Math.abs(n) / max) * 0.22 +
                  ")",
              }}
            >
              {fmt(n)}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
export function MatrixEditor({
  props,
  value,
}: {
  props: SurfaceProps;
  value: number[][];
}) {
  const { determinant, inverse, transpose } = matrix(value);
  const two = value.length === 2 && value[0].length === 2;
  const scale =
    95 / Math.max(1, ...value.map(([a, b]) => Math.abs(a) + Math.abs(b ?? 0)));
  const pt = (x: number, y: number) =>
    [
      140 + (value[0][0] * x + value[0][1] * y) * scale,
      117 - (value[1][0] * x + value[1][1] * y) * scale,
    ].join(",");
  return (
    <div className="ade-study-layout">
      <div>
        {two ? (
          <svg
            className="matrix-basis"
            aria-label="기저 변환"
            role="img"
            viewBox="0 0 280 234"
          >
            <path d="M0 117H280M140 0V234" stroke="#b9c8de" />
            <path
              d={"M140 117h" + scale + "v-" + scale + "h-" + scale + "Z"}
              fill="none"
              stroke="#a9b5c8"
              strokeDasharray="3 3"
            />
            <polygon
              points={[pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)].join(" ")}
              stroke="#9fbbff"
              fill="#2559d615"
            />
            <path
              d={"M140 117L" + pt(1, 0)}
              stroke="#2559d6"
              strokeWidth={2.1}
            />
            <path
              d={"M140 117L" + pt(0, 1)}
              stroke="#008879"
              strokeWidth={2.1}
            />
          </svg>
        ) : null}
        <MatrixGrid value={value} label="원 행렬" />
        {determinant !== null ? (
          <output>det A = {fmt(determinant)}</output>
        ) : null}
      </div>
      {props.editing ? (
        <div>
          <TextEntry
            label="행렬 원소"
            value={value.map((row) => row.join(" ")).join("\n")}
            lines={Math.min(8, Math.max(3, value.length))}
            report={props.report}
            disabled={props.readOnly}
            save={(text) => {
              const parsed = gridSchema.safeParse(
                text
                  .trim()
                  .split(/\n/)
                  .map((row) =>
                    row.trim()
                      ? row
                          .trim()
                          .split(/[\s,]+/)
                          .map(Number)
                      : [],
                  ),
              );
              if (!parsed.success)
                throw Error("한 줄에 한 행씩, 최대 8 × 8 숫자를 입력하세요.");
              matrix(parsed.data);
              updateFields(props, { matrix: parsed.data });
            }}
          />
          <small>전치</small>
          <MatrixGrid value={transpose} label="전치 행렬" />
          {inverse ? (
            <>
              <small>역행렬</small>
              <MatrixGrid value={inverse} label="역행렬" />
            </>
          ) : determinant === 0 ? (
            <small>역행렬 없음</small>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
export function Notebook({
  props,
  cells,
  output,
}: {
  props: SurfaceProps;
  cells: Code;
  output: unknown;
}) {
  const [edits, set] = useState<
    Record<string, { base: string; value: string }>
  >({});
  function remove(id: string) {
    set((draft) => {
      const next = { ...draft };
      delete next[id];
      return next;
    });
  }
  function apply(id: string) {
    const current = edits[id];
    if (!current || props.readOnly) return;
    if (current.base !== cells.find((c) => c.id === id)?.code) {
      props.report(
        "이 셀이 다른 곳에서 바뀌었습니다. 초안을 복사하거나 Esc로 최신 내용을 불러오세요.",
      );
      return;
    }
    if (save(cells.map((c) => (c.id === id ? { id, code: current.value } : c))))
      remove(id);
  }
  const values = (
    output as { values?: { value: number; id: string }[] } | undefined
  )?.values;
  function save(next: Code) {
    const parsed = codeSchema.safeParse(next);
    if (parsed.success) return setFields(props, { cells: parsed.data });
    else props.report("셀은 24개, 셀당 14,000자까지 저장할 수 있습니다.");
  }
  if (props.compact)
    return (
      <div className="math-cell-summary">
        {cells.slice(0, 5).map(({ id }, i) => (
          <div key={id}>
            <span>{i + 1}</span>
            <output aria-label={"셀 " + (i + 1) + " 결과"}>
              {values?.[i]?.id === id ? fmt(values[i].value) : "—"}
            </output>
          </div>
        ))}
        {cells.length > 5 ? <span>+{cells.length - 5}</span> : null}
      </div>
    );
  return (
    <div className="math-book">
      {props.editing ? (
        <small>TypeScript · inputs.x, a, b, c, previous → number</small>
      ) : null}
      {cells.map(({ id, code }, i) => (
        <section key={id}>
          <div>
            <span>{i + 1}</span>
            {props.editing ? (
              <textarea
                aria-label={"코드 셀 " + (i + 1)}
                readOnly={props.readOnly}
                rows={Math.max(2, Math.min(12, code.split("\n").length))}
                value={edits[id]?.value ?? code}
                spellCheck={false}
                maxLength={14000}
                data-draft={edits[id] ? "yes" : undefined}
                data-editor-escape={edits[id] ? "draft" : undefined}
                onChange={(e) =>
                  set({
                    ...edits,
                    [id]: {
                      base: edits[id]?.base ?? code,
                      value: e.target.value,
                    },
                  })
                }
                onBlur={() => apply(id)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && edits[id]) {
                    e.stopPropagation();
                    e.preventDefault();
                    remove(id);
                    props.report("");
                  }
                  if (
                    e.key === "Enter" &&
                    (e.ctrlKey || e.metaKey) &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <pre>{code}</pre>
            )}
            {props.editing && !props.readOnly ? (
              <div>
                {i > 0 ? (
                  <button
                    aria-label={"셀 " + (i + 1) + " 위로"}
                    onClick={() =>
                      save([
                        ...cells.slice(0, i - 1),
                        cells[i],
                        cells[i - 1],
                        ...cells.slice(i + 1),
                      ])
                    }
                  >
                    <ChevronUp size={14} />
                  </button>
                ) : null}
                {cells.length > 1 ? (
                  <button
                    aria-label={"셀 " + (i + 1) + " 삭제"}
                    onClick={() => save(cells.filter((c) => c.id !== id))}
                  >
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          {edits[id] && edits[id].base !== code ? (
            <small role="alert" className="math-conflict">
              다른 곳에서 수정됨 · Esc로 새로 읽기
            </small>
          ) : null}
          {!Object.keys(edits).length && values?.[i]?.id === id ? (
            <output aria-label={"셀 " + (i + 1) + " 결과"}>
              {fmt(values[i].value)}
            </output>
          ) : null}
        </section>
      ))}
      {props.editing && !props.readOnly ? (
        <button
          disabled={cells.length >= 24}
          onClick={() =>
            save([
              ...cells,
              { id: crypto.randomUUID(), code: "return inputs.previous" },
            ])
          }
        >
          <Plus size={15} />셀 추가
        </button>
      ) : null}
    </div>
  );
}
