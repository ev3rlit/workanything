import {
  validDesign,
  validStyle,
  validResponsive,
  validImage,
  type UiDesign,
  type UiImage,
} from "./progressivePresentation";
import type { CanvasObject, ObjectData } from "./document";

export const UI_FORMAT = "workanything.progressive-ui.v1";
export const UI_CATALOG = { id: "wa.shadcn.mockup", version: "1.1.0" } as const;
export const UI_LIMITS = {
  elements: 1000,
  depth: 48,
  children: 128,
  bytes: 900_000,
};
export const UI_COMPONENTS = [
  "Stack",
  "Grid",
  "Heading",
  "Text",
  "Card",
  "Separator",
  "Button",
  "Input",
  "Textarea",
  "Select",
  "Checkbox",
  "Badge",
  "Table",
  "Tabs",
  "Dialog",
  "Skeleton",
  "Image",
] as const;
export type UiElement = {
  type: string;
  props: Record<string, unknown>;
  children: string[];
};
export type UiSpec = { root: string; elements: Record<string, UiElement> };
export type UiValue = string | number | boolean | null;
export type UiAction =
  | { type: "navigate" | "openOverlay"; screenId: string }
  | { type: "back" | "closeOverlay" | "resetFlow" }
  | { type: "setMockState"; key: string; value: UiValue };
export type UiInteraction = {
  id: string;
  elementId: string;
  event: "press";
  action: UiAction;
};
export type UiScreen = {
  format: typeof UI_FORMAT;
  screenId: string;
  catalog: { id: string; version: string };
  ui: UiSpec;
  interactions: Record<string, UiInteraction>;
  theme: "light" | "dark";
  start?: boolean;
  viewport?: { width: number; height: number };
  design?: UiDesign;
  images?: Record<string, UiImage>;
};
export type UiPlayer = {
  screens: UiScreen[];
  start: string;
  current: string;
  history: string[];
  overlays: string[];
  mockState: Record<string, UiValue>;
  error?: string;
};

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const validId = (v: unknown): v is string =>
  typeof v === "string" &&
  !["constructor", "prototype", "__proto__"].includes(v) &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v);
const text = (v: unknown) => typeof v === "string" && v.length <= 10_000;
const strings = (v: unknown) =>
  Array.isArray(v) && v.length <= 100 && v.every(text);
const integer = (v: unknown, low: number, high: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= low && v <= high;
type Rule = { check: (v: unknown) => boolean; required?: boolean };
const optional = (check: Rule["check"]): Rule => ({ check });
const required = (check: Rule["check"]): Rule => ({ check, required: true });
const choices =
  (...values: unknown[]) =>
  (v: unknown) =>
    values.includes(v);
const variants = choices(
  "default",
  "secondary",
  "outline",
  "destructive",
  "ghost",
);
const space = optional((v) => integer(v, 0, 96));
const boolean = optional((v) => typeof v === "boolean");
const input = {
  name: required(validId),
  label: optional(text),
  placeholder: optional(text),
  value: optional(text),
  disabled: boolean,
};
const rules: Record<string, Record<string, Rule>> = {
  Stack: {
    direction: optional(choices("vertical", "horizontal")),
    gap: space,
    padding: space,
  },
  Grid: {
    columns: required((v) => integer(v, 1, 12)),
    gap: space,
    padding: space,
  },
  Heading: { text: required(text), level: optional(choices(1, 2, 3)) },
  Text: { text: required(text), muted: boolean },
  Card: { title: optional(text), description: optional(text) },
  Separator: {},
  Button: {
    label: required(text),
    variant: optional(variants),
    disabled: boolean,
  },
  Input: input,
  Textarea: input,
  Select: {
    name: required(validId),
    label: optional(text),
    options: required(strings),
    value: optional(text),
    disabled: boolean,
  },
  Checkbox: {
    name: required(validId),
    label: required(text),
    checked: boolean,
    disabled: boolean,
  },
  Badge: { text: required(text), variant: optional(variants) },
  Table: {
    columns: required(strings),
    rows: required(
      (v) =>
        Array.isArray(v) &&
        v.length <= 100 &&
        v.every((r) => Array.isArray(r) && r.length <= 20 && r.every(text)),
    ),
  },
  Tabs: { tabs: required(strings), value: optional(text) },
  Dialog: { title: required(text), description: optional(text) },
  Image: {
    assetId: required(validId),
    fit: optional(choices("cover", "contain")),
    alt: optional(text),
  },
  Skeleton: { height: optional((v) => integer(v, 1, 1000)) },
};
for (const definition of Object.values(rules)) {
  definition.style = optional(validStyle);
  definition.responsive = optional(validResponsive);
}
export const supportedUiCatalog = (
  catalog: { id?: string; version?: string } | undefined,
) =>
  catalog?.id === UI_CATALOG.id &&
  ["1.0.0", UI_CATALOG.version].includes(catalog.version ?? "");
const leaf = new Set([
  "Image",
  "Heading",
  "Text",
  "Separator",
  "Button",
  "Input",
  "Textarea",
  "Select",
  "Checkbox",
  "Badge",
  "Table",
  "Skeleton",
]);
function unknownKeys(
  value: Record<string, unknown>,
  allowed: string[],
  path: string,
  errors: string[],
) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      errors.push(`${path}/${key}: 허용되지 않은 필드`);
}
export function validateUiAction(value: unknown): string[] {
  if (!record(value)) return ["action: 동작 객체가 필요합니다"];
  const errors: string[] = [];
  const type = value.type;
  const allowed =
    type === "navigate" || type === "openOverlay"
      ? ["type", "screenId"]
      : type === "setMockState"
        ? ["type", "key", "value"]
        : ["type"];
  unknownKeys(value, allowed, "action", errors);
  if (
    !choices(
      "navigate",
      "back",
      "openOverlay",
      "closeOverlay",
      "setMockState",
      "resetFlow",
    )(type)
  )
    errors.push("action/type: 허용되지 않은 동작");
  if (
    (type === "navigate" || type === "openOverlay") &&
    !validId(value.screenId)
  )
    errors.push("action/screenId: 유효한 화면 ID가 필요합니다");
  if (
    type === "setMockState" &&
    (!validId(value.key) ||
      !(
        value.value === null ||
        text(value.value) ||
        typeof value.value === "boolean" ||
        (typeof value.value === "number" && Number.isFinite(value.value))
      ))
  )
    errors.push("action: 가상 상태의 키·값이 유효하지 않습니다");
  return errors;
}

/** Product boundary: no modules, arbitrary styles, HTML, expression evaluators, or device actions. */
export function validateScreen(
  value: unknown,
  { partial = false }: { partial?: boolean } = {},
): string[] {
  const errors: string[] = [];
  if (!record(value)) return ["화면 객체가 필요합니다"];
  let bytes: number;
  try {
    bytes = new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return ["JSON으로 저장할 수 없는 화면입니다"];
  }
  if (bytes > UI_LIMITS.bytes) return ["UI 화면 크기 제한을 초과했습니다"];
  unknownKeys(
    value,
    [
      "format",
      "screenId",
      "catalog",
      "ui",
      "interactions",
      "theme",
      "start",
      "design",
      "viewport",
      "images",
    ],
    "screen",
    errors,
  );
  if (value.format !== UI_FORMAT || !validId(value.screenId))
    errors.push("화면 형식·ID가 유효하지 않습니다");
  if (!record(value.catalog) || !supportedUiCatalog(value.catalog))
    errors.push(
      "지원하지 않는 카탈로그입니다. 원문을 보존하고 호환 버전을 선택하세요",
    );
  else unknownKeys(value.catalog, ["id", "version"], "catalog", errors);
  if (
    !choices("light", "dark")(value.theme) ||
    (value.start !== undefined && typeof value.start !== "boolean")
  )
    errors.push("테마·시작 화면 설정이 유효하지 않습니다");
  if (value.design !== undefined && !validDesign(value.design))
    errors.push("design: 시안 스타일 오류");
  if (
    value.viewport !== undefined &&
    (!record(value.viewport) ||
      Object.keys(value.viewport).some(
        (k) => !["width", "height"].includes(k),
      ) ||
      !integer(value.viewport.width, 240, 2560) ||
      !integer(value.viewport.height, 240, 4096))
  )
    errors.push("viewport: 화면 크기 오류");
  if (
    value.images !== undefined &&
    (!record(value.images) ||
      Object.keys(value.images).length > 32 ||
      Object.entries(value.images).some(
        ([id, image]) => !validId(id) || !validImage(image),
      ))
  )
    errors.push("images: 이미지 데이터 오류");
  if (
    record(value.catalog) &&
    value.catalog.version === "1.0.0" &&
    (value.design || value.images || value.viewport)
  )
    errors.push("1.1.0 카탈로그로 변경한 뒤 시안 표현 기능을 사용하세요");
  if (!record(value.ui) || !record(value.ui.elements))
    return [...errors, "ui/elements: 요소 map이 필요합니다"];
  unknownKeys(value.ui, ["root", "elements"], "ui", errors);
  const elements = value.ui.elements;
  const ids = Object.keys(elements);
  const parents = new Map<string, string>();
  if (ids.length > UI_LIMITS.elements)
    return [...errors, "요소 수 제한을 초과했습니다"];
  if ((!partial || value.ui.root !== undefined) && !validId(value.ui.root))
    errors.push("ui/root: 유효한 루트 ID가 필요합니다");
  if (
    !partial &&
    typeof value.ui.root === "string" &&
    !Object.hasOwn(elements, value.ui.root)
  )
    errors.push("ui/root: 루트 요소가 없습니다");
  for (const [id, node] of Object.entries(elements)) {
    if (!validId(id) || !record(node)) {
      errors.push(`elements/${id}: 요소 형식 오류`);
      continue;
    }
    unknownKeys(node, ["type", "props", "children"], `elements/${id}`, errors);
    const definition =
      typeof node.type === "string" && Object.hasOwn(rules, node.type)
        ? rules[node.type]
        : null;
    if (!definition) {
      errors.push(`elements/${id}/type: 허용되지 않은 컴포넌트`);
      continue;
    }
    if (!record(node.props)) {
      if (!partial) errors.push(`elements/${id}/props: 속성 map이 필요합니다`);
    } else {
      if (
        node.type === "Image" &&
        !partial &&
        (!record(value.images) ||
          !Object.hasOwn(value.images, String(node.props.assetId)))
      )
        errors.push(`elements/${id}: 이미지가 없습니다`);
      if (
        record(value.catalog) &&
        value.catalog.version === "1.0.0" &&
        (node.type === "Image" || node.props.style || node.props.responsive)
      )
        errors.push("1.1.0 카탈로그가 필요합니다");
      for (const [key, property] of Object.entries(node.props))
        if (!Object.hasOwn(definition, key) || !definition[key].check(property))
          errors.push(
            `elements/${id}/props/${key}: 허용되지 않은 속성 또는 값`,
          );
      if (!partial)
        for (const [key, rule] of Object.entries(definition))
          if (rule.required && !Object.hasOwn(node.props, key))
            errors.push(`elements/${id}/props/${key}: 필수 속성 누락`);
    }
    if (!Array.isArray(node.children)) {
      if (!partial) errors.push(`elements/${id}/children: 배열이 필요합니다`);
      continue;
    }
    if (
      node.children.length > UI_LIMITS.children ||
      new Set(node.children).size !== node.children.length ||
      node.children.some((child) => !validId(child))
    )
      errors.push(`elements/${id}/children: 자식 ID·수 제한 오류`);
    if (leaf.has(node.type as string) && node.children.length)
      errors.push(
        `elements/${id}/children: 이 컴포넌트는 자식을 가질 수 없습니다`,
      );
    if (!partial)
      for (const child of node.children)
        if (!Object.hasOwn(elements, child))
          errors.push(`elements/${id}/children: 누락된 요소 ${String(child)}`);
    for (const child of node.children)
      if (typeof child === "string") {
        const parent = parents.get(child);
        if (parent !== undefined && parent !== id)
          errors.push(
            `elements/${child}: 요소는 한 부모에서만 렌더링할 수 있습니다`,
          );
        parents.set(child, id);
      }
  }
  // Memoized subtree heights bound DAG traversal while still checking every possible deep path.
  const heights = new Map<string, number>();
  const height = (id: string, path: Set<string>): number => {
    if (path.has(id)) {
      errors.push(`elements/${id}: 순환 참조`);
      return UI_LIMITS.depth + 1;
    }
    if (path.size >= UI_LIMITS.depth) {
      errors.push(`elements/${id}: 깊이 제한 초과`);
      return UI_LIMITS.depth + 1;
    }
    const cached = heights.get(id);
    if (cached !== undefined) return cached;
    const node = elements[id];
    if (!record(node) || !Array.isArray(node.children)) return 1;
    const next = new Set(path).add(id);
    const depth = Math.min(
      UI_LIMITS.depth + 1,
      1 +
        Math.max(
          0,
          ...node.children
            .filter(
              (child): child is string =>
                typeof child === "string" && Object.hasOwn(elements, child),
            )
            .map((child) => height(child, next)),
        ),
    );
    heights.set(id, depth);
    if (depth > UI_LIMITS.depth) errors.push(`elements/${id}: 깊이 제한 초과`);
    return depth;
  };
  for (const id of ids) height(id, new Set());
  if (!record(value.interactions))
    errors.push("interactions: ID별 동작 map이 필요합니다");
  else {
    if (Object.keys(value.interactions).length > 1000)
      errors.push("동작 수 제한 초과");
    for (const [id, interaction] of Object.entries(value.interactions)) {
      if (!validId(id) || !record(interaction)) {
        errors.push(`interactions/${id}: 형식 오류`);
        continue;
      }
      unknownKeys(
        interaction,
        ["id", "elementId", "event", "action"],
        `interactions/${id}`,
        errors,
      );
      if (
        interaction.id !== id ||
        !validId(interaction.elementId) ||
        interaction.event !== "press"
      )
        errors.push(`interactions/${id}: ID·이벤트 오류`);
      if (
        !partial &&
        typeof interaction.elementId === "string" &&
        !Object.hasOwn(elements, interaction.elementId)
      )
        errors.push(`interactions/${id}: 출발 요소가 없습니다`);
      errors.push(
        ...validateUiAction(interaction.action).map(
          (e) => `interactions/${id}/${e}`,
        ),
      );
    }
  }
  return errors;
}

/** Stable edge IDs keep concurrent inserts and independent element props in separate shared maps. */
export function screenData(screen: UiScreen): ObjectData {
  return {
    progressiveUi: {
      ...screen,
      ui: {
        root: screen.ui.root,
        elements: Object.fromEntries(
          Object.entries(screen.ui.elements).map(([id, element]) => {
            const { children, ...node } = element;
            return [
              id,
              {
                ...node,
                childOrder: Object.fromEntries(
                  children.map((child, index) => [child, index]),
                ),
              },
            ];
          }),
        ),
      },
    },
  };
}
export type UiCatalogMigration = {
  original: UiScreen;
  candidate: UiScreen;
  baseCanonical: string;
  diff: { path: "/catalog/version"; before: string; after: string };
};
/** Explicit metadata-only adoption after checking the entire candidate against the installed catalog. */
export function prepareUiCatalogMigration(
  screen: UiScreen,
): UiCatalogMigration {
  if (
    screen.catalog?.id !== UI_CATALOG.id ||
    typeof screen.catalog.version !== "string" ||
    !screen.catalog.version ||
    screen.catalog.version.length > 128 ||
    screen.catalog.version === UI_CATALOG.version
  )
    throw Error("같은 카탈로그의 다른 버전 화면만 검토할 수 있습니다.");
  const original = structuredClone(screen);
  const candidate = {
    ...structuredClone(screen),
    catalog: { ...screen.catalog, version: UI_CATALOG.version },
  };
  const errors = validateScreen(candidate);
  if (errors.length) throw Error(errors.join("\n"));
  return {
    original,
    candidate,
    baseCanonical: JSON.stringify(original),
    diff: {
      path: "/catalog/version",
      before: original.catalog.version,
      after: candidate.catalog.version,
    },
  };
}
export function readScreen(object: CanvasObject): UiScreen | null {
  const value = object.data.progressiveUi;
  if (
    object.kind !== "ui-screen" ||
    !record(value) ||
    !record(value.ui) ||
    !record(value.ui.elements)
  )
    return null;
  const elements = Object.fromEntries(
    Object.entries(value.ui.elements).map(([id, raw]) => {
      if (
        !record(raw) ||
        !record(raw.childOrder) ||
        raw.children !== undefined ||
        Object.values(raw.childOrder).some(
          (n) =>
            typeof n !== "number" ||
            !Number.isFinite(n) ||
            Math.abs(n) > 1_000_000,
        )
      )
        return [id, raw];
      const { childOrder, ...node } = raw;
      const children = Object.entries(childOrder)
        .sort(
          ([a, n], [b, m]) =>
            Number(n) - Number(m) || (a < b ? -1 : a > b ? 1 : 0),
        )
        .map(([child]) => child);
      return [id, { ...node, children }];
    }),
  );
  return { ...value, ui: { ...value.ui, elements } } as UiScreen;
}
export function createUiScreen(id: string = crypto.randomUUID()): CanvasObject {
  const screen: UiScreen = {
    format: UI_FORMAT,
    screenId: id,
    catalog: { ...UI_CATALOG },
    theme: "light",
    viewport: { width: 420, height: 560 },
    ui: {
      root: "layout",
      elements: {
        layout: {
          type: "Stack",
          props: { direction: "vertical", gap: 16, padding: 24 },
          children: ["title", "description", "button"],
        },
        title: {
          type: "Heading",
          props: { text: "새 UI 화면", level: 1 },
          children: [],
        },
        description: {
          type: "Text",
          props: {
            text: "요소를 선택해 문구와 속성을 편집하고 화면을 연결하세요.",
            muted: true,
          },
          children: [],
        },
        button: { type: "Button", props: { label: "시작하기" }, children: [] },
      },
    },
    interactions: {},
  };
  return {
    id,
    kind: "ui-screen",
    title: "UI 화면",
    text: "",
    x: 0,
    y: 0,
    width: 420,
    height: 560,
    z: 0,
    color: "#ffffff",
    contentVersion: 1,
    data: screenData(screen),
  };
}
export function demoUiScreens(): CanvasObject[] {
  const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
  const make = (
    index: number,
    title: string,
    elements: Record<string, UiElement>,
    children: string[],
    interactions: Record<string, UiInteraction>,
  ) => {
    const object = createUiScreen(ids[index]);
    const screen = readScreen(object)!;
    screen.start = index === 0;
    screen.ui.elements = {
      layout: {
        type: index === 3 ? "Dialog" : "Stack",
        props:
          index === 3
            ? { title }
            : { direction: "vertical", gap: 16, padding: 24 },
        children: index === 3 ? children : ["title", ...children],
      },
      title: {
        type: "Heading",
        props: { text: title, level: 1 },
        children: [],
      },
      ...elements,
    };
    screen.interactions = interactions;
    return {
      ...object,
      title,
      x: index * 470,
      z: index,
      data: screenData(screen),
    };
  };
  const el = (type: string, props: Record<string, unknown>): UiElement => ({
    type,
    props,
    children: [],
  });
  const link = (id: string, action: UiAction): UiInteraction => ({
    id,
    elementId: id,
    event: "press",
    action,
  });
  return [
    make(
      0,
      "오늘의 작업",
      {
        subtitle: el("Text", {
          text: "한 번에 하나씩, 중요한 일에 집중하세요.",
          muted: true,
        }),
        status: el("Badge", { text: "진행 중 · 1개", variant: "secondary" }),
        task: el("Card", {
          title: "출시 페이지 검토",
          description: "팀이 작성한 문구와 화면을 확인합니다.",
        }),
        detail: el("Button", { label: "작업 상세 보기" }),
      },
      ["subtitle", "status", "task", "detail"],
      { detail: link("detail", { type: "navigate", screenId: ids[1] }) },
    ),
    make(
      1,
      "작업 상세",
      {
        description: el("Text", {
          text: "검토 결과를 적고 완료 버튼으로 다음 단계를 확인하세요.",
        }),
        note: el("Input", {
          name: "note",
          label: "검토 메모",
          placeholder: "한글로 메모를 입력하세요",
        }),
        complete: el("Button", { label: "완료 처리" }),
        back: el("Button", { label: "뒤로 가기", variant: "outline" }),
      },
      ["description", "note", "complete", "back"],
      {
        complete: link("complete", { type: "openOverlay", screenId: ids[3] }),
        back: link("back", { type: "back" }),
      },
    ),
    make(
      2,
      "작업을 완료했어요",
      {
        status: el("Badge", { text: "완료" }),
        description: el("Text", {
          text: "메모와 함께 작업을 마쳤습니다. 다음 작업을 준비해 보세요.",
        }),
        back: el("Button", { label: "뒤로 가기", variant: "outline" }),
        reset: el("Button", { label: "처음으로" }),
      },
      ["status", "description", "back", "reset"],
      {
        back: link("back", { type: "back" }),
        reset: link("reset", { type: "resetFlow" }),
      },
    ),
    make(
      3,
      "작업을 완료할까요?",
      {
        description: el("Text", {
          text: "이 화면은 시연용입니다. 실제 작업 데이터는 변경하지 않습니다.",
        }),
        confirm: el("Button", { label: "완료 확인" }),
        cancel: el("Button", { label: "취소", variant: "outline" }),
      },
      ["description", "confirm", "cancel"],
      {
        confirm: link("confirm", { type: "navigate", screenId: ids[2] }),
        cancel: link("cancel", { type: "closeOverlay" }),
      },
    ),
  ];
}
export function brokenConnections(screens: UiScreen[]): string[] {
  const ids = new Set(screens.map((screen) => screen.screenId));
  return screens.flatMap((screen) =>
    Object.values(screen.interactions ?? {}).flatMap((interaction) => {
      const action = interaction?.action;
      if (!action) return [`${screen.screenId}: 연결 형식 오류`];
      return (action.type === "navigate" || action.type === "openOverlay") &&
        !ids.has(action.screenId)
        ? [
            `${screen.screenId}/${interaction.elementId}: 목적 화면 ${action.screenId} 없음`,
          ]
        : [];
    }),
  );
}
/** Keep invalid reachable screens and duplicate IDs for createPlayer to reject explicitly. */
export function prototypeFlowScreens(
  screens: readonly UiScreen[],
  startId: string,
): UiScreen[] {
  const byId = new Map<string, UiScreen[]>();
  for (const screen of screens) {
    if (!record(screen) || typeof screen.screenId !== "string") continue;
    const matches = byId.get(screen.screenId) ?? [];
    matches.push(screen);
    byId.set(screen.screenId, matches);
  }
  const reachable = new Set([startId]);
  const queue = [startId];
  for (let index = 0; index < queue.length; index++)
    for (const screen of byId.get(queue[index]) ?? []) {
      if (!record(screen.interactions)) continue;
      for (const interaction of Object.values(screen.interactions)) {
        const action = record(interaction) ? interaction.action : undefined;
        if (
          !record(action) ||
          (action.type !== "navigate" && action.type !== "openOverlay") ||
          typeof action.screenId !== "string" ||
          reachable.has(action.screenId)
        )
          continue;
        reachable.add(action.screenId);
        queue.push(action.screenId);
      }
    }
  return screens.filter(
    (screen) => record(screen) && reachable.has(screen.screenId),
  );
}
export function createPlayer(screens: UiScreen[], startId?: string): UiPlayer {
  if (!screens.length) throw new Error("재생할 UI 화면이 없습니다");
  for (const screen of screens) {
    const errors = validateScreen(screen);
    if (errors.length) throw new Error(errors.join("\n"));
  }
  if (new Set(screens.map((s) => s.screenId)).size !== screens.length)
    throw new Error("중복 화면 ID");
  const start =
    startId ?? screens.find((s) => s.start)?.screenId ?? screens[0].screenId;
  if (!screens.some((s) => s.screenId === start))
    throw new Error("시작 화면이 없습니다");
  return {
    screens: structuredClone(screens),
    start,
    current: start,
    history: [],
    overlays: [],
    mockState: {},
  };
}
export function stepPlayer(state: UiPlayer, action: UiAction): UiPlayer {
  const errors = validateUiAction(action);
  if (errors.length) return { ...state, error: errors.join("\n") };
  const base = { ...state, error: undefined };
  switch (action.type) {
    case "navigate":
    case "openOverlay":
      if (!state.screens.some((s) => s.screenId === action.screenId))
        return { ...state, error: "연결할 화면을 찾을 수 없습니다" };
      if (action.type === "openOverlay" && state.overlays.length >= 16)
        return { ...state, error: "모달은 최대 16개까지 겹칠 수 있습니다" };
      return action.type === "navigate"
        ? {
            ...base,
            current: action.screenId,
            history: [...state.history, state.current].slice(-1000),
            overlays: [],
          }
        : { ...base, overlays: [...state.overlays, action.screenId] };
    case "back":
      return state.overlays.length
        ? { ...base, overlays: state.overlays.slice(0, -1) }
        : {
            ...base,
            current: state.history.at(-1) ?? state.current,
            history: state.history.slice(0, -1),
          };
    case "closeOverlay":
      return { ...base, overlays: state.overlays.slice(0, -1) };
    case "setMockState":
      return {
        ...base,
        mockState: { ...state.mockState, [action.key]: action.value },
      };
    case "resetFlow":
      return {
        ...base,
        current: state.start,
        history: [],
        overlays: [],
        mockState: {},
      };
  }
}
