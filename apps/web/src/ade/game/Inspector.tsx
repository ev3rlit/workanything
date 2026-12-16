import type { Tuned } from "./inputs";
import { useState } from "react";
import { bounds, stats, type Side, type Rules } from "./garden";
import { configure, ade, canonical, assertExecution } from "../model";
import type { SurfaceProps } from "../types";
import { Select, Slider } from "../widgets";
import { setStat, type Source } from "./binding";
export const sideNames = { keeper: "루미", echo: "메아리" };
export const statNames = {
  hp: "HP",
  atk: "ATK",
  def: "DEF",
  speed: "이동 속도",
};
export const parameters = {
  gravity: ["중력", 0, 30, 0.01],
  spawnRate: ["메아리 생성률", 0.1, 2, 0.01],
  power: ["파동 배율", 0.25, 4, 0.01],
  critical: ["증폭 확률", 0, 1, 0.01],
} as const;
export type Param = keyof typeof parameters;
export function BalanceControls({
  props,
  source,
  rules,
  enabled,
  live,
}: {
  live?: Tuned;
  props: SurfaceProps;
  source: Source;
  rules?: Rules;
  enabled: boolean;
}) {
  const [side, select] = useState<Side>("keeper");
  const { report, session, object, readOnly } = props;
  const disabled = readOnly || !enabled;
  return (
    <div className="garden-fields">
      <Select
        name="능력치 대상"
        choices={sideNames}
        value={side}
        change={select}
      />
      {stats.map((field) => {
        if (side === "keeper" && field === "speed" && live?.speed !== undefined)
          return (
            <label key={field}>
              이동 속도
              <output aria-label="연결된 이동 속도">{live.speed} m/s</output>
            </label>
          );
        const [min, max, step] = bounds[field];
        return (
          <Slider
            key={side + field}
            label={statNames[field]}
            {...{ min, max, step, report }}
            disabled={disabled || !!source.table.data.locked}
            value={source.binding.balance[side][field]}
            onCommit={(value) =>
              setStat(session, object.id, source.binding, {
                side,
                field,
                value,
              })
            }
          />
        );
      })}
      {rules ? (
        <details>
          <summary>물리 · 확률</summary>
          {(Object.keys(parameters) as Param[]).map((field) => {
            const [label, min, max, step] = parameters[field];
            if (
              (field === "gravity" || field === "spawnRate") &&
              live?.[field] !== undefined
            )
              return (
                <label key={field}>
                  {label}
                  <output aria-label={"연결된 " + label}>{live[field]}</output>
                </label>
              );
            return (
              <Slider
                key={field}
                {...{ label, min, max, step, report, disabled }}
                value={rules[field]}
                onCommit={(value) => {
                  const current = ade(assertExecution(session, object.id));
                  if (
                    canonical(current?.parameters ?? {}) !==
                    canonical(source.overrides)
                  )
                    throw Error("설정이 바뀌었습니다.");
                  configure(session, object.id, {
                    parameters: { [field]: value },
                  });
                }}
              />
            );
          })}
        </details>
      ) : null}
    </div>
  );
}
