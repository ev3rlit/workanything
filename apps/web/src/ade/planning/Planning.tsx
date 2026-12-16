import { useEffect, useMemo, useState } from "react";
import { ClipboardList } from "lucide-react";
import { canonical, errorText } from "../model";
import { useInput } from "../channels/signals";
import { referenceIndex } from "../access";
import { Workspace, setFields } from "../workbench";
import type { SurfaceProps } from "../types";
import { AddTask, Brief, Decisions, Requirements } from "./Requirements";
import { InterfaceEditor } from "./InterfaceEditor";
import { Study, Deck } from "./Study";
import { Board, Gantt, Journey, MapEditor, Timeline } from "./Views";
import { requirements, lanes, type Requirement } from "./schedule";
import { modes, saveList, type Product, type View } from "./store";
import { traceOf } from "./trace";
import "./planning.css";

export default function Planning(props: SurfaceProps) {
  const {
    data,
    object,
    objects,
    session,
    editing,
    report,
    readOnly,
    active,
    compact,
  } = props;
  const [target, chooseTarget] = useState<"api" | "tables">("api");
  const [chosen, choose] = useState(""),
    [temporary, show] = useState<View>();
  const currentView = String(temporary ?? data.planningView);
  const view = Object.hasOwn(modes, currentView)
    ? (currentView as View)
    : "requirements";
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const parsed = useMemo(() => {
    try {
      return { rows: requirements(data.requirements) };
    } catch (error) {
      return { rows: [], error: errorText(error) };
    }
  }, [canonical(data.requirements)]);
  const rows = parsed.rows,
    item = rows.find((row) => row.id === chosen) ?? rows[0];
  const state = useInput(props);
  function change(mode: View) {
    report("");
    if (readOnly) show(mode);
    else if (setFields(props, { planningView: mode })) show(undefined);
  }
  function select(id: string, mode?: View) {
    choose(id);
    if (mode) change(mode);
  }
  function save(next: Requirement[], id?: string) {
    saveList(props, next);
    if (id) choose(id);
  }
  function edit(patch: Partial<Requirement>, id = item?.id) {
    if (!id || !rows.some((row) => row.id === id))
      throw Error("요구사항이 바뀌었습니다.");
    save(
      rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      id,
    );
  }
  function attempt(action: () => unknown) {
    try {
      void Promise.resolve(action()).catch((e) => report(errorText(e)));
    } catch (e) {
      report(errorText(e));
    }
  }
  const product: Product = {
    props,
    index,
    rows,
    item,
    change,
    select,
    save,
    edit,
    attempt,
  };
  const related = useMemo(
    () =>
      item &&
      editing &&
      active &&
      ["requirements", "journey", "test", "decisions"].includes(view)
        ? traceOf(objects, object.id, item).ids
        : [],
    [object.id, objects, editing, active, item, view],
  );
  useEffect(() => {
    if (!related.length) return;
    const emit = (ids: string[]) =>
      window.dispatchEvent(
        new CustomEvent("workanything:trace", {
          detail: { canvasId: session.canvasId, owner: object.id, ids },
        }),
      );
    emit(related);
    return () => {
      emit([]);
    };
  }, [canonical(related), session, object.id]);
  if (parsed.error) return <small role="alert">{parsed.error}</small>;
  if (!editing)
    return (
      <article className="ade-work-preview product-plan">
        <div className="ade-row">
          <ClipboardList size={compact ? 26 : 16} />
          <strong>{object.title}</strong>
        </div>
        {!compact && data.brief ? (
          <p>{String(data.brief).slice(0, 180)}</p>
        ) : null}
        {rows.length ? (
          <>
            <div className="product-progress">
              <i
                style={{
                  width:
                    (100 * rows.filter((r) => r.lane === "done").length) /
                      rows.length +
                    "%",
                }}
              />
            </div>
            {view === "schedule" && !compact && state.estimate ? (
              <Gantt product={product} estimate={state.estimate} preview />
            ) : (
              rows.slice(0, compact ? 2 : 6).map((row) => (
                <div className="product-summary" key={row.id}>
                  <span>{row.title}</span>
                  <small>{lanes[row.lane]}</small>
                </div>
              ))
            )}
          </>
        ) : null}
      </article>
    );
  const scene = () => {
    switch (view) {
      case "requirements":
        return <Requirements product={product} />;
      case "prd":
        return <Brief product={product} />;
      case "journey":
        return <Journey product={product} />;
      case "board":
        return <Board product={product} />;
      case "schedule":
        return rows.length ? (
          <Timeline product={product} />
        ) : (
          <AddTask product={product} />
        );
      case "flow":
      case "architecture":
      case "mind":
        return <MapEditor product={product} mode={view} />;
      case "interfaces":
        return <InterfaceEditor product={product} tab={target} />;
      case "present":
        return <Deck product={product} />;
      case "test":
        return <Study key={item?.id} product={product} />;
      case "decisions":
        return <Decisions key={item?.id} product={product} />;
    }
  };
  return (
    <>
      <Workspace name="기획 작업" choices={modes} mode={view} onChange={change}>
        {view === "interfaces" ? (
          <select
            aria-label="설계 대상"
            value={target}
            onChange={(e) => chooseTarget(e.target.value as "api" | "tables")}
          >
            <option value="api">API</option>
            <option value="tables">데이터베이스</option>
          </select>
        ) : null}
        {item && ["decisions", "test"].includes(view) ? (
          <select
            aria-label="요구사항 선택"
            value={item.id}
            onChange={(e) => select(e.target.value)}
          >
            {rows.map((r) => (
              <option value={r.id} key={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        ) : null}
        {props.focusButton}
      </Workspace>
      <div className="ade-body product-plan" data-view={view} key={view}>
        {scene()}
      </div>
    </>
  );
}
