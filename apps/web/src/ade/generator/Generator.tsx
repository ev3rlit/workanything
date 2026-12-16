import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Blocks,
  Check,
  Download,
  Link2,
  Table2,
  Upload,
} from "lucide-react";
import {
  defineTool,
  readTool,
  toolFields,
  type ToolKind,
  type ToolSpec,
} from "@workanything/ade-sdk/tool";
import { revealObject } from "../../objectSearch";
import ColorPalette from "../../ColorPalette";
import { ade, canonical, download, errorText } from "../model";
import type { SurfaceProps } from "../types";
import { referenceIndex } from "../versions";
import { Sparkline } from "../widgets";
import { sheetCsv } from "../workflow/data";
import { channels } from "../channels/session";
import { useInput } from "../channels/signals";
import { applySheet, columns, connectSource, saveRecipe } from "./store";
import { assign, createRecipe, recipes, setting, spec, text } from "./spec";
import { Manager } from "./Manager";
import { Sprites } from "./Sprites";
import "./tools.css";

function Create({ props }: { props: SurfaceProps }) {
  const { session, object, report, readOnly } = props;
  const [prompt, write] = useState("");
  const file = useRef<HTMLInputElement>(null);
  function make(start: () => ToolSpec) {
    try {
      saveRecipe(session, object, start(), prompt);
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  return (
    <form
      className="ade-body ade-tool-create"
      onSubmit={(e) => {
        e.preventDefault();
        make(() => createRecipe(prompt));
      }}
    >
      <fieldset disabled={readOnly}>
        <div className="ade-tool-request">
          <textarea
            data-ade-autofocus
            aria-label="만들 도구"
            placeholder="예시  RPG 경험치 곡선, 기본값 100, 성장률 1.25"
            value={prompt}
            maxLength={1000}
            rows={3}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !e.shiftKey
              ) {
                e.preventDefault();
                if (prompt.trim()) make(() => createRecipe(prompt));
              }
            }}
            onChange={(e) => write(e.target.value)}
          />
          <button
            type="submit"
            aria-label="도구 생성"
            title="생성 · Enter"
            disabled={!prompt.trim()}
            className="ade-primary"
          >
            <ArrowUp size={17} />
          </button>
        </div>
        <div className="ade-row">
          <select
            aria-label="도구 유형"
            value=""
            onChange={(e) => {
              const k = e.target.value as ToolKind;
              make(() => defineTool(k, recipes[k]));
            }}
          >
            <option value="" disabled>
              유형 선택
            </option>
            {(Object.keys(recipes) as ToolKind[]).map((k) => (
              <option key={k} value={k}>
                {recipes[k]}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => file.current?.click()}>
            <Upload size={15} />
            도구 가져오기
          </button>
          <input
            style={{ display: "none" }}
            type="file"
            aria-label="도구 파일"
            ref={file}
            accept=".json"
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!f) return;
              try {
                if (f.size > 65536)
                  throw Error("도구 정의는 64 KiB까지 열 수 있습니다.");
                const raw: unknown = JSON.parse(await f.text());
                make(() => readTool(raw));
              } catch (err) {
                report(errorText(err));
              }
            }}
          />
        </div>
      </fieldset>
    </form>
  );
}
export default function Generator(props: SurfaceProps) {
  const { object, session, data, readOnly, editing, report, objects } = props;
  const model = channels(session);
  const snapshot = useInput(props);
  const recipe = spec(data);
  const sourceList = (
    recipe && ["conversion", "manager", "sprites"].includes(recipe.kind)
      ? [...referenceIndex(objects).values()]
      : []
  ).filter((o) =>
    recipe?.kind === "sprites"
      ? o.kind === "image" || ade(o)?.tool === "art"
      : o.kind === "table",
  );
  const source = sourceList.find((o) => o.id === data.sourceId);
  const [draft, show] = useState<ToolSpec>();
  const [selected, remember] = useState("");
  const [saving, setSaving] = useState(false);
  const pointer = useRef("");
  useEffect(() => {
    if (!editing || readOnly) {
      if (pointer.current) model.previewTool(object.id);
      pointer.current = "";
      show(undefined);
    }
    return () => {
      if (pointer.current) model.previewTool(object.id);
    };
  }, [editing, readOnly, object.id, model]);
  const result = objects.find((o) => o.id === selected);
  const live = snapshot.generated;
  const output = live?.output;
  const current = draft ?? live?.spec ?? recipe;
  if (!editing && !recipe)
    return (
      <article className="ade-preview">
        <div>
          <Blocks size={18} />
          <strong>{object.title}</strong>
        </div>
      </article>
    );
  if (!recipe || !current) return <Create props={props} />;
  const kind = recipe.kind,
    fields = toolFields(kind);
  const change = (apply: () => void) => {
    try {
      apply();
      report("");
    } catch (e) {
      report(errorText(e).slice(0, 480));
    }
  };
  function release() {
    pointer.current = "";
    show(undefined);
    model.previewTool(object.id);
  }
  function set(key: string, value: number, preview = false) {
    if (!recipe || readOnly) return;
    try {
      if (pointer.current && pointer.current !== canonical(recipe))
        throw Error("같은 도구가 변경되었습니다.");
      const updated = assign(recipe, { [key]: value });
      if (preview) {
        model.previewTool(object.id, updated);
        show(updated);
      } else {
        pointer.current = "";
        show(undefined);
        saveRecipe(session, object, updated);
      }
      report("");
    } catch (e) {
      release();
      report(errorText(e));
    }
  }
  const needsSource = ["conversion", "manager", "sprites"].includes(kind);
  const missing = needsSource && !source && !snapshot.inputs.x?.packet;
  const resultLabel =
    kind === "probability" && output?.last !== undefined
      ? (output.last * 100).toLocaleString("ko-KR", {
          maximumFractionDigits: 4,
        }) + "%"
      : output?.last?.toLocaleString("ko-KR", { maximumFractionDigits: 5 });
  const generated = output?.samples ? (
    <div className="ade-tool-plot">
      <output
        data-value={resultLabel}
        aria-label={kind === "probability" ? "목표 달성 확률" : "마지막 값"}
      >
        {resultLabel}
      </output>
      {kind === "experience" ? (
        <small>Lv. {output.sheet.rows.length}</small>
      ) : null}
      <Sparkline
        label={recipe.title + " 그래프"}
        height={88}
        values={output.samples}
      />
    </div>
  ) : output?.colors ? (
    <div className="ade-tool-swatches" aria-label="생성 팔레트">
      {output.colors.map((color, i) => (
        <i
          key={i}
          title={color}
          aria-label={color}
          role="img"
          style={{ background: color }}
        />
      ))}
    </div>
  ) : kind === "sprites" && source ? (
    <Sprites props={props} item={source} spec={current} />
  ) : null;
  if (!editing)
    return (
      <article
        className="ade-preview ade-tool-preview"
        data-minimal={props.compact}
      >
        <div>
          <Blocks size={18} />
          <strong>{object.title}</strong>
        </div>
        {generated}
        {snapshot.issue ? <p>{snapshot.issue}</p> : null}
        {!props.compact && kind === "manager" && source && output ? (
          <p>
            {source.title} · {output.sheet.rows.length}행
          </p>
        ) : null}
      </article>
    );
  return (
    <div className="ade-body ade-tool-work">
      {needsSource && !snapshot.inputs.x?.packet ? (
        <div className="ade-row">
          <label>
            입력
            <select
              aria-label="입력 오브젝트"
              disabled={readOnly}
              value={source?.id ?? ""}
              onChange={(e) => {
                const next = sourceList.find((o) => o.id === e.target.value);
                change(() =>
                  connectSource(session, object, next, columns(next)[0]?.label),
                );
              }}
            >
              <option value="">{kind === "sprites" ? "이미지" : "표"}</option>
              {sourceList.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          </label>
          {kind === "conversion" && source ? (
            <label>
              열
              <select
                aria-label="입력 열"
                value={String(data.column ?? "")}
                disabled={readOnly}
                onChange={(e) =>
                  change(() =>
                    connectSource(session, object, source, e.target.value),
                  )
                }
              >
                {columns(source).map((col) => (
                  <option key={col.id} value={col.label}>
                    {col.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
      {generated}
      {kind === "formula" ? (
        <form
          className="ade-row"
          onSubmit={async (e) => {
            e.preventDefault();
            const expression = String(
              new FormData(e.currentTarget).get("expression"),
            );
            try {
              (await import("../math/expression")).expression(expression);
              saveRecipe(session, object, readTool({ ...recipe, expression }));
              report("");
            } catch (e) {
              report(errorText(e));
            }
          }}
        >
          <label>
            f(x)
            <input
              aria-label="수식"
              name="expression"
              disabled={readOnly}
              key={recipe.expression}
              defaultValue={recipe.expression ?? "a*sin(x)+b"}
            />
          </label>
          <button aria-label="수식 적용" type="submit" disabled={readOnly}>
            <Check size={15} />
          </button>
        </form>
      ) : null}
      {kind === "palette" && !readOnly ? (
        <ColorPalette
          value={recipe.color ?? "#2559d6"}
          onSelect={(color) =>
            change(() => saveRecipe(session, object, { ...recipe, color }))
          }
        />
      ) : null}
      {kind === "manager" && source ? (
        <Manager key={source.id} props={props} table={source} />
      ) : null}
      {snapshot.issue && !missing ? (
        <div role="alert">{snapshot.issue}</div>
      ) : null}
      {fields.map(([key, [min, max, step]]) => {
        const linked =
          snapshot.inputs[key] && snapshot.inputs[key].status !== "unlinked";
        const value = setting(current, key);
        const title = text[key];
        return (
          <div className="ade-tool-field" key={key}>
            <span>{title}</span>
            <input
              type="range"
              aria-label={title}
              min={min}
              max={max}
              step={step}
              value={value}
              disabled={readOnly || linked}
              onPointerDown={(e) => {
                pointer.current = canonical(recipe);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerUp={(e) => {
                if (pointer.current) set(key, e.currentTarget.valueAsNumber);
              }}
              onPointerCancel={release}
              onLostPointerCapture={() => {
                if (pointer.current) release();
              }}
              onChange={(e) =>
                set(key, e.currentTarget.valueAsNumber, !!pointer.current)
              }
            />
            {linked ? (
              <output>
                <Link2 size={13} />
                {value}
              </output>
            ) : (
              <input
                type="number"
                key={String(value)}
                aria-label={title + " 입력"}
                min={min}
                max={max}
                step={step}
                disabled={readOnly}
                defaultValue={value}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape")
                    e.currentTarget.value = String(value);
                }}
                onBlur={(e) => {
                  if (
                    !e.currentTarget.validity.valid ||
                    !Number.isFinite(e.currentTarget.valueAsNumber)
                  ) {
                    e.currentTarget.value = String(value);
                    report(title + "의 범위와 간격을 확인하세요.");
                    return;
                  }
                  if (e.currentTarget.valueAsNumber !== value)
                    set(key, e.currentTarget.valueAsNumber);
                }}
              />
            )}
          </div>
        );
      })}
      <div className="ade-row ade-tool-actions">
        {output && kind !== "manager" && !missing ? (
          <button
            disabled={readOnly || !!draft || saving}
            className="ade-primary"
            onClick={() => {
              setSaving(true);
              report("");
              void applySheet(session, object, output.sheet)
                .then((o) => remember(o.id))
                .catch((e) => report(errorText(e)))
                .finally(() => setSaving(false));
            }}
          >
            <Table2 size={15} />
            표로 적용
          </button>
        ) : null}
        {result ? (
          <button onClick={() => revealObject(result.id)}>
            {result.title}
            <ArrowUpRight size={14} />
          </button>
        ) : null}
        <details>
          <summary>
            <Download size={15} />
            내보내기
          </summary>
          {output && !missing ? (
            <>
              <button
                onClick={() =>
                  download(
                    kind + ".csv",
                    sheetCsv(output.sheet),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                CSV
              </button>
              <button
                onClick={() =>
                  download(
                    kind + ".json",
                    JSON.stringify(output.sheet, null, 2),
                  )
                }
              >
                JSON
              </button>
            </>
          ) : null}
          <button
            onClick={() =>
              download(kind + ".wa-tool.json", JSON.stringify(recipe, null, 2))
            }
          >
            도구 정의
          </button>
        </details>
      </div>
      {output && kind !== "manager" && !missing ? (
        <details>
          <summary>결과 {output.sheet.rows.length}행</summary>
          <div className="ade-generated-data">
            <table>
              <thead>
                <tr>
                  {output.sheet.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {output.sheet.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, n) => (
                      <td key={n}>{String(cell ?? "")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}
