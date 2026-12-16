import {
  defineTool,
  readTool,
  toolFields,
  type ToolKind,
  type ToolSpec,
} from "@workanything/ade-sdk/tool";
import {
  definePorts,
  finite,
  numbers,
  state,
  type Port,
} from "@workanything/ade-sdk";
import { ade, type AdeData } from "../model";
import type { CanvasObject } from "../../document";

export const recipes: Record<ToolKind, string> = {
  experience: "경험치 곡선",
  easing: "애니메이션 곡선",
  probability: "확률 계산기",
  items: "아이템 생성기",
  formula: "함수 시각화",
  conversion: "데이터 변환",
  palette: "팔레트",
  sprites: "스프라이트 시트",
  manager: "표 관리",
};
export { text } from "./labels";
import { text } from "./labels";
const patterns: [ToolKind, RegExp][] = [
  ["experience", /경험치|\bxp\b|experience|레벨업/i],
  ["sprites", /스프라이트|sprite/i],
  ["palette", /팔레트|색상|palette/i],
  ["easing", /애니메이션|보간|이징|animation|easing/i],
  ["probability", /확률|이항|probability/i],
  ["items", /아이템|items?/i],
  ["formula", /수학|함수|수식|formula|function/i],
  ["conversion", /변환|convert|csv/i],
  ["manager", /관리|manager|admin/i],
];
export function createRecipe(prompt: string) {
  const matched = patterns.filter(([, re]) => re.test(prompt));
  if (matched.length !== 1)
    throw Error("도구 종류를 하나 선택하거나 도구 JSON을 가져오세요.");
  const kind = matched[0][0];
  const values: Record<string, number> = {};
  for (const [name] of toolFields(kind)) {
    const hit = prompt.match(
      new RegExp(
        "(?:^|[\\s,])((" +
          text[name].replace(/[()]/g, "\\$&") +
          ")|" +
          name +
          ")\\s*(?:은|는|이|가|=|:)?\\s*(-?\\d+(?:\\.\\d+)?)(%)?",
        "i",
      ),
    );
    if (hit) values[name] = Number(hit[3]) / (hit[4] ? 100 : 1);
  }
  const formula =
    kind === "formula"
      ? prompt.match(/(?:f\(x\)|y)\s*=\s*([a-z0-9+*/^%(),. -]+)/i)?.[1].trim()
      : undefined;
  return defineTool(kind, recipes[kind], {
    values,
    ...(formula ? { expression: formula } : {}),
  });
}
export function spec(data?: AdeData): ToolSpec | undefined {
  if (data?.tool !== "generator" || !data.recipe) return;
  try {
    return readTool(data.recipe);
  } catch {
    return;
  }
}
export function toolPorts(o: CanvasObject) {
  const recipe = spec(ade(o));
  if (!recipe) return;
  const inputs: Record<string, Port> = {};
  for (const [key] of toolFields(recipe.kind))
    inputs[key] = state("wa.number/v1", finite, { title: text[key] });
  if (recipe.kind === "conversion")
    inputs.x = state("wa.series/v1", numbers, { title: "입력 수열" });
  if (!Object.keys(inputs).length && recipe.kind !== "manager") return;
  const outputs: Record<string, Port> = {};
  if (!["palette", "sprites"].includes(recipe.kind)) {
    outputs.series = state("wa.series/v1", numbers, { title: "결과 수열" });
    outputs.last = state("wa.number/v1", finite, {
      title: recipe.kind === "probability" ? "목표 달성 확률" : "마지막 값",
    });
  }
  return definePorts({ inputs, outputs });
}
export function assign(spec: ToolSpec, values: Record<string, number>) {
  return readTool({ ...spec, values: { ...spec.values, ...values } });
}
export function setting(spec: ToolSpec, key: string) {
  return (spec.values as Record<string, number>)[key];
}
