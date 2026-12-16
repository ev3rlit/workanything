import { useState } from "react";
import type { Component } from "@workanything/ade-sdk/catalog";
import { defineTool, toolFields } from "@workanything/ade-sdk/tool";
import { recipes, text } from "../generator/spec";
import ColorPalette from "../../ColorPalette";
import { Select } from "../widgets";
import { order, validateProgram } from "../workflow/graph";
import { names } from "./catalog";

const labels: Record<string, string> = {
  min: "최솟값",
  max: "최댓값",
  step: "간격",
  scale: "배율",
  offset: "더할 값",
  from: "시작",
  to: "끝",
  count: "표본 수",
  limit: "최댓값",
};
function Numbers({
  items,
  change,
}: {
  items: Record<string, number>;
  change: (patch: Record<string, number>) => void;
}) {
  return (
    <div className="ade-row">
      {Object.entries(items).map(([name, n]) => (
        <label key={name}>
          {labels[name] ?? text[name] ?? name}
          <input
            required
            type="number"
            step="any"
            defaultValue={n}
            onChange={(e) => change({ [name]: e.currentTarget.valueAsNumber })}
          />
        </label>
      ))}
    </div>
  );
}
export default function Definition({
  initial,
  update,
}: {
  initial: Component;
  update: (item: Component) => void;
}) {
  const [c, set] = useState(initial);
  const save = (next: Component) => {
    set(next);
    update(next);
  };
  const numbers = (items: Record<string, number>) => (
    <Numbers items={items} change={(patch) => save({ ...c, ...patch })} />
  );
  switch (c.kind) {
    case "agent":
      return (
        <>
          <div className="ade-row">
            <label>
              역할
              <input
                value={c.role}
                maxLength={200}
                onChange={(e) => save({ ...c, role: e.target.value })}
              />
            </label>
            <label>
              스킬
              <input
                value={c.skills}
                maxLength={200}
                onChange={(e) => save({ ...c, skills: e.target.value })}
              />
            </label>
          </div>
          <label>
            지침
            <textarea
              rows={3}
              value={c.instructions}
              maxLength={4000}
              onChange={(e) => save({ ...c, instructions: e.target.value })}
            />
          </label>
          <label>
            완료 조건
            <textarea
              rows={2}
              value={c.criteria}
              maxLength={4000}
              onChange={(e) => save({ ...c, criteria: e.target.value })}
            />
          </label>
        </>
      );
    case "skill":
      return (
        <label>
          Markdown
          <textarea
            rows={7}
            maxLength={20000}
            value={c.markdown}
            onChange={(e) => save({ ...c, markdown: e.target.value })}
          />
        </label>
      );
    case "template":
      return (
        <>
          <label>
            함수
            <input
              value={c.formula}
              maxLength={500}
              onChange={(e) => save({ ...c, formula: e.target.value })}
            />
          </label>
          {numbers({ from: c.from, to: c.to, count: c.count })}
        </>
      );
    case "renderer":
      return (
        <>
          <ColorPalette
            value={c.color}
            labelPrefix="눈금 "
            onSelect={(color) => save({ ...c, color })}
          />
          {numbers({ limit: c.limit })}
        </>
      );
    case "inspector":
      return numbers({ min: c.min, max: c.max, step: c.step });
    case "integration":
      return numbers({ scale: c.scale, offset: c.offset });
    case "workflow":
      return (
        <ol className="ade-package-steps">
          {order(validateProgram(c.program)).map((n) => (
            <li key={n.id}>{n.label}</li>
          ))}
        </ol>
      );
    case "domain":
      return (
        <ol className="ade-package-steps">
          {c.items.map((item, i) => (
            <li key={i}>
              {item.title} · {names[item.component.kind]}
            </li>
          ))}
        </ol>
      );
    case "object":
      return (
        <>
          <Select
            name="배포할 도구"
            value={c.tool.kind}
            choices={recipes}
            change={(kind) =>
              save({ ...c, tool: defineTool(kind, recipes[kind]) })
            }
          />
          <Numbers
            key={c.tool.kind}
            items={Object.fromEntries(
              toolFields(c.tool.kind).map(([k]) => [
                k,
                (c.tool.values as Record<string, number>)[k],
              ]),
            )}
            change={(patch) =>
              save({
                ...c,
                tool: { ...c.tool, values: { ...c.tool.values, ...patch } },
              })
            }
          />
          {c.tool.kind === "formula" ? (
            <label>
              함수
              <input
                maxLength={500}
                value={c.tool.expression ?? ""}
                onChange={(e) =>
                  save({
                    ...c,
                    tool: { ...c.tool, expression: e.target.value },
                  })
                }
              />
            </label>
          ) : null}
          {c.tool.kind === "palette" ? (
            <ColorPalette
              value={c.tool.color ?? "#2559d6"}
              onSelect={(color) => save({ ...c, tool: { ...c.tool, color } })}
            />
          ) : null}
        </>
      );
  }
}
