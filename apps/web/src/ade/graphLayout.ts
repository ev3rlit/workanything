import { Graph } from "dagre-d3-es/src/graphlib/graph.js";
import { layout } from "dagre-d3-es/src/dagre/layout.js";
import { isAcyclic } from "dagre-d3-es/src/graphlib/alg/is-acyclic.js";

export type Vertex = {
  id: string;
  title: string;
  detail?: string;
  state?: "ok" | "error" | "pending";
};
export type Arc = { from: string; to: string; label?: string };
export type Direction = "LR" | "TB";
type Point = { x: number; y: number };
type Box = { width: number; height: number };
function graph(
  nodes: { id: string }[],
  links: Arc[],
  direction: Direction,
  dense = false,
) {
  if (nodes.length > 150 || links.length > 360)
    throw Error(
      "그래프 한 장에 항목 150개와 연결 360개까지 표시할 수 있습니다.",
    );
  const key = new Map(nodes.map((n, i) => [n.id, String(i)]));
  if (key.size !== nodes.length) throw Error("중복된 항목입니다.");
  // Never pass untrusted keys to a library's plain object map.
  const g = new Graph<
    Box & {
      rankdir: string;
      nodesep: number;
      ranksep: number;
      marginx: number;
      marginy: number;
    },
    Box & Partial<Point>,
    { points?: Point[] }
  >();
  g.setGraph({
    width: 0,
    height: 0,
    rankdir: direction,
    nodesep: dense ? 10 : 16,
    ranksep: dense ? 24 : 34,
    marginx: 6,
    marginy: 6,
  });
  nodes.forEach((_, i) =>
    g.setNode(
      String(i),
      dense ? { width: 94, height: 44 } : { width: 128, height: 54 },
    ),
  );
  links.forEach(({ from, to }) => {
    const a = key.get(from),
      b = key.get(to);
    if (a === undefined || b === undefined || a === b || g.hasEdge(a, b))
      throw Error("자기 자신, 중복 또는 없는 항목에 연결할 수 없습니다.");
    g.setEdge(a, b, {});
  });
  return { g, key };
}
export function checkGraph(
  nodes: { id: string }[],
  links: Arc[],
  cycles = false,
) {
  const { g } = graph(nodes, links, "LR");
  if (!cycles && !isAcyclic(g))
    throw Error("순환하는 의존 관계를 만들 수 없습니다.");
}
export function placement(
  nodes: Vertex[],
  links: Arc[],
  direction: Direction,
  dense = false,
) {
  if (!nodes.length) return { width: 0, height: 0, nodes: [], links: [] };
  const { g, key } = graph(nodes, links, direction, dense);
  layout(g, {});
  const result = nodes.map((n, i) => {
    const { width, height, x = 0, y = 0 } = g.node(String(i))!;
    return { ...n, width, height, x: x - width / 2, y: y - height / 2 };
  });
  const paths = links.map((link) => {
    const points = g.edge(key.get(link.from)!, key.get(link.to)!)?.points ?? [];
    const curve = points
      .map(({ x, y }, i) => {
        if (!i) return "M" + x + " " + y;
        const prev = points[i - 1];
        const a = (prev.x + x) / 2,
          b = (prev.y + y) / 2;
        return direction === "LR"
          ? "C" + [a, prev.y, a, y, x, y].join(" ")
          : "C" + [prev.x, b, x, b, x, y].join(" ");
      })
      .join(" ");
    return { ...link, curve, mid: points[Math.floor(points.length / 2)] };
  });
  return { ...g.graph(), nodes: result, links: paths };
}
export function related(links: Arc[], selected: string) {
  const before = new Set<string>(),
    after = new Set<string>();
  function collect(queue: string[], out: Set<string>, forward: boolean) {
    for (const id of queue) {
      for (const link of links) {
        if ((forward ? link.from : link.to) !== id) continue;
        const next = forward ? link.to : link.from;
        if (next === selected || out.has(next)) continue;
        out.add(next);
        queue.push(next);
      }
    }
  }
  collect([selected], before, false);
  collect([selected], after, true);
  return { before, after };
}
