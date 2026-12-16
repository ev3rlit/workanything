import { useEffect, useMemo, useRef, useState } from "react";
import { ChartScatter, FilePlus2, Square } from "lucide-react";
import { viewColumn, type Signals } from "./input";
import type { SurfaceProps } from "../types";
import type { CanvasObject } from "../../document";
import { ade, canonical, errorText } from "../model";
import { referenceIndex } from "../versions";
import { useInput } from "../channels/signals";
import { reading } from "../channels/usePorts";
import { channels } from "../channels/session";
import { published } from "../workflow/data";
import { TextEntry, updateFields, Workspace } from "../workbench";
import { pickSource, storeStudy } from "./archive";
import { Report } from "./Report";
import { recipe, type Recipe } from "./study";
import { Checks, Rows, Summary } from "./Findings";
import "./data.css";

const modes = {
  analyse: "분석",
  rows: "원본과 결과",
  check: "검사",
  reports: "보고서",
};
function options(objects: CanvasObject[]) {
  return [...referenceIndex(objects).values()].filter(
    (o) =>
      o.kind === "table" ||
      (o.kind === "database" && o.data.snapshot) ||
      (["text", "markdown", "code", "sticky"].includes(o.kind) &&
        o.text.includes(",") &&
        o.text.includes("\n")),
  );
}
export default function DataLab(props: SurfaceProps) {
  const {
    active,
    editing,
    object,
    objects,
    data,
    report,
    session,
    focusButton,
    readOnly,
  } = props;
  const [mode, view] = useState<keyof typeof modes>("analyse");
  const state = useInput(props);
  const signals = state.inputs as Signals;
  const [busy, work] = useState(false);
  const [selected, choose] = useState("");
  const controller = useRef<AbortController | null>(null);
  const refs = useMemo(() => options(objects), [objects]);
  const bound = objects.some(
    (o) =>
      o.kind === "connector" &&
      o.data.study === object.id &&
      o.data.toId === object.id &&
      o.data.fromId === data.sourceId,
  );
  const source = bound ? refs.find((o) => o.id === data.sourceId) : undefined;
  const input = channels(session)
    .list()
    .find((w) => w.target === object.id && w.input === "samples");
  const linked = !!input;
  const name = linked
    ? objects.find((o) => o.id === input.source)?.title
    : source?.title;
  const { sheet, r, study, error } = state.study ?? {
    r: recipe.parse({}),
    error: state.issue ?? "",
  };
  const current = useRef(study);
  current.current = study;
  const records = [...referenceIndex(objects).values()]
    .filter(
      (o) => ade(o)?.kind === "data-report" && ade(o)?.sourceId === object.id,
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const record = records.find((o) => o.id === selected) ?? records[0];
  useEffect(
    () => () => controller.current?.abort(),
    [session, active, object.id, readOnly],
  );
  function bind(id: string) {
    try {
      const item = refs.find((o) => o.id === id);
      const column = item ? viewColumn(published(item)) : "";
      pickSource(props, item, { ...r, column, group: "" });
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  function change(patch: Partial<Recipe>) {
    const parsed = recipe.safeParse({ ...r, ...patch });
    if (!parsed.success)
      throw Error(parsed.error.issues[0]?.message ?? "조건 확인");
    updateFields(props, { recipe: parsed.data });
  }
  function setOption(patch: Partial<Recipe>) {
    try {
      change(patch);
    } catch (e) {
      report(errorText(e));
    }
  }
  async function save() {
    if (!study || controller.current || readOnly || !active) return;
    const job = new AbortController();
    controller.current = job;
    work(true);
    report("");
    const proof = canonical([study.input, study.settings]);
    try {
      const item = await storeStudy(
        props,
        study,
        job.signal,
        () =>
          !!current.current &&
          canonical([current.current.input, current.current.settings]) ===
            proof,
        linked ? undefined : source,
      );
      choose(item.id);
      view("reports");
    } catch (e) {
      if (!job.signal.aborted) report(errorText(e));
    } finally {
      controller.current = null;
      work(false);
    }
  }
  const disabled = readOnly || busy;
  function numeric(
    key:
      | "min"
      | "max"
      | "filterLow"
      | "filterHigh"
      | "expected"
      | "tolerance"
      | "a"
      | "b",
    label: string,
  ) {
    const value = r[key];
    const linked =
      key === "a" || key === "b" ? reading(signals[key]) : undefined;
    return (
      <div className="ade-study-field">
        <span>{label}</span>
        {linked === undefined ? (
          <TextEntry
            value={value === null ? "" : String(value)}
            label={label}
            report={report}
            disabled={disabled}
            placeholder={value === null ? "—" : undefined}
            limit={30}
            save={(text) => {
              const empty = !text.trim();
              if (
                (empty && ["a", "b", "tolerance"].includes(key)) ||
                (!empty && !Number.isFinite(Number(text)))
              )
                throw Error("유한한 숫자를 입력하세요.");
              change({ [key]: empty ? null : Number(text) });
            }}
          />
        ) : (
          <output aria-label={label}>{linked}</output>
        )}
      </div>
    );
  }
  if (!editing)
    return (
      <div className="ade-study-static">
        {study ? (
          <Summary result={study} edit={false} />
        ) : (
          <>
            <ChartScatter size={34} strokeWidth={1.4} />
            <strong>{error || object.title}</strong>
          </>
        )}
      </div>
    );
  return (
    <>
      <Workspace name="데이터 작업" choices={modes} mode={mode} onChange={view}>
        {mode === "reports" && records.length ? (
          <select
            aria-label="저장한 분석"
            value={record.id}
            onChange={(e) => choose(e.target.value)}
          >
            {records.map((o, i) => (
              <option key={o.id} value={o.id}>
                {records.length - i} · {o.title}
              </option>
            ))}
          </select>
        ) : linked ? (
          <span>{name}</span>
        ) : (
          <select
            disabled={disabled}
            aria-label="분석 원본"
            value={source?.id ?? ""}
            onChange={(e) => bind(e.target.value)}
          >
            <option value="">원본 선택</option>
            {refs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </select>
        )}
        {busy ? (
          <button
            aria-label="저장 취소"
            onClick={() => controller.current?.abort()}
          >
            <Square size={14} />
          </button>
        ) : study && mode !== "reports" ? (
          <button
            className="ade-primary"
            disabled={readOnly}
            aria-label="보고서 저장"
            title="보고서 저장"
            onClick={() => void save()}
          >
            <FilePlus2 size={16} />
            보고서
          </button>
        ) : null}
        {focusButton}
      </Workspace>
      {mode === "reports" ? (
        <div className="ade-body">
          {record ? (
            <Report key={record.id} item={record} props={props} linked />
          ) : (
            <small>저장한 분석 없음</small>
          )}
        </div>
      ) : (
        <>
          {error ? (
            <div role="alert" className="ade-error">
              {error}
            </div>
          ) : null}
          {!sheet ? (
            <div className="ade-study-static">
              <ChartScatter size={36} strokeWidth={1.3} />
            </div>
          ) : mode === "rows" ? (
            study ? (
              <Rows result={study} />
            ) : null
          ) : (
            <div className="ade-data-study">
              <div className="ade-study-fields">
                {mode === "analyse" ? (
                  <>
                    {!linked ? (
                      <div className="ade-study-grid">
                        <label>
                          값
                          <select
                            aria-label="분석 열"
                            disabled={disabled}
                            value={r.column || viewColumn(sheet)}
                            onChange={(e) =>
                              setOption({
                                column: e.target.value,
                                group:
                                  e.target.value === r.group ? "" : r.group,
                              })
                            }
                          >
                            {sheet.columns.map((c) => (
                              <option key={c}>{c}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          분류
                          <select
                            aria-label="분류 열"
                            disabled={disabled}
                            value={r.group}
                            onChange={(e) =>
                              setOption({ group: e.target.value })
                            }
                          >
                            <option value="">없음</option>
                            {sheet.columns
                              .filter(
                                (c) => c !== (r.column || viewColumn(sheet)),
                              )
                              .map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                          </select>
                        </label>
                      </div>
                    ) : null}
                    <div className="ade-study-field">
                      <span>변환식</span>
                      <TextEntry
                        value={r.formula}
                        label="변환식"
                        disabled={disabled}
                        save={(formula) => change({ formula })}
                        report={report}
                      />
                    </div>
                    <div className="ade-study-grid">
                      {numeric("a", "a")}
                      {numeric("b", "b")}
                    </div>
                    <div className="ade-study-grid">
                      {numeric("filterLow", "입력 하한")}
                      {numeric("filterHigh", "입력 상한")}
                    </div>
                    <label>
                      누락값
                      <select
                        aria-label="누락값 처리"
                        disabled={disabled}
                        value={r.missing}
                        onChange={(e) =>
                          setOption({
                            missing: e.target.value as Recipe["missing"],
                          })
                        }
                      >
                        <option value="fail">오류로 표시</option>
                        <option value="omit">제외</option>
                        <option value="zero">0 대입</option>
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <div className="ade-study-grid">
                      {numeric("min", "결과 하한")}
                      {numeric("max", "결과 상한")}
                    </div>
                    <div className="ade-study-grid">
                      {numeric("expected", "기대 평균")}
                      {numeric("tolerance", "허용 오차")}
                    </div>
                    <label className="ade-row">
                      <input
                        type="checkbox"
                        checked={r.unique}
                        disabled={disabled}
                        onChange={(e) =>
                          setOption({ unique: e.target.checked })
                        }
                      />
                      중복 거부
                    </label>
                  </>
                )}
                <small>
                  보고서에 선택한 {study?.input.columns.length ?? 1}개 열의 원본{" "}
                  {sheet.rows.length}행 포함
                </small>
              </div>
              {study ? (
                mode === "check" ? (
                  <Checks result={study} />
                ) : (
                  <Summary result={study} edit />
                )
              ) : null}
            </div>
          )}
        </>
      )}
    </>
  );
}
