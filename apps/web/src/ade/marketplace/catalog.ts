import {
  definePackage,
  packageFile,
  type Edition,
  type Component,
  type NativeComponent,
  type Category,
} from "@workanything/ade-sdk/catalog";
import { readTool, defineTool } from "@workanything/ade-sdk/tool";
import { valid } from "semver";
import { z } from "zod";
import type { CanvasObject } from "../../document";
import { ade, canonical } from "../model";
import {
  options,
  order,
  validateProgram,
  type Program,
} from "../workflow/graph";
import { formulaSettings } from "../channels/contracts";
import { series } from "../math/expression";

export const names: Record<Category, string> = {
  object: "오브젝트",
  agent: "에이전트",
  skill: "스킬",
  template: "템플릿",
  workflow: "실행 흐름",
  renderer: "렌더러",
  inspector: "인스펙터",
  integration: "통합",
  domain: "분야 묶음",
};
export const isNative = (c: Component): c is NativeComponent =>
  ["object", "agent", "skill", "template", "workflow"].includes(c.kind);
const title = z.string().trim().min(1).max(180);
const id = z.string().min(3).max(96);
const short = z.string().max(200),
  long = z.string().max(4000);
const number = z.number().min(-1e6).max(1e6);
const point = z.strictObject({ kind: z.literal("object"), tool: z.unknown() });
const agent = z.strictObject({
  kind: z.literal("agent"),
  role: short,
  instructions: long,
  criteria: long,
  skills: short,
});
const skill = z.strictObject({
  kind: z.literal("skill"),
  markdown: z.string().trim().min(1).max(20000),
});
const template = z.strictObject({
  kind: z.literal("template"),
  formula: z.string().min(1).max(500),
  from: number,
  to: number,
  count: z.number().int().min(2).max(2048),
});
const flow = z.strictObject({
  kind: z.literal("workflow"),
  program: z.unknown(),
});
const native = z.discriminatedUnion("kind", [
  point,
  agent,
  skill,
  template,
  flow,
]);
const renderer = z.strictObject({
  kind: z.literal("renderer"),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  limit: z.number().min(0.01).max(1e9),
});
const inspector = z.strictObject({
  kind: z.literal("inspector"),
  min: number,
  max: number,
  step: z.number().positive(),
});
const integration = z.strictObject({
  kind: z.literal("integration"),
  scale: number,
  offset: number,
});
const domain = z.strictObject({
  kind: z.literal("domain"),
  items: z
    .array(z.strictObject({ title, component: native }))
    .min(1)
    .max(12),
});
const definition = z.strictObject({
  namespace: z.literal("workanything.ade.pack.v1"),
  id,
  version: z.string().max(80),
  title,
  component: z.discriminatedUnion("kind", [
    ...native.options,
    renderer,
    inspector,
    integration,
    domain,
  ]),
});
function portableGraph(raw: unknown): Program {
  const graph = validateProgram(raw);
  order(graph);
  const local = new Map(
    graph.nodes.map((n, i) => [n.id, "argument-" + (i + 1)]),
  );
  if (
    !graph.nodes.some((o) => o.op === "source") ||
    graph.nodes.some((o) => o.op === "agent" || o.params.responseId)
  )
    throw Error("에이전트 승인과 응답 연결을 제외한 함수를 선택하세요.");
  return {
    ...graph,
    root: local.get(graph.root)!,
    nodes: graph.nodes.map((node) => ({ ...node, id: local.get(node.id)! })),
    wires: graph.wires.map(({ from, to, relation }, i) => ({
      id: "edge-" + (i + 1),
      from: local.get(from)!,
      to: local.get(to)!,
      relation,
    })),
  };
}
function parseNative(item: z.infer<typeof native>): NativeComponent {
  if (item.kind === "workflow")
    return { kind: "workflow", program: portableGraph(item.program) };
  if (item.kind === "object")
    return { kind: "object", tool: readTool(item.tool) };
  if (item.kind === "template") {
    formulaSettings.parse(item);
    series(item.formula, [item.from, item.to], { a: 1, b: 0 });
  }
  return item;
}
export function parseEdition(raw: unknown) {
  const d = definition.parse(raw);
  if (valid(d.version) !== d.version.split("+")[0])
    throw Error("배포 버전을 확인하세요.");
  const c = d.component;
  if (
    c.kind === "inspector" &&
    (c.max <= c.min ||
      c.step > c.max - c.min ||
      c.step < (c.max - c.min) * 1e-7)
  )
    throw Error("조절 범위가 올바르지 않습니다.");
  const component: Component =
    c.kind === "domain"
      ? {
          kind: "domain",
          items: c.items.map((i) => ({
            title: i.title,
            component: parseNative(i.component),
          })),
        }
      : c.kind === "inspector" ||
          c.kind === "renderer" ||
          c.kind === "integration"
        ? c
        : parseNative(c);
  return definePackage({ ...d, component });
}
export function make(
  kind: Category,
  title: string,
  source?: CanvasObject,
): Component {
  const data = ade(source);
  const program: Program = {
    namespace: "workanything.ade.program.v1",
    root: "end",
    nodes: [
      { id: "x", label: "입력 표", op: "source", params: options.parse({}) },
      {
        id: "end",
        label: "요약 통계",
        op: "analyze",
        params: options.parse({ column: "hp" }),
      },
    ],
    wires: [{ id: "arg", from: "x", to: "end", relation: "input" }],
  };
  switch (kind) {
    case "object":
      return {
        kind,
        tool: data?.recipe
          ? readTool(data.recipe)
          : defineTool("probability", title),
      };
    case "agent":
      return {
        kind,
        role: String(data?.role ?? title),
        instructions: String(
          data?.instructions ?? "표의 각 값과 해석을 구분한다.",
        ),
        criteria: String(data?.criteria ?? "단위와 사용한 입력을 명시한다."),
        skills: String(data?.skills ?? ""),
      };
    case "skill":
      return {
        kind,
        markdown:
          source?.text ??
          "## " + title + "\n\n입력과 기대 결과를 먼저 대조한다.",
      };
    case "template":
      return { kind, ...formulaSettings.parse(data ?? {}) };
    case "workflow":
      return { kind, program: portableGraph(data?.definition ?? program) };
    case "renderer":
      return { kind, color: "#2559d6", limit: 100 };
    case "inspector":
      return { kind, min: 0, max: 10, step: 0.05 };
    case "integration":
      return { kind, scale: 2, offset: 0 };
    case "domain":
      return {
        kind,
        items: [
          {
            title: "입력 검토",
            component: make("agent", "분석가") as NativeComponent,
          },
          { title: "통계 요약", component: { kind: "workflow", program } },
        ],
      };
  }
}
export function accepts(kind: Category, object: CanvasObject) {
  const data = ade(object);
  if (kind === "skill")
    return object.kind === "markdown" || object.kind === "text";
  if (kind === "object") return data?.tool === "generator" && !!data.recipe;
  if (kind === "template") return data?.tool === "formula";
  if (kind === "agent") return data?.tool === "agent";
  if (kind === "workflow")
    return data?.tool === "workflow" && !!data.definition;
  return false;
}
export type Published = { edition: Edition; digest: string };
export const key = (p: Edition) => p.id + "@" + p.version;
export async function publish(raw: unknown): Promise<Published> {
  const edition = parseEdition(raw);
  return packageFile(edition);
}
export async function readPublication(raw: unknown) {
  const file = z
    .strictObject({
      edition: z.unknown(),
      digest: z.string().regex(/^[a-f\d]{64}$/),
    })
    .parse(raw);
  const verified = await publish(file.edition);
  if (
    verified.digest !== file.digest ||
    canonical(file.edition) !== canonical(verified.edition)
  )
    throw Error("배포본의 서명 없는 내용 해시가 달라졌습니다.");
  return verified;
}
export function permissions(kind: Category) {
  switch (kind) {
    case "renderer":
      return "숫자 입력 1개 · 격리 렌더링";
    case "inspector":
      return "숫자 읽기 · 승인한 값 변경 요청";
    case "integration":
      return "숫자 입력 1개 · 변환 출력 1개";
    case "skill":
      return "선택한 지침을 에이전트에 추가";
    case "agent":
      return "역할과 지침 · 실행 권한 없음";
    default:
      return "새 오브젝트 배치 · 자동 실행 없음";
  }
}
