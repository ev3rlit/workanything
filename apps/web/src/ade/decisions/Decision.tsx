import { useMemo } from "react";
import { Cable, Split } from "lucide-react";
import { type Decision as Rules } from "@workanything/ade-sdk/decision";
import { RuleBook } from "./RuleBook";
import { outputs, states, numericFields, threshold, number } from "./logic";
import { useInput } from "../channels/signals";
import { channels } from "../channels/session";
import { statusLabel } from "../channels/local";
import { decisionPorts, pairs } from "../channels/contracts";
import {
  ade,
  canonical,
  commit,
  configure,
  errorText,
  writable,
} from "../model";
import { referenceIndex } from "../versions";
import type { SurfaceProps } from "../types";

export default function Decision(props: SurfaceProps) {
  const {
    session,
    object,
    data,
    objects,
    report,
    editing,
    focusButton,
    readOnly,
    compact,
  } = props;
  const { decision, issue, inputs } = useInput(props);
  const host = channels(session);
  const config = useMemo(() => {
    try {
      return threshold(data.decision);
    } catch {
      return undefined;
    }
  }, [data.decision]);
  const candidates = useMemo(
    () =>
      editing
        ? [...referenceIndex(objects).values()]
            .filter((o) => o.id !== object.id)
            .flatMap((o) =>
              pairs(host.ports(o.id), decisionPorts)
                .filter((p) => p.input === "a")
                .map((p) => ({
                  key: JSON.stringify([o.id, p.output]),
                  id: o.id,
                  output: p.output,
                  name:
                    o.title +
                    (p.output === "value"
                      ? ""
                      : " · " + (p.port.title ?? p.output)),
                })),
            )
        : [],
    [editing, host, object.id, objects],
  );
  const values = { ...outputs, ...(data.values as Partial<typeof outputs>) };
  const current = decision?.choice.action as keyof typeof states | undefined;
  function save(patch: { decision?: Rules; values?: Record<string, number> }) {
    try {
      const live = ade(writable(session, object.id));
      if (
        canonical([live?.decision, live?.values]) !==
        canonical([data.decision, data.values])
      )
        throw Error("조절 중 규칙이 변경되었습니다.");
      commit(session, [], () => configure(session, object.id, patch));
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  const extra = (a: string) => {
    const value = values[a as keyof typeof outputs];
    return (
      <input
        key={a + value}
        aria-label={states[a as keyof typeof states] + " 출력값"}
        type="number"
        disabled={readOnly}
        step="any"
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = String(value);
          if (["Enter", "Escape"].includes(e.key)) e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;
          if (!Number.isFinite(next)) {
            report("숫자를 입력하세요.");
            e.currentTarget.value = String(value);
          } else if (next !== value) save({ values: { [a]: next } });
        }}
      />
    );
  };
  const keyFor = (field: string) =>
    host.list().find((w) => w.target === object.id && w.input === field);
  const used = [
    ...new Set([
      ...(config?.rules.flatMap((r) => r.all.map((c) => c.field)) ?? []),
      ...Object.keys(numericFields).filter(keyFor),
    ]),
  ];
  const status = Object.values(inputs).find(
    (m) => m.status !== "unlinked" && m.status !== "connected",
  );
  const selected =
    current && decision ? (
      <output aria-label="현재 분기" data-state={current} key={current}>
        <span>{states[current]}</span>
        <strong>{number(decision.value)}</strong>
      </output>
    ) : (
      <small>
        {status ? statusLabel[status.status] : (issue ?? "연결 없음")}
      </small>
    );
  if (!editing)
    return (
      <div className="ade-decision" data-compact={compact}>
        <div className="ade-rule-heading">
          <Split size={16} />
          <strong>{object.title}</strong>
          {selected}
        </div>
        {!compact && config ? (
          <RuleBook
            title="조건 경로"
            table={config}
            fields={numericFields}
            choice={decision?.choice}
            labels={states}
            disabled
            readOnly
            apply={() => {}}
            report={report}
          />
        ) : null}
      </div>
    );
  return (
    <div className="ade-decision">
      <div className="ade-rule-heading">
        <Split size={16} />
        <strong>{object.title}</strong>
        {selected}
        {focusButton}
      </div>
      {!config ? (
        <button
          disabled={readOnly}
          onClick={() => save({ decision: threshold(null) })}
        >
          규칙 원본 복구
        </button>
      ) : (
        <>
          {used.map((field) => {
            const wire = keyFor(field);
            const key = wire ? JSON.stringify([wire.source, wire.output]) : "";
            return (
              <label className="ade-rule-input" key={field}>
                <Cable size={14} />
                {numericFields[field].label}
                <select
                  aria-label={numericFields[field].label + " 입력"}
                  value={key}
                  disabled={readOnly}
                  onChange={(event) => {
                    const next = candidates.find(
                      (c) => c.key === event.currentTarget.value,
                    );
                    try {
                      if (next)
                        host.connect(
                          next.id,
                          object.id,
                          { input: field, output: next.output },
                          wire,
                        );
                      else if (wire) host.remove(wire.id);
                      report("");
                    } catch (error) {
                      report(errorText(error));
                    }
                  }}
                >
                  <option value="">{wire ? "연결 해제" : "입력 선택"}</option>
                  {wire && !candidates.some((c) => c.key === key) ? (
                    <option disabled value={key}>
                      원본 확인
                    </option>
                  ) : null}
                  {candidates.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.name}
                    </option>
                  ))}
                </select>
                {decision?.arguments[field] !== undefined ? (
                  <output aria-label={field + " 관측값"}>
                    {number(decision.arguments[field])}
                  </output>
                ) : null}
              </label>
            );
          })}
          <RuleBook
            title="규칙 편집"
            fields={numericFields}
            table={config}
            labels={states}
            disabled={readOnly}
            values={decision?.arguments}
            choice={decision?.choice}
            report={report}
            extra={extra}
            apply={(decision) => save({ decision })}
          />
        </>
      )}
    </div>
  );
}
