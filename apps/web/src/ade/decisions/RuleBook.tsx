import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowRight, Plus, Trash2, X } from "lucide-react";
import {
  readDecision,
  type Decision,
  type Condition,
  type Choice,
  type Transition,
} from "@workanything/ade-sdk/decision";
import { errorText } from "../model";
import { domain, number, symbols, type Fields } from "./logic";
import "./rules.css";

export type BookProps = {
  fields: Fields;
  labels: Record<string, string>;
  table: Decision;
  disabled: boolean;
  choice?: Choice;
  previous?: string;
  values?: Record<string, number>;
  allowFrom?: boolean;
  readOnly?: boolean;
  apply: (value: Decision) => void;
  report: (message: string) => void;
  title: string;
  extra?: (action: string) => ReactNode;
};
function IconButton({
  label,
  disabled,
  children,
  click,
}: {
  label: string;
  disabled?: boolean;
  children: ReactNode;
  click: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={click}
    >
      {children}
    </button>
  );
}
export function RuleBook({
  fields,
  labels,
  table,
  disabled,
  apply,
  report,
  title,
  choice,
  values,
  previous,
  allowFrom = false,
  readOnly = false,
  extra,
}: BookProps) {
  const { rules, otherwise } = table;
  const Row = readOnly ? "div" : "button";
  const [picked, select] = useState("");
  const current = rules.findIndex((r) => r.id === picked);
  const active = choice?.index;
  const action = (
    value: string,
    update: (next: string) => void,
    caption: string,
    empty = false,
  ) => (
    <select
      aria-label={caption}
      disabled={disabled}
      value={value}
      onChange={(event) => update(event.currentTarget.value)}
    >
      {empty ? <option value="">모든 상태</option> : null}
      {Object.entries(labels).map(([k, name]) => (
        <option key={k} value={k}>
          {name}
        </option>
      ))}
    </select>
  );
  function save(value: Decision, id?: string) {
    if (disabled) return;
    try {
      apply(readDecision(value, domain(fields, labels)));
      if (id !== undefined) select(id);
    } catch (error) {
      report(errorText(error));
    }
  }
  function change(index: number, patch: Partial<Transition>) {
    save({
      ...table,
      rules: rules.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    });
  }
  function arrange(index: number, delta: number) {
    const sorted = rules.slice(),
      next = index + delta;
    if (!sorted[next]) return;
    sorted.splice(next, 0, ...sorted.splice(index, 1));
    save({ ...table, rules: sorted });
  }
  const initial = (name = Object.keys(fields)[0]): Condition => ({
    field: name,
    op: "ge",
    value: fields[name].initial,
  });
  const add = () => {
    const id = "r" + crypto.randomUUID().slice(0, 10);
    save(
      {
        ...table,
        rules: [
          ...rules,
          { id, all: [initial()], then: Object.keys(labels)[0] },
        ],
      },
      id,
    );
  };
  const describe = (t: Condition) =>
    fields[t.field].label +
    " " +
    symbols[t.op] +
    " " +
    number(t.value) +
    (fields[t.field].unit ?? "");
  function editor(rule: Transition, index: number) {
    return (
      <fieldset disabled={disabled} className="ade-transition">
        {allowFrom ? (
          <label>
            이전 상태
            {action(
              rule.from ?? "",
              (from) => change(index, { from: from || undefined }),
              "이전 상태",
              true,
            )}
          </label>
        ) : null}
        {rule.all.map((test, k) => {
          const metadata = fields[test.field];
          const set = (patch: Partial<Condition>) =>
            change(index, {
              all: rule.all.map((t, n) => (n === k ? { ...t, ...patch } : t)),
            });
          return (
            <div key={k} className="ade-rule-test">
              <select
                aria-label={"변수 " + (k + 1)}
                value={test.field}
                onChange={(e) => set(initial(e.currentTarget.value))}
              >
                {Object.entries(fields).map(([id, field]) => (
                  <option key={id} value={id}>
                    {field.label}
                  </option>
                ))}
              </select>
              <select
                aria-label={"비교 " + (k + 1)}
                value={test.op}
                onChange={(e) =>
                  set({ op: e.currentTarget.value as Condition["op"] })
                }
              >
                {Object.entries(symbols).map(([id, mark]) => (
                  <option key={id} value={id}>
                    {mark}
                  </option>
                ))}
              </select>
              <input
                key={test.field + test.value}
                type="number"
                aria-label={"기준값 " + (k + 1)}
                defaultValue={test.value}
                min={metadata.range[0]}
                max={metadata.range[1]}
                step={metadata.step}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.currentTarget.value = String(test.value);
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  const val = e.currentTarget.valueAsNumber;
                  if (
                    !Number.isFinite(val) ||
                    val < metadata.range[0] ||
                    val > metadata.range[1]
                  ) {
                    report(metadata.label + " · " + metadata.range.join(" ~ "));
                    e.currentTarget.value = String(test.value);
                  } else if (val !== test.value) set({ value: val });
                }}
              />
              {rule.all.length > 1 ? (
                <IconButton
                  label={"조건 삭제 " + (k + 1)}
                  click={() =>
                    change(index, { all: rule.all.filter((_, j) => j !== k) })
                  }
                >
                  <X size={14} />
                </IconButton>
              ) : null}
            </div>
          );
        })}
        <div className="ade-rule-actions">
          <IconButton
            label="조건 추가"
            disabled={rule.all.length >= 6}
            click={() => change(index, { all: [...rule.all, initial()] })}
          >
            <Plus size={14} />
          </IconButton>
          <ArrowRight size={14} />
          {action(rule.then, (then) => change(index, { then }), "해당할 때")}
          {extra?.(rule.then)}
          <IconButton
            label="우선순위 높이기"
            disabled={!index}
            click={() => arrange(index, -1)}
          >
            <ArrowUp size={14} />
          </IconButton>
          <IconButton
            label="우선순위 낮추기"
            disabled={index === rules.length - 1}
            click={() => arrange(index, 1)}
          >
            <ArrowDown size={14} />
          </IconButton>
          <IconButton
            label="분기 삭제"
            click={() =>
              save(
                { ...table, rules: rules.filter((r) => r.id !== rule.id) },
                "",
              )
            }
          >
            <Trash2 size={14} />
          </IconButton>
        </div>
      </fieldset>
    );
  }
  return (
    <div
      className="ade-rule-book"
      role="group"
      aria-label={title}
      data-active={active}
    >
      {rules.map((rule, index) => {
        const caption =
          (rule.from ? labels[rule.from] + " · " : "") +
          rule.all.map(describe).join(" ∧ ");
        const open = picked === rule.id;
        return (
          <div
            key={rule.id}
            className="ade-rule-item"
            data-tested={active !== undefined && index <= active}
            data-hit={active === index}
          >
            <Row
              type="button"
              className="ade-rule-line"
              aria-expanded={open}
              aria-current={active === index}
              title={caption}
              onClick={() => select(open ? "" : rule.id)}
              disabled={readOnly}
            >
              <span>{caption}</span>
              <ArrowRight size={14} />
              <strong>{labels[rule.then]}</strong>
            </Row>
            {open ? editor(rule, index) : null}
          </div>
        );
      })}
      <div className="ade-rule-item" data-hit={active === rules.length}>
        <Row
          className="ade-rule-line"
          type="button"
          aria-current={active === rules.length}
          aria-expanded={picked === "_else"}
          disabled={readOnly}
          onClick={() => select(picked === "_else" ? "" : "_else")}
        >
          <span>그 외</span>
          <ArrowRight size={14} />
          <strong>{labels[otherwise]}</strong>
        </Row>
        {picked === "_else" ? (
          <div className="ade-rule-actions">
            {action(
              otherwise,
              (v) => save({ ...table, otherwise: v }),
              "그 외 상태",
            )}
            {extra?.(otherwise)}
          </div>
        ) : null}
      </div>
      {!readOnly ? (
        <div className="ade-rule-end">
          <IconButton
            label="분기 추가"
            click={add}
            disabled={disabled || rules.length >= 24}
          >
            <Plus size={15} />
          </IconButton>
          {values && current >= 0 ? (
            <small>
              {[
                ...(rules[current].from && previous ? [labels[previous]] : []),
                ...new Set(
                  rules[current].all
                    .filter((t) => values[t.field] !== undefined)
                    .map(
                      (t) =>
                        fields[t.field].label + " " + number(values[t.field]),
                    ),
                ),
              ].join(" · ")}
            </small>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
