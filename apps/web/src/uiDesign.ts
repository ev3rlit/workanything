import type { CanvasObject } from "./document";
import { z } from "zod";

export const UI_DESIGN_FORMAT = "workanything.ui-design.v1";
export const UI_DESIGN_LIMITS = {
  elements: 4000,
  depth: 64,
  height: 100000,
  minWidth: 240,
  maxWidth: 2560,
};
export type MockValue = string | number | boolean | string[];
export type DesignCondition = {
  key: string;
  equals?: MockValue;
  contains?: string;
  empty?: boolean;
  search?: string;
  not?: boolean;
};
export type DesignAction = {
  type:
    | "navigate"
    | "back"
    | "reset"
    | "set"
    | "toggle"
    | "add"
    | "remove"
    | "validate";
  target?: string;
  key?: string;
  value?: MockValue;
  required?: string[];
  errorKey?: string;
};
export type DesignElement = {
  tag: string;
  name?: string;
  text?: string;
  className?: string;
  attrs?: Record<string, string>;
  style?: Record<string, string>;
  children?: string[];
  when?: DesignCondition;
  bind?: { value?: string; text?: string };
  on?: Partial<Record<"click" | "input" | "change" | "submit", DesignAction[]>>;
};
export type UiDesign = {
  format: typeof UI_DESIGN_FORMAT;
  root?: string;
  elements?: Record<string, DesignElement>;
  baseId?: string;
  overrides?: Record<string, Partial<DesignElement>>;
  initialState?: Record<string, MockValue>;
  assets?: Record<string, string>;
  css?: string;
};
// A vocabulary of safe HTML/SVG primitives, not a component catalogue. Author code never runs.
export const DESIGN_TAGS = new Set(
  "div span main header footer nav section article aside h1 h2 h3 h4 h5 h6 p a button label input textarea select option form fieldset legend ul ol li dl dt dd img figure figcaption picture source video audio strong em b i small blockquote pre code hr br details summary table thead tbody tr th td caption progress meter svg g path rect circle ellipse line polyline polygon text defs linearGradient radialGradient stop clipPath use".split(
    " ",
  ),
);
const identifier = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,128}$/)
  .refine(
    (value) => !["__proto__", "constructor", "prototype"].includes(value),
  );
const mockValue = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.array(z.string()).max(4000),
]);
const action = z
  .object({
    type: z.enum([
      "navigate",
      "back",
      "reset",
      "set",
      "toggle",
      "add",
      "remove",
      "validate",
    ]),
    target: identifier.optional(),
    key: identifier.optional(),
    value: mockValue.optional(),
    required: z.array(identifier).max(4000).optional(),
    errorKey: identifier.optional(),
  })
  .strict();
const element = z
  .object({
    tag: z
      .string()
      .refine((value) => DESIGN_TAGS.has(value))
      .optional(),
    name: z.string().optional(),
    text: z.string().optional(),
    className: z.string().optional(),
    attrs: z.record(z.string(), z.string()).optional(),
    style: z.record(z.string(), z.string()).optional(),
    children: z.array(identifier).max(4000).optional(),
    when: z
      .object({
        key: identifier,
        equals: mockValue.optional(),
        contains: z.string().optional(),
        empty: z.boolean().optional(),
        search: z.string().optional(),
        not: z.boolean().optional(),
      })
      .strict()
      .optional(),
    bind: z
      .object({ value: identifier.optional(), text: identifier.optional() })
      .strict()
      .optional(),
    on: z
      .object({
        click: z.array(action).max(32).optional(),
        input: z.array(action).max(32).optional(),
        change: z.array(action).max(32).optional(),
        submit: z.array(action).max(32).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const designSchema = z
  .object({
    format: z.literal(UI_DESIGN_FORMAT),
    root: identifier.optional(),
    elements: z
      .record(
        identifier,
        element.extend({
          tag: z.string().refine((value) => DESIGN_TAGS.has(value)),
        }),
      )
      .optional(),
    baseId: identifier.optional(),
    overrides: z.record(identifier, element).optional(),
    initialState: z.record(identifier, mockValue).optional(),
    assets: z.record(identifier, z.string()).optional(),
    css: z.string().optional(),
  })
  .strict();
export function readUiDesign(
  object: Pick<CanvasObject, "kind" | "data">,
): UiDesign | null {
  const value = object.data.uiDesign;
  return object.kind === "ui-design" &&
    value &&
    typeof value === "object" &&
    (value as UiDesign).format === UI_DESIGN_FORMAT
    ? (value as UiDesign)
    : null;
}
export function validateUiDesign(value: UiDesign): string[] {
  const errors: string[] = [];
  const result = designSchema.safeParse(value);
  if (!result.success)
    return result.error.issues
      .slice(0, 12)
      .map(
        (issue) =>
          `${issue.path.join(".") || "시안"}: 필드 형식과 지원 범위를 확인하세요 (${issue.code}).`,
      );
  if (new TextEncoder().encode(JSON.stringify(value)).length > 1_000_000)
    return ["시안 정본은 1MB 이하로 나눠 주세요."];
  if (value.format !== UI_DESIGN_FORMAT)
    return ["지원하지 않는 UI 시안 형식입니다."];
  const rawResource = (text: string) =>
    /personal-asset:|\/api\/(?:assets|snapshots)\/|bundle:/.test(text);
  if (value.css && rawResource(value.css))
    errors.push("CSS 자산은 assets에 선언하고 url(asset:이름)으로 참조하세요.");
  if (value.baseId) {
    if (value.root || value.elements)
      errors.push("상태 변형에는 공통 화면 참조와 예외만 저장하세요.");
  } else if (!value.root || !value.elements?.[value.root])
    errors.push("시안의 시작 요소가 없습니다.");
  const elements = value.elements ?? {};
  if (Object.keys(elements).length > UI_DESIGN_LIMITS.elements)
    errors.push("화면당 요소는 4000개까지 지원합니다.");
  if (
    Object.keys(value.overrides ?? {}).length > 4000 ||
    Object.keys(value.initialState ?? {}).length > 4000
  )
    errors.push("상태 항목은 4000개까지 지원합니다.");
  for (const [id, element] of Object.entries({
    ...elements,
    ...value.overrides,
  })) {
    for (const actions of Object.values(element.on ?? {}))
      for (const action of actions ?? []) {
        if (action.type === "navigate" && !action.target)
          errors.push(`${id}: 화면 이동 대상이 필요합니다.`);
        if (
          ["set", "toggle", "add", "remove"].includes(action.type) &&
          !action.key
        )
          errors.push(`${id}: 모의 상태 키가 필요합니다.`);
      }
    if (
      (element.className && rawResource(element.className)) ||
      Object.values(element.style ?? {}).some(rawResource)
    )
      errors.push(
        "스타일 자산은 assets에 선언하고 url(asset:이름)으로 참조하세요.",
      );
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id))
      errors.push("요소 ID는 영문·숫자·밑줄·하이픈 1~128자입니다.");
    if (element.tag && !DESIGN_TAGS.has(element.tag))
      errors.push(`지원하지 않는 HTML 요소: ${element.tag}`);
    if (element.children?.some((child) => !elements[child]) && !value.baseId)
      errors.push(`${id}: 연결된 자식 요소가 없습니다.`);
  }
  const visited = new Set<string>(),
    active = new Set<string>();
  function walk(id: string, depth: number) {
    if (active.has(id) || depth > UI_DESIGN_LIMITS.depth) {
      errors.push("요소가 순환하거나 64단계보다 깊습니다.");
      return;
    }
    if (visited.has(id)) {
      errors.push("같은 요소를 여러 부모 아래에 놓을 수 없습니다.");
      return;
    }
    visited.add(id);
    active.add(id);
    elements[id]?.children?.forEach((child) => walk(child, depth + 1));
    active.delete(id);
  }
  if (value.root) walk(value.root, 0);
  if (value.elements && visited.size !== Object.keys(elements).length)
    errors.push("루트에 연결되지 않은 요소가 있습니다.");
  return [...new Set(errors)];
}
export function resolveUiDesign(
  object: CanvasObject,
  objects: CanvasObject[],
  path = new Set<string>(),
): UiDesign {
  const design = readUiDesign(object);
  if (!design) throw Error("지원하지 않는 UI 시안입니다. 원문은 보존됩니다.");
  if (path.has(object.id) || path.size > 16)
    throw Error("상태 변형의 공통 화면 참조가 순환합니다. 연결을 수정하세요.");
  const errors = validateUiDesign(design);
  if (errors.length) throw Error(errors.join("\n"));
  if (!design.baseId) return design;
  const base = objects.find((item) => item.id === design.baseId);
  if (!base)
    throw Error("공통 화면이 없습니다. 원본을 복원하거나 연결을 수정하세요.");
  const resolved = resolveUiDesign(
    base,
    objects,
    new Set([...path, object.id]),
  );
  const elements = structuredClone(resolved.elements!);
  for (const [id, patch] of Object.entries(design.overrides ?? {})) {
    if (!elements[id])
      throw Error(`변형 대상 ${id}가 없습니다. 예외를 복구하세요.`);
    elements[id] = { ...elements[id], ...patch };
  }
  const result = {
    ...resolved,
    elements,
    assets: { ...resolved.assets, ...design.assets },
    initialState: { ...resolved.initialState, ...design.initialState },
    css: `${resolved.css ?? ""}\n${design.css ?? ""}`,
  };
  const issues = validateUiDesign(result);
  if (issues.length) throw Error(issues.join("\n"));
  return result;
}
export function designSourceObject(
  object: CanvasObject,
  objects: CanvasObject[],
): CanvasObject {
  const seen = new Set<string>();
  while (readUiDesign(object)?.baseId) {
    if (seen.has(object.id)) throw Error("공통 화면 참조가 순환합니다.");
    seen.add(object.id);
    const source = objects.find(
      (item) => item.id === readUiDesign(object)!.baseId,
    );
    if (!source) throw Error("공통 화면을 찾을 수 없습니다.");
    object = source;
  }
  return object;
}
export function createUiDesign(): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind: "ui-design",
    title: "UI 시안",
    x: 0,
    y: 0,
    width: 1440,
    height: 400,
    z: 1,
    color: "#ffffff",
    text: "",
    contentVersion: 1,
    data: {
      uiDesign: {
        format: UI_DESIGN_FORMAT,
        root: "page",
        elements: {
          page: {
            tag: "main",
            className: "min-h-96 bg-white p-12 text-slate-900",
            children: ["title", "intro"],
          },
          title: {
            tag: "h1",
            text: "새 UI 시안",
            className: "text-4xl font-semibold",
          },
          intro: {
            tag: "p",
            text: "외부 AI 도구에서 원하는 화면을 요청하세요. 요소를 선택하면 CLI로 현재 원문을 읽고 수정할 수 있습니다.",
            className: "mt-6 max-w-2xl text-lg leading-relaxed",
          },
        },
      } satisfies UiDesign,
    },
  };
}
export function remapUiDesign(
  design: UiDesign,
  objectIds: Map<string, string>,
): UiDesign {
  const result = structuredClone(design);
  // Element IDs are screen-local, and are deliberately stable in common states.
  if (result.baseId)
    result.baseId = objectIds.get(result.baseId) ?? result.baseId;
  for (const element of Object.values({
    ...result.elements,
    ...result.overrides,
  }))
    for (const actions of Object.values(element.on ?? {}))
      for (const action of actions ?? [])
        if (action.type === "navigate" && action.target)
          action.target = objectIds.get(action.target) ?? action.target;
  return result;
}
export function uiDesignAssetReferences(design: UiDesign): string[] {
  const refs = Object.values(design.assets ?? {});
  for (const element of Object.values({
    ...design.elements,
    ...design.overrides,
  }))
    for (const key of ["src", "poster"])
      if (element.attrs?.[key]) refs.push(element.attrs[key]);
  return [
    ...new Set(
      refs.filter((value) =>
        /^(?:personal-asset:|\/api\/(?:assets\/|snapshots\/)|bundle:)/.test(
          value,
        ),
      ),
    ),
  ];
}
export function remapUiDesignAssets(
  design: UiDesign,
  lookup: (reference: string) => string,
): UiDesign {
  const result = structuredClone(design);
  for (const [key, value] of Object.entries(result.assets ?? {}))
    result.assets![key] = lookup(value);
  for (const element of Object.values({
    ...result.elements,
    ...result.overrides,
  }))
    for (const key of ["src", "poster"])
      if (element.attrs?.[key]) element.attrs[key] = lookup(element.attrs[key]);
  return result;
}
export function uiDesignDependencies(design: UiDesign): string[] {
  const ids = design.baseId ? [design.baseId] : [];
  for (const element of Object.values({
    ...design.elements,
    ...design.overrides,
  }))
    for (const actions of Object.values(element.on ?? {}))
      for (const action of actions ?? [])
        if (action.type === "navigate" && action.target)
          ids.push(action.target);
  return [...new Set(ids)];
}
