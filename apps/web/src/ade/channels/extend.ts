import { sequence, duration } from "../timeline/score";
import type { CanvasObject } from "../../document";
import { ade, assertExecution, block, commit, tools } from "../model";
import { referenceIndex } from "../versions";
import {
  cable,
  channel,
  parameters,
  formulaPorts,
  decisionPorts,
  profilerPorts,
  metricPorts,
  pairs,
  sliderPorts,
  type Pair,
} from "./contracts";
import type { CanvasChannels } from "./session";
import { openSpace } from "./geometry";

const schemas = {
  decision: decisionPorts,
  profiler: profilerPorts,
  metric: metricPorts,
  formula: formulaPorts,
  parameter: sliderPorts,
};
export type Extension = Pair & { tool: keyof typeof schemas; reverse: boolean };
export function extensions(
  model: CanvasChannels,
  item: CanvasObject,
  reverse: boolean,
): Extension[] {
  const schema = model.ports(item.id);
  const occupied = model.list().filter((o) => o.target === item.id);
  const proposals: Extension[] = [];
  for (const tool of Object.keys(schemas) as Array<keyof typeof schemas>) {
    const choices = reverse
      ? pairs(schemas[tool], schema)
      : pairs(schema, schemas[tool]);
    for (const p of choices) {
      // A blank drop is a data binding. It grants neither a command nor a runtime.
      if (p.port.mode !== "state") continue;
      if (reverse && tool === "profiler") continue;
      if (tool === "decision" && (reverse || p.input !== "a")) continue;
      if (
        reverse &&
        occupied.some(
          (o) => o.input === p.input || ade(item)?.tool === "metric",
        )
      )
        continue;
      // Offer only sources with an immediate useful value, and one canonical
      // mapping per numeric output. Other mappings remain in the cable picker.
      if (reverse && tool === "formula" && p.output !== "samples") continue;
      if (!reverse && tool === "formula" && p.input === "b") continue;
      proposals.push({ ...p, tool, reverse });
    }
  }
  return proposals;
}
export function extendCanvas(
  model: CanvasChannels,
  item: CanvasObject,
  choice: Extension,
  drop: { x: number; y: number },
  view: { x: number; y: number; width: number; height: number },
) {
  const { session } = model;
  const current = assertExecution(session, item.id);
  const objects = session.snapshot().objects;
  if (!referenceIndex(objects).has(current.id))
    throw Error("원본이 없거나 접근할 수 없습니다.");
  const { tool, reverse, output, input, port } = choice;
  if (
    !extensions(model, current, reverse).some(
      (p) =>
        p.tool === tool &&
        p.input === input &&
        p.output === output &&
        p.port.contract === port.contract,
    )
  )
    throw Error("연결 가능한 입력이 바뀌었습니다.");
  const title =
    tool === "metric"
      ? ade(item)?.tool === "parameter"
        ? item.title
        : (port.title ?? output)
      : tool === "parameter" && ["a", "b", "c"].includes(input)
        ? input
        : tools[tool];
  const result = block(
    tool,
    drop.x,
    drop.y,
    Math.max(0, ...objects.map((o) => o.z)) + 1,
    tool === "formula" && !reverse
      ? { formula: input === "x" ? "sin(x)" : "a*x" }
      : tool === "parameter" && ["a", "b", "c"].includes(input)
        ? {
            value:
              typeof ade(item)?.[input] === "number"
                ? ade(item)?.[input]
                : input === "a"
                  ? 1
                  : 0,
            min: -10,
            max: 10,
            step: 0.05,
          }
        : {},
    title,
  );
  if (tool === "parameter" && choice.dest.control) {
    const control = parameters.parse(choice.dest.control);
    if (ade(current)?.tool === "timeline" && input === "time") {
      const end = duration(sequence(ade(current)?.score));
      if (end) {
        control.max = end / 1000;
        control.step = 0.001;
      }
    }
    Object.assign(result.data.ade as object, control);
    result.title = choice.dest.title ?? input;
  }
  if (tool === "parameter" && ade(item)?.tool === "planning") {
    const range = (
      {
        people: { value: 2, min: 1, max: 100, step: 1 },
        buffer: { value: 0, min: 0, max: 300, step: 1 },
        rate: { value: 300000, min: 0, max: 1000000, step: 10000 },
      } as const
    )[input as "people" | "rate" | "buffer"];
    if (range) {
      const initial = Number(
        (ade(item)?.capacity as Record<string, unknown> | undefined)?.[input] ??
          range.value,
      );
      if (
        Number.isFinite(initial) &&
        initial >= range.min &&
        (initial - range.min) % range.step === 0
      ) {
        Object.assign(result.data.ade as object, {
          ...range,
          value: initial,
          max: Math.max(range.max, initial),
        });
      } else Object.assign(result.data.ade as object, range);
      result.title = port.title ?? input;
    }
  }
  if (reverse) result.x -= result.width;
  result.y -= result.height / 2;
  Object.assign(result, openSpace(result, objects, view));
  const wire = reverse
    ? cable(result, current, output, input, schemas[tool], model.ports(item.id))
    : cable(
        current,
        result,
        output,
        input,
        model.ports(item.id),
        schemas[tool],
      );
  commit(session, [result, wire]);
  return model.involvesExtension(channel(wire)!) ? wire : result;
}
