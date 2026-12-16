import {
  arity,
  inputsOf,
  scalarGraph,
  type ScalarGraph,
  type ScalarNode,
  type ScalarKind,
} from "@workanything/ade-sdk/graph";
import { related, type Arc } from "../graphLayout";
import type { Finish } from "./appearance";

export const operations = {
  u: "가로 U",
  v: "세로 V",
  number: "상수",
  wave: "사인파",
  absolute: "절댓값",
  invert: "반전",
  square: "제곱",
  smooth: "부드러운 경계",
  add: "더하기",
  subtract: "빼기",
  multiply: "곱하기",
  min: "최솟값",
  max: "최댓값",
} satisfies Record<ScalarKind, string>;

export function presetGraph(pattern: Finish["pattern"]): ScalarGraph {
  const nodes: ScalarNode[] = [
    { id: "u", op: "u" },
    { id: "v", op: "v" },
  ];
  if (pattern === "solid")
    return {
      nodes: [...nodes, { id: "constant", op: "number", value: 0 }],
      output: "constant",
    };
  if (pattern === "ribbon")
    return {
      nodes: [...nodes, { id: "y", op: "wave", inputs: ["v"] }],
      output: "y",
    };
  return {
    nodes: [
      ...nodes,
      { id: "x", op: "wave", inputs: ["u"] },
      { id: "y", op: "wave", inputs: ["v"] },
      { id: "bands", op: "multiply", inputs: ["x", "y"] },
    ],
    output: "bands",
  };
}
export function arcs(graph: ScalarGraph) {
  const links: Arc[] = [];
  for (const node of graph.nodes) {
    const refs = inputsOf(node);
    refs.forEach((from, i) => {
      if (refs.indexOf(from) === i)
        links.push({
          from,
          to: node.id,
          label:
            refs.length === 2
              ? refs[1] === refs[0]
                ? "A·B"
                : i
                  ? "B"
                  : "A"
              : undefined,
        });
    });
  }
  return links;
}
export function candidates(graph: ScalarGraph, id: string) {
  const { after } = related(arcs(graph), id);
  return graph.nodes.filter((n) => n.id !== id && !after.has(n.id));
}
export function replaceNode(graph: ScalarGraph, next: ScalarNode) {
  return scalarGraph.parse({
    ...graph,
    nodes: graph.nodes.map((n) => (n.id === next.id ? next : n)),
  });
}
export function changeInput(
  graph: ScalarGraph,
  id: string,
  source: string,
  slot = 0,
) {
  const target = graph.nodes.find((n) => n.id === id);
  if (!target || !("inputs" in target) || !target.inputs[slot])
    throw Error("입력이 있는 노드를 선택하세요.");
  if (!candidates(graph, id).some((n) => n.id === source))
    throw Error("출력을 같은 경로의 입력으로 되돌릴 수 없습니다.");
  const inputs = target.inputs.slice();
  inputs[slot] = source;
  return replaceNode(graph, { ...target, inputs } as ScalarNode);
}
export function changeOperation(
  graph: ScalarGraph,
  id: string,
  op: ScalarKind,
) {
  const sources = candidates(graph, id);
  const old = graph.nodes.find((n) => n.id === id);
  const inputs = old ? inputsOf(old) : [];
  const req = arity[op];
  const other =
    sources.find((n) => n.id !== inputs[0] && n.op === "u") ?? sources.at(-1);
  if (req && !sources.length)
    throw Error("입력으로 쓸 노드를 먼저 추가하세요.");
  const record = req
    ? {
        id,
        op,
        inputs: Array.from(
          { length: req },
          (_, i) => inputs[i] ?? (i === 0 ? sources[0] : other)!.id,
        ),
      }
    : op === "number"
      ? { id, op, value: 0.5 }
      : { id, op };
  return replaceNode(graph, record as ScalarNode);
}
export function appendNode(
  graph: ScalarGraph,
  id: string,
  op: ScalarKind,
  after: string,
): ScalarGraph {
  if (graph.nodes.length >= 32) throw Error("노드는 최대 32개입니다.");
  const fields = graph.nodes.filter((n) => n.id !== after);
  const other = fields.find((n) => n.op === "u") ?? fields.at(-1);
  const node =
    arity[op] === 0
      ? op === "number"
        ? { id, op, value: 0.5 }
        : { id, op }
      : {
          id,
          op,
          inputs: arity[op] === 1 ? [after] : [after, other?.id ?? after],
        };
  const nodes = [...graph.nodes, node];
  return scalarGraph.parse({
    nodes,
    output: arity[op] && graph.output === after ? id : graph.output,
  });
}
export function removeNode(graph: ScalarGraph, id: string) {
  const current = graph.nodes.find((n) => n.id === id);
  if (!current || graph.nodes.length === 1)
    throw Error("출력 노드를 하나 이상 남겨 주세요.");
  const nodes = graph.nodes.filter((n) => n.id !== id);
  const substitute = inputsOf(current)[0];
  if (!substitute && nodes.some((n) => inputsOf(n).includes(id)))
    throw Error("이 노드를 쓰는 입력을 먼저 바꾸세요.");
  return scalarGraph.parse({
    nodes: nodes.map((n) =>
      "inputs" in n
        ? { ...n, inputs: n.inputs.map((i) => (i === id ? substitute : i)) }
        : n,
    ),
    output: graph.output === id ? (substitute ?? nodes[0].id) : graph.output,
  });
}
