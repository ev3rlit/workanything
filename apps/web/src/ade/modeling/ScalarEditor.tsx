import { useEffect, useMemo, useRef } from "react";
import { Trash2 } from "lucide-react";
import {
  compileScalarGraph,
  inputsOf,
  type ScalarGraph,
  type ScalarKind,
} from "@workanything/ade-sdk/graph";
import { Diagram } from "../Diagram";
import { Select, Slider } from "../widgets";
import { canonical, errorText } from "../model";
import {
  arcs,
  operations,
  candidates,
  appendNode,
  removeNode,
  replaceNode,
  changeOperation,
  changeInput,
} from "./nodes";
import "./scalar.css";

export type ScalarProps = {
  selected: string;
  select: (id: string) => void;
  value: ScalarGraph;
  frequency: number;
  commit: (next: ScalarGraph) => void;
  preview?: (draft?: ScalarGraph) => void;
  report: (message: string) => void;
  disabled: boolean;
};
function useNodes({
  value,
  selected,
  select,
  commit,
  disabled,
  report,
}: ScalarProps) {
  const graph = useMemo(() => value, [canonical(value)]);
  const current =
    graph.nodes.find((n) => n.id === selected) ??
    graph.nodes.find((n) => n.id === graph.output)!;
  const labels = useMemo(() => {
    const name = new Map<string, string>();
    for (const n of graph.nodes) {
      const same = graph.nodes.filter((o) => o.op === n.op);
      name.set(
        n.id,
        operations[n.op] + (same.length > 1 ? " " + (1 + same.indexOf(n)) : ""),
      );
    }
    return name;
  }, [graph]);
  const update = (fn: () => ScalarGraph, choose?: string) => {
    if (disabled) return;
    try {
      const next = fn();
      report("");
      if (canonical(next) !== canonical(graph)) commit(next);
      if (choose !== undefined) select(choose);
    } catch (error) {
      report(errorText(error));
    }
  };
  return { labels, graph, current, update };
}

export function ScalarGraphView(props: ScalarProps) {
  const { labels, graph, current, update } = useNodes(props);
  const compiled = useMemo(
    () => compileScalarGraph(graph, props.frequency),
    [graph, props.frequency],
  );
  const nodes = graph.nodes.map((n) => {
    const detail =
      n.id === graph.output
        ? "출력"
        : n.op === "number"
          ? String(n.value)
          : inputsOf(n)
              .map((id) => labels.get(id))
              .join(" · ");
    return {
      id: n.id,
      title: labels.get(n.id)!,
      detail,
      state: n.id === graph.output ? ("ok" as const) : undefined,
    };
  });
  const mask = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = mask.current?.getContext("2d");
    if (!draw) return;
    const { width, height } = draw.canvas;
    const image = draw.createImageData(width, height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = 4 * (y * width + x);
        const k = compiled.sample((x + 0.5) / width, 1 - (y + 0.5) / height);
        image.data[index] =
          image.data[index + 1] =
          image.data[index + 2] =
            255 * k;
        image.data[index + 3] = 255;
      }
    draw.putImageData(image, 0, 0);
  }, [compiled]);
  return (
    <section className="ade-graph-panel">
      <div className="ade-graph-bar">
        <canvas width={112} height={112} aria-label="출력 마스크" ref={mask} />
        <select
          aria-label="그래프 출력"
          disabled={props.disabled}
          value={graph.output}
          onChange={(event) => {
            const output = event.currentTarget.value;
            update(() => ({ ...graph, output }), output);
          }}
        >
          {nodes.map((n) => (
            <option key={n.id} value={n.id}>
              출력 · {n.title}
            </option>
          ))}
        </select>
        <select
          aria-label="노드 추가"
          value=""
          disabled={props.disabled || nodes.length >= 32}
          onChange={(event) => {
            const id = "n" + crypto.randomUUID().slice(0, 10);
            const op = event.currentTarget.value as ScalarKind;
            update(() => appendNode(graph, id, op, current.id), id);
          }}
        >
          <option value="" disabled>
            ＋ 노드
          </option>
          {Object.entries(operations).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Diagram
        label="셰이더 그래프"
        nodes={nodes}
        links={arcs(graph)}
        current={current.id}
        choose={props.select}
        route={
          props.disabled
            ? undefined
            : (from, to, slot) => {
                const target = graph.nodes.find((n) => n.id === to)!;
                update(
                  () =>
                    changeInput(
                      graph,
                      to,
                      from,
                      inputsOf(target).length === 1 ? 0 : slot,
                    ),
                  to,
                );
              }
        }
      />
    </section>
  );
}

export function ScalarInspector(props: ScalarProps) {
  const { graph, current, labels, update } = useNodes(props);
  const refs = inputsOf(current);
  return (
    <fieldset className="ade-graph-fields" disabled={props.disabled}>
      <div className="ade-row">
        <Select
          name="노드 연산"
          value={current.op}
          choices={operations}
          change={(op) => update(() => changeOperation(graph, current.id, op))}
        />
        <button
          aria-label="노드 삭제"
          title="노드 삭제"
          disabled={graph.nodes.length === 1}
          onClick={() => update(() => removeNode(graph, current.id), "")}
        >
          <Trash2 size={15} />
        </button>
      </div>
      {current.op === "number" ? (
        <Slider
          label="상수"
          min={Math.min(-4, current.value)}
          max={Math.max(4, current.value)}
          step={0.01}
          value={current.value}
          report={props.report}
          onPreview={(value) =>
            props.preview?.(
              value === undefined
                ? undefined
                : replaceNode(graph, { ...current, value }),
            )
          }
          onCommit={(value) =>
            update(() => replaceNode(graph, { ...current, value }))
          }
        />
      ) : null}
      {refs.map((source, i) => (
        <label key={i}>
          {"입력 " + (i ? "B" : "A")}
          <select
            value={source}
            onChange={(e) =>
              update(() =>
                changeInput(graph, current.id, e.currentTarget.value, i),
              )
            }
          >
            {candidates(graph, current.id).map((n) => (
              <option key={n.id} value={n.id}>
                {labels.get(n.id)}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}
