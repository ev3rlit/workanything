import { referenceIndex } from "../access";
import { z } from "zod";
import { ade, edges, relations, type Relation } from "../model";
import type { CanvasObject } from "../../document";

export const operationNames = {
  source: "원본",
  formula: "수식",
  plot: "그래프",
  sculpt: "3D 캐릭터 생성",
  view: "모델 뷰어",
  agent: "승인한 에이전트 결과",
  build: "TypeScript 테스트",
  analyze: "기초 통계",
  report: "보고서",
  test: "조건 검증",
  export: "내보내기",
  collect: "모으기",
};
export const opSchema = z.enum(
  Object.keys(operationNames) as [
    keyof typeof operationNames,
    ...(keyof typeof operationNames)[],
  ],
);
export type Op = z.infer<typeof opSchema>;
export const options = z.object({
  column: z.string().max(200).default("hp"),
  formula: z.string().max(500).default("x * 1.1"),
  lower: z.number().default(0),
  upper: z.number().default(10000),
  contains: z.string().max(500).default(""),
  responseId: z.string().max(240).default(""),
  format: z.enum(["json", "csv", "md"]).default("json"),
  trigger: z.enum(["success", "passed", "nonempty"]).default("success"),
});
export type Options = z.infer<typeof options>;
export type Vertex = { id: string; label: string; op: Op; params: Options };
export type Wire = { id: string; from: string; to: string; relation: Relation };
export type Program = {
  namespace: "workanything.ade.program.v1";
  root: string;
  nodes: Vertex[];
  wires: Wire[];
};
export function activeLink(wire: Wire) {
  return wire.relation !== "reference" && wire.relation !== "derived";
}
export function passesInput(wire: Wire) {
  return (
    activeLink(wire) &&
    wire.relation !== "depends" &&
    wire.relation !== "trigger"
  );
}
function vertex(item: CanvasObject): Vertex {
  const data = ade(item);
  const op =
    data?.tool === "workflow" ? opSchema.parse(data.op ?? "collect") : "source";
  const params = options.parse(op === "source" ? {} : (data?.config ?? {}));
  return { id: item.id, label: item.title, op, params };
}
export function validateProgram(input: unknown) {
  const id = z.string().min(1).max(240);
  const program = z
    .strictObject({
      namespace: z.literal("workanything.ade.program.v1"),
      root: id,
      nodes: z
        .array(
          z.strictObject({
            id,
            label: z.string().max(500),
            op: opSchema,
            params: options,
          }),
        )
        .min(1)
        .max(128),
      wires: z
        .array(
          z.strictObject({
            id,
            from: id,
            to: id,
            relation: z.enum(
              Object.keys(relations) as [Relation, ...Relation[]],
            ),
          }),
        )
        .max(1024),
    })
    .parse(input);
  const all = new Set(program.nodes.map((n) => n.id));
  if (all.size !== program.nodes.length || !all.has(program.root))
    throw Error("실행 단계 ID가 중복되거나 없습니다.");
  const connections = new Set<string>(),
    ids = new Set<string>();
  for (const wire of program.wires) {
    if (ids.has(wire.id) || all.has(wire.id))
      throw Error("연결 ID가 중복됩니다.");
    ids.add(wire.id);
    if (!all.has(wire.from) || !all.has(wire.to))
      throw Error("연결 대상이 없습니다.");
    const key = JSON.stringify([wire.from, wire.to, wire.relation]);
    if (connections.has(key)) throw Error("같은 연결이 중복됩니다.");
    connections.add(key);
  }
  return program;
}
export function order(input: Program) {
  const program = validateProgram(input);
  const ordered: Vertex[] = [],
    done = new Set<string>(),
    stack = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (stack.has(id)) throw Error("실행 연결이 순환합니다.");
    const node = program.nodes.find((n) => n.id === id);
    if (!node) throw Error("실행 단계 누락");
    stack.add(id);
    const wires = program.wires.filter((w) => w.to === id && activeLink(w));
    if (node.op === "source" && wires.length)
      throw Error("원본 입력에는 실행 연결을 받을 수 없습니다.");
    const count = wires.filter(passesInput).length;
    if (node.op !== "source" && node.op !== "collect" && count !== 1)
      throw Error(node.label + "에 입력 한 개가 필요합니다.");
    if (node.op === "collect" && !count) throw Error("입력을 연결하세요.");
    for (const wire of wires) {
      if (
        wire.relation === "validate" &&
        node.op !== "test" &&
        node.op !== "build"
      )
        throw Error("검증 연결에는 검증 단계가 필요합니다.");
      visit(wire.from);
    }
    stack.delete(id);
    done.add(id);
    ordered.push(node);
  }
  visit(program.root);
  return ordered;
}
export function graph(objects: CanvasObject[], root: string): Program {
  const index = referenceIndex(objects);
  // Yjs and owner snapshots may enumerate connectors in different orders.
  // Use relation and stable IDs so multi-input results and hashes survive reopen.
  const priority = (w: Wire) => Object.keys(relations).indexOf(w.relation);
  const connections = edges(objects)
    .filter((w) => index.has(w.id))
    .sort(
      (a, b) =>
        priority(a) - priority(b) || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1),
    );
  const chosen = new Set([root]);
  for (const id of chosen) {
    const item = index.get(id);
    if (!item || chosen.size > 128)
      throw Error("실행 대상 또는 단계 수를 확인하세요.");
    if (ade(item)?.tool !== "workflow") continue;
    for (const e of connections)
      if (e.to === id && activeLink(e)) chosen.add(e.from);
  }
  const nodes = [...chosen].map((id) => vertex(index.get(id)!));
  const wires = connections.filter(
    (e) =>
      chosen.has(e.from) &&
      chosen.has(e.to) &&
      nodes.find((n) => n.id === e.to)?.op !== "source",
  );
  const program = validateProgram({
    namespace: "workanything.ade.program.v1",
    root,
    nodes,
    wires,
  });
  order(program);
  return program;
}
export function subgraph(program: Program, entry: string, exit: string) {
  if (
    entry === exit ||
    !program.nodes.some((n) => n.id === entry) ||
    !program.nodes.some((n) => n.id === exit)
  )
    throw Error("함수의 시작과 끝을 확인하세요.");
  const selection = new Set([exit]);
  for (const id of selection) {
    if (id === entry) continue;
    for (const wire of program.wires)
      if (wire.to === id && activeLink(wire)) selection.add(wire.from);
  }
  if (!selection.has(entry))
    throw Error("함수 입력과 출력이 연결되지 않았습니다.");
  const saved: Program = {
    ...program,
    root: exit,
    nodes: program.nodes
      .filter((n) => selection.has(n.id))
      .map((n) =>
        n.id === entry ? { ...n, op: "source", params: options.parse({}) } : n,
      ),
    wires: program.wires.filter(
      (w) => w.to !== entry && selection.has(w.to) && selection.has(w.from),
    ),
  };
  order(saved);
  return saved;
}
