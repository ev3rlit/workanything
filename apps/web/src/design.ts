import * as Y from "yjs";
import { svgGradient } from "./paint";
import {
  inspectDesign,
  isDesignRecord,
  clearDesignInspection,
  inspectInstance,
} from "./designValidation";
import {
  insertObject,
  sharedData,
  copiedData,
  reconcileShared,
  libraryMemberOf,
  libraryFontScopeOf,
  type CanvasObject,
  type DocumentSession,
} from "./document";

export type ThemeValues = Record<string, string>;
export type VariableType = "color" | "number" | "string" | "boolean";
export type VariableValue = string | number | boolean | { alias: string };
export type PaintStop = {
  id: string;
  order: number;
  offset: number;
  color: string;
  opacity?: number;
};
export type MeshPoint = {
  id: string;
  row: number;
  column: number;
  x: number;
  y: number;
  color: string;
  opacity?: number;
};
export type PaintMesh = {
  rows: number;
  columns: number;
  points: Record<string, MeshPoint>;
};
export type Paint = {
  id: string;
  order: number;
  type: "solid" | "linear" | "radial" | "angular" | "mesh" | "shader";
  color?: string;
  opacity?: number;
  blend?: string;
  angle?: number;
  cx?: number;
  cy?: number;
  length?: number;
  rx?: number;
  ry?: number;
  rotation?: number;
  stops?: Record<string, PaintStop>;
  mesh?: PaintMesh;
  shaderId?: string;
};
export type ShaderEffect = {
  id: string;
  order: number;
  shaderId: string;
  enabled?: boolean;
};
export type PathPoint = {
  id: string;
  order: number;
  x: number;
  y: number;
  inX?: number;
  inY?: number;
  outX?: number;
  outY?: number;
};
export type Layout = {
  direction: "none" | "horizontal" | "vertical";
  gap?: number;
  padding?: number | [number, number, number, number];
  justify?: "start" | "center" | "end" | "space-between" | "space-around";
  align?: "start" | "center" | "end" | "stretch";
  widthMode?: "fixed" | "hug" | "fill";
  heightMode?: "fixed" | "hug" | "fill";
  absolute?: boolean;
  clip?: boolean;
};
export type Design = {
  fills?: Record<string, Paint>;
  stroke?: {
    color: string;
    width: number;
    align: "inside" | "center" | "outside";
  };
  opacity?: number;
  blend?: string;
  radius?: number;
  shadows?: Record<
    string,
    {
      id: string;
      order: number;
      x: number;
      y: number;
      blur: number;
      spread: number;
      color: string;
      inset?: boolean;
    }
  >;
  blur?: number;
  shaderEffects?: Record<string, ShaderEffect>;
  typography?: {
    family?: string;
    size?: number;
    weight?: number;
    lineHeight?: number;
    align?: "left" | "center" | "right";
  };
  layout?: Layout;
  bindings?: Record<string, string>;
  theme?: ThemeValues;
  path?: {
    pathD?: string;
    closed?: boolean;
    points?: Record<string, PathPoint>;
  };
  icon?: string;
  /** Lucide's 24px viewBox stroke; independent of the object's outline. */
  iconStrokeWidth?: number;
  slot?: { name: string; recommendedIds?: string[] };
  [key: string]: unknown;
};
export type Instance = {
  sourceId: string;
  overrides?: Record<string, Record<string, unknown>>;
  overrideFields?: Record<string, unknown>;
};
export type Variable = {
  type: VariableType;
  name: string;
  value: VariableValue;
  values?: Record<
    string,
    { id: string; order: number; when: ThemeValues; value: VariableValue }
  >;
};
export function duplicateVariable(
  session: DocumentSession,
  source: CanvasObject,
): string {
  if (!session.editable) throw new Error("변수를 복제할 편집 권한이 없습니다.");
  if (source.kind !== "variable" || !source.data.variable)
    throw new Error("복제할 변수가 없습니다");
  const copy = structuredClone(source),
    variable = copy.data.variable as Variable;
  const names = new Set(
    session
      .snapshot()
      .objects.filter((item) => item.kind === "variable")
      .map((item) => (item.data.variable as Variable)?.name),
  );
  let suffix = 1;
  let name = `${variable.name} 복사`;
  while (names.has(name)) name = `${variable.name} 복사 ${++suffix}`;
  copy.id = crypto.randomUUID();
  copy.title = name;
  copy.data = copiedData(copy.data);
  (copy.data.variable as Variable).name = name;
  if (libraryMemberOf(copy)) delete copy.data.libraryMember;
  delete copy.parentId;
  session.add(copy);
  return copy.id;
}
export type ResolvedDesignNode = CanvasObject & {
  children: ResolvedDesignNode[];
  sourceObjectId: string;
  instanceId?: string;
  sourcePath: string;
  issues: string[];
};
export const DESIGN_KINDS = new Set([
  "frame",
  "component",
  "instance",
  "path",
  "icon",
  "slot",
]);
export const METADATA_KINDS = new Set([
  "variable",
  "theme",
  "font",
  "library",
  "canvas-info",
  "ide-file",
]);
export const isLibraryDefinition = (object: CanvasObject) =>
  Boolean(libraryMemberOf(object));
export const DEFAULT_THEME: ThemeValues = { mode: "light" };
const finite = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const clone = <T>(value: T): T => structuredClone(value);
export const designOf = (object: CanvasObject): Design =>
  object.kind.startsWith("plugin:")
    ? {}
    : (inspectDesign(object.data.design).value as Design);
export const designProblems = (object: CanvasObject): string[] =>
  object.kind.startsWith("plugin:")
    ? []
    : inspectDesign(object.data.design).issues;
export const instanceProblems = (object: CanvasObject): string[] =>
  object.kind === "instance" ? inspectInstance(object.data.instance) : [];
export const ordered = <T extends { order?: number; id?: string }>(
  values: Record<string, T> | undefined,
): T[] =>
  Object.values(values ?? {})
    .filter((value): value is T => isDesignRecord(value))
    .sort(
      (a, b) =>
        finite(a.order) - finite(b.order) ||
        String(a.id).localeCompare(String(b.id)),
    );
export const isDesignObject = (object: CanvasObject) =>
  !object.kind.startsWith("plugin:") &&
  (DESIGN_KINDS.has(object.kind) ||
    Boolean(object.data.design) ||
    Boolean(object.data.importStyle));

function getPath(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (current, key) =>
        current && typeof current === "object"
          ? (current as Record<string, unknown>)[key]
          : undefined,
      value,
    );
}
function setPath(value: Record<string, unknown>, path: string, next: unknown) {
  const keys = path.split(".");
  if (
    keys.some((key) => ["__proto__", "prototype", "constructor"].includes(key))
  )
    throw new Error("허용하지 않는 속성 경로입니다");
  let current = value;
  for (const key of keys.slice(0, -1)) {
    if (
      !current[key] ||
      typeof current[key] !== "object" ||
      Array.isArray(current[key])
    )
      current[key] = {};
    current = current[key] as Record<string, unknown>;
  }
  if (next === undefined) delete current[keys.at(-1)!];
  else current[keys.at(-1)!] = next;
}
function defaultValue(type: VariableType): string | number | boolean {
  return type === "number"
    ? 0
    : type === "boolean"
      ? false
      : type === "color"
        ? "#000000"
        : "";
}
export function resolveVariable(
  objects: CanvasObject[],
  id: string,
  theme: ThemeValues = DEFAULT_THEME,
  expected?: VariableType,
  trail: string[] = [],
): { value: string | number | boolean; issues: string[] } {
  const object = objects.find(
    (item) => item.id === id && item.kind === "variable",
  );
  const variable = object?.data.variable as Variable | undefined;
  if (!variable)
    return {
      value: defaultValue(expected ?? "string"),
      issues: [`변수 ${id}가 없습니다`],
    };
  if (expected && variable.type !== expected)
    return {
      value: defaultValue(expected),
      issues: [`변수 ${variable.name}의 타입이 ${expected}와 다릅니다`],
    };
  if (trail.includes(id))
    return {
      value: defaultValue(variable.type),
      issues: [`변수 별칭 순환: ${trail.concat(id).join(" → ")}`],
    };
  let value = variable.value;
  for (const candidate of ordered(variable.values))
    if (Object.entries(candidate.when).every(([axis, v]) => theme[axis] === v))
      value = candidate.value;
  if (value && typeof value === "object" && "alias" in value)
    return resolveVariable(
      objects,
      value.alias,
      theme,
      variable.type,
      trail.concat(id),
    );
  const valid =
    variable.type === "number"
      ? typeof value === "number" && Number.isFinite(value)
      : variable.type === "boolean"
        ? typeof value === "boolean"
        : typeof value === "string";
  return valid
    ? { value: value as string | number | boolean, issues: [] }
    : {
        value: defaultValue(variable.type),
        issues: [`변수 ${variable.name}의 값 형식을 확인하세요`],
      };
}
export function documentTheme(objects: CanvasObject[]): ThemeValues {
  return objects
    .filter((item) => item.kind === "theme" && !isLibraryDefinition(item))
    .sort((a, b) => a.id.localeCompare(b.id))
    .reduce(
      (theme, item) => ({
        ...theme,
        ...((item.data.theme as { selected?: ThemeValues })?.selected ?? {}),
      }),
      { ...DEFAULT_THEME },
    );
}
function applyBindings(
  node: ResolvedDesignNode,
  objects: CanvasObject[],
  theme: ThemeValues,
) {
  const bindings = designOf(node).bindings ?? {};
  for (const [encodedField, id] of Object.entries(bindings)) {
    const field = encodedField.replaceAll("%2E", ".");
    const expected: VariableType =
      field === "visible"
        ? "boolean"
        : field === "color" ||
            field.endsWith(".color") ||
            field.endsWith(".foreground")
          ? "color"
          : field === "text" ||
              field.endsWith(".family") ||
              field.endsWith(".icon")
            ? "string"
            : "number";
    const resolved = resolveVariable(objects, id, theme, expected);
    node.issues.push(...resolved.issues);
    if (field === "visible") node.data.hidden = !resolved.value;
    else
      setPath(
        node,
        field.startsWith("design.") ? `data.${field}` : field,
        resolved.value,
      );
  }
  clearDesignInspection(node.data.design);
  for (const issue of designProblems(node))
    if (!node.issues.includes(issue)) node.issues.push(issue);
}
type Layer = {
  base: string;
  overrides: Record<string, Record<string, unknown>>;
};
const relativePath = (path: string, base: string) =>
  base
    ? path === base
      ? "$root"
      : path.startsWith(base + "/")
        ? path.slice(base.length + 1)
        : null
    : path || "$root";
const childPath = (parent: string, id: string) =>
  parent ? `${parent}/${id}` : id;

export function resolveDesignTree(
  objects: CanvasObject[],
  rootId: string,
  theme: ThemeValues = documentTheme(objects),
): ResolvedDesignNode {
  return resolveIndexedTree(objects, rootId, theme, designIndex(objects));
}
function designIndex(objects: CanvasObject[]) {
  const index = new Map(objects.map((item) => [item.id, item]));
  const children = new Map<string, CanvasObject[]>();
  for (const item of objects)
    if (item.parentId) {
      const list = children.get(item.parentId);
      if (list) list.push(item);
      else children.set(item.parentId, [item]);
    }
  for (const list of children.values())
    list.sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  return { index, children };
}
function resolveIndexedTree(
  objects: CanvasObject[],
  rootId: string,
  theme: ThemeValues,
  scene: ReturnType<typeof designIndex>,
): ResolvedDesignNode {
  const { index, children } = scene;
  let count = 0;
  function build(
    raw: CanvasObject,
    x: number,
    y: number,
    path: string,
    instanceId: string | undefined,
    layers: Layer[],
    inheritedTheme: ThemeValues,
    stack: string[],
    ancestors: string[] = [],
  ): ResolvedDesignNode {
    count++;
    const base = clone(raw);
    // Local optimistic state may temporarily contain a cycle which the server
    // rejects. Keep the UI usable for correction/export instead of recursing
    // until React crashes. This affects derived rendering, never shared data.
    if (ancestors.includes(raw.id) || ancestors.length >= 64 || count > 20000)
      return {
        ...base,
        x,
        y,
        id: instanceId ? `${instanceId}/${path}` : base.id,
        children: [],
        sourceObjectId: raw.id,
        instanceId,
        sourcePath: path || "$root",
        issues: [
          "부모·컴포넌트 관계가 순환하거나 화면 표시 깊이 제한에 도달했습니다. 관계를 수정하세요.",
        ],
      };
    const localIssues: string[] = libraryMemberOf(base)?.missing
      ? [
          "라이브러리 원본에서 제거된 정의의 고정 사본입니다. 연결을 다시 확인하거나 독립 복사하세요.",
        ]
      : [];
    for (const layer of layers) {
      const key = relativePath(path, layer.base);
      if (key)
        for (const [field, value] of Object.entries(
          layer.overrides[key] ?? {},
        )) {
          setPath(
            base,
            field.startsWith("design.") ? `data.${field}` : field,
            clone(value),
          );
          if (!field.startsWith("design.bindings.")) {
            const bindings = (base.data.design as Design | undefined)?.bindings;
            if (isDesignRecord(bindings)) {
              delete bindings[field];
              delete bindings[field.replaceAll(".", "%2E")];
            }
          }
        }
    }
    localIssues.push(...designProblems(base));
    const ownTheme = { ...inheritedTheme, ...(designOf(base).theme ?? {}) };
    if (base.kind === "instance") {
      const invalidInstance = instanceProblems(base);
      const instance = base.data.instance
        ? decodeOverridePaths(base.data.instance as Instance)
        : undefined;
      const source = instance ? index.get(instance.sourceId) : undefined;
      if (
        !source ||
        stack.includes(source.id) ||
        stack.length > 24 ||
        count > 20000
      ) {
        return {
          ...base,
          x,
          y,
          id: instanceId ? `${instanceId}/${path}` : base.id,
          children: [],
          sourceObjectId: base.id,
          instanceId,
          sourcePath: path || "$root",
          issues: [
            ...localIssues,
            ...invalidInstance,
            !source
              ? "컴포넌트 원본을 찾을 수 없습니다"
              : "컴포넌트 참조가 순환하거나 깊이 제한에 도달했습니다",
          ],
        };
      }
      const rootInstanceId = instanceId ?? base.id;
      const expanded = build(
        source,
        x,
        y,
        path,
        rootInstanceId,
        [{ base: path, overrides: instance?.overrides ?? {} }, ...layers],
        ownTheme,
        stack.concat(source.id),
        ancestors.concat(raw.id),
      );
      expanded.id = instanceId ? `${instanceId}/${path}` : base.id;
      expanded.kind = "instance";
      expanded.title = base.title;
      expanded.instanceId = rootInstanceId;
      expanded.issues.push(...localIssues, ...invalidInstance);
      expanded.data = {
        ...expanded.data,
        review: clone(base.data.review),
        effectSnapshot: instanceId
          ? undefined
          : clone(base.data.effectSnapshot),
        instance: clone(invalidInstance.length ? base.data.instance : instance),
        __resolvedKind: source.kind,
      };
      return expanded;
    }
    const node: ResolvedDesignNode = {
      ...base,
      x,
      y,
      id: instanceId ? `${instanceId}/${path || "$root"}` : base.id,
      children: [],
      sourceObjectId: raw.id,
      instanceId,
      sourcePath: path || "$root",
      issues: localIssues,
    };
    node.data.__resolvedTheme = clone(ownTheme);
    if (instanceId) delete node.data.effectSnapshot;
    applyBindings(node, objects, ownTheme);
    const family = designOf(node).typography?.family;
    const library =
      libraryMemberOf(base)?.libraryId ?? libraryFontScopeOf(base);
    if (family && library) {
      const registered = objects.find(
        (object) =>
          object.kind === "font" &&
          (libraryMemberOf(object)?.libraryId ?? libraryFontScopeOf(object)) ===
            library &&
          (object.data.font as { sourceFamily?: string } | undefined)
            ?.sourceFamily === family,
      );
      if (registered)
        designOf(node).typography!.family = (
          registered.data.font as { family: string }
        ).family;
    }
    let rawChildren = (children.get(raw.id) ?? []).filter(
      (child) =>
        !libraryMemberOf(child)?.missing || !!libraryMemberOf(base)?.missing,
    );
    const slot = designOf(base).slot || base.kind === "slot";
    if (slot && instanceId) {
      const slotChildren = (children.get(instanceId) ?? []).filter(
        (item) => item.data.slotPath === (path || "$root"),
      );
      if (slotChildren.length) {
        const instance = index.get(instanceId)!;
        node.children = slotChildren.map((item) =>
          build(
            item,
            node.x + item.x - instance.x,
            node.y + item.y - instance.y,
            childPath(path, item.id),
            instanceId,
            layers,
            ownTheme,
            stack,
            ancestors.concat(raw.id),
          ),
        );
      } else
        node.children = rawChildren.map((item) =>
          build(
            item,
            node.x + item.x - base.x,
            node.y + item.y - base.y,
            childPath(path, item.id),
            instanceId,
            layers,
            ownTheme,
            stack,
            ancestors.concat(raw.id),
          ),
        );
    } else
      node.children = rawChildren
        .filter((item) => !item.data.slotPath)
        .map((item) =>
          build(
            item,
            node.x + item.x - base.x,
            node.y + item.y - base.y,
            childPath(path, item.id),
            instanceId,
            layers,
            ownTheme,
            stack,
            ancestors.concat(raw.id),
          ),
        );
    layoutNode(node);
    return node;
  }
  const root = index.get(rootId);
  if (!root) throw new Error("오브젝트가 없습니다");
  return build(root, root.x, root.y, "", undefined, [], theme, [
    root.kind === "component" ? root.id : "",
  ]);
}

function padding(layout: Layout): [number, number, number, number] {
  const value = layout.padding ?? 0;
  return Array.isArray(value) ? value : [value, value, value, value];
}
function translate(node: ResolvedDesignNode, x: number, y: number) {
  const dx = x - node.x,
    dy = y - node.y;
  node.x = x;
  node.y = y;
  for (const child of node.children)
    translate(child, child.x + dx, child.y + dy);
}
function layoutNode(node: ResolvedDesignNode) {
  const layout = designOf(node).layout;
  if (!layout) return;
  const [pt, pr, pb, pl] = padding(layout).map((v) =>
    Math.max(0, finite(v)),
  ) as [number, number, number, number];
  const flow = node.children.filter(
    (child) => !child.data.hidden && !designOf(child).layout?.absolute,
  );
  const gap = Math.max(0, finite(layout.gap));
  const horizontal = layout.direction === "horizontal";
  if (!layout.direction || layout.direction === "none") {
    if (layout.widthMode === "hug" && flow.length)
      node.width = Math.max(
        1,
        ...flow.map((child) => child.x - node.x + child.width + pr),
      );
    if (layout.heightMode === "hug" && flow.length)
      node.height = Math.max(
        1,
        ...flow.map((child) => child.y - node.y + child.height + pb),
      );
    return;
  }
  const main = (child: ResolvedDesignNode) =>
    horizontal ? child.width : child.height;
  const cross = (child: ResolvedDesignNode) =>
    horizontal ? child.height : child.width;
  const mainMode = horizontal ? "widthMode" : "heightMode",
    crossMode = horizontal ? "heightMode" : "widthMode";
  const mainPad = horizontal ? pl + pr : pt + pb,
    crossPad = horizontal ? pt + pb : pl + pr;
  const fixed = flow.filter(
    (child) => designOf(child).layout?.[mainMode] !== "fill",
  );
  const fixedMain =
    fixed.reduce((sum, child) => sum + main(child), 0) +
    Math.max(0, flow.length - 1) * gap;
  if (layout[mainMode] === "hug" && fixed.length) {
    if (horizontal) node.width = Math.max(1, fixedMain + mainPad);
    else node.height = Math.max(1, fixedMain + mainPad);
  }
  if (layout[crossMode] === "hug" && flow.length) {
    const measured = flow.filter(
      (child) => designOf(child).layout?.[crossMode] !== "fill",
    );
    // A Hug/Fill dependency has no intrinsic extent. Keep the stored fallback
    // size, as on the main axis, rather than collapsing the cross axis to 1px.
    if (measured.length) {
      const size = Math.max(1, ...measured.map(cross)) + crossPad;
      if (horizontal) node.height = size;
      else node.width = size;
    }
  }
  const innerMain = Math.max(
      1,
      (horizontal ? node.width : node.height) - mainPad,
    ),
    innerCross = Math.max(
      1,
      (horizontal ? node.height : node.width) - crossPad,
    );
  const fills = flow.filter(
    (child) => designOf(child).layout?.[mainMode] === "fill",
  );
  const share = Math.max(
    1,
    (innerMain - fixedMain) / Math.max(1, fills.length),
  );
  for (const child of flow) {
    if (designOf(child).layout?.[mainMode] === "fill") {
      if (horizontal) child.width = share;
      else child.height = share;
    }
    if (
      designOf(child).layout?.[crossMode] === "fill" ||
      layout.align === "stretch"
    ) {
      if (horizontal) child.height = innerCross;
      else child.width = innerCross;
    }
    layoutNode(child);
  }
  const remaining =
    innerMain -
    flow.reduce((sum, child) => sum + main(child), 0) -
    gap * Math.max(0, flow.length - 1);
  let start = 0,
    spacing = gap;
  if (layout.justify === "center") start = remaining / 2;
  else if (layout.justify === "end") start = remaining;
  else if (
    layout.justify === "space-between" &&
    flow.length > 1 &&
    remaining > 0
  )
    spacing += remaining / (flow.length - 1);
  else if (layout.justify === "space-around" && flow.length && remaining > 0) {
    spacing += remaining / flow.length;
    start = remaining / (flow.length * 2);
  }
  let cursor = start;
  for (const child of flow) {
    const delta = innerCross - cross(child);
    const crossOffset =
      layout.align === "center"
        ? delta / 2
        : layout.align === "end"
          ? delta
          : 0;
    translate(
      child,
      node.x + pl + (horizontal ? cursor : crossOffset),
      node.y + pt + (horizontal ? crossOffset : cursor),
    );
    cursor += main(child) + spacing;
  }
}

export function resolveCanvasObjects(
  objects: CanvasObject[],
  theme: ThemeValues = documentTheme(objects),
): CanvasObject[] {
  // One index per immutable scene, rather than rebuilding all 5,000 nodes for
  // every root. Each tree still has its own cycle/depth/expansion budget.
  const scene = designIndex(objects),
    { index } = scene;
  const renderedByAncestor = (object: CanvasObject) => {
    let parent = object.parentId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const candidate = index.get(parent);
      if (!candidate) break;
      if (isDesignObject(candidate)) return true;
      parent = candidate.parentId;
    }
    return false;
  };
  return objects
    .filter(
      (item) =>
        !METADATA_KINDS.has(item.kind) &&
        !isLibraryDefinition(item) &&
        !renderedByAncestor(item),
    )
    .map((item) => {
      if (!isDesignObject(item)) return item;
      const resolved = resolveIndexedTree(objects, item.id, theme, scene);
      return {
        ...resolved,
        data: {
          ...resolved.data,
          __resolvedChildren: resolved.children,
          __resolvedIssues: resolved.issues,
        },
      };
    });
}

export function rgba(color: string, opacity = 1): string {
  const match = /^#([\da-f]{6})([\da-f]{2})?$/i.exec(color);
  if (!match)
    return opacity === 1
      ? color
      : `color-mix(in srgb, ${color} ${Math.max(0, Math.min(1, opacity)) * 100}%, transparent)`;
  const hex = match[1];
  return `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${Math.max(0, Math.min(1, opacity * (match[2] ? parseInt(match[2], 16) / 255 : 1)))})`;
}
export function paintCss(
  paint: Paint,
  width = 100,
  height = 100,
  material?: string,
): string {
  const opacity = Math.max(0, Math.min(1, paint.opacity ?? 1));
  if (material) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="${xml(material)}" width="100%" height="100%" preserveAspectRatio="none" opacity="${opacity}"/></svg>`;
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }
  if (paint.type === "solid") {
    const color = rgba(paint.color ?? "#ffffff", opacity);
    return `linear-gradient(${color},${color})`;
  }
  if (paint.type !== "linear" && paint.type !== "radial")
    return "linear-gradient(transparent,transparent)";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${svgGradient(paint, "g", width, height)}</defs><rect width="100%" height="100%" fill="url(#g)" opacity="${opacity}"/></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}
const IMPORT_STYLES = new Set([
  "background",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "border",
  "border-radius",
  "box-shadow",
  "opacity",
  "overflow",
  "padding",
  "gap",
  "filter",
  "mix-blend-mode",
  "stroke",
  "stroke-width",
  "fill",
]);
export function designCss(
  object: CanvasObject,
): Record<string, string | number> {
  const design = designOf(object);
  const css: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(
    (object.kind.startsWith("plugin:")
      ? {}
      : (object.data.importStyle ?? {})) as Record<string, unknown>,
  ))
    if (
      IMPORT_STYLES.has(name) &&
      typeof value === "string" &&
      !/[<>]|url\s*\(\s*["']?\s*(javascript|data:text\/html):/i.test(value)
    )
      css[name.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())] =
        value;
  const paints = ordered(design.fills).reverse();
  if (paints.length) {
    css.backgroundImage = paints
      .map((paint) =>
        paintCss(
          paint,
          object.width,
          object.height,
          (
            object.data.__materializedPaints as
              Record<string, string> | undefined
          )?.[paint.id],
        ),
      )
      .join(",");
    css.backgroundSize = "100% 100%";
    css.backgroundBlendMode = paints
      .map((paint) => paint.blend ?? "normal")
      .join(",");
    css.backgroundColor = "transparent";
  } else if (css.background === undefined && css.backgroundColor === undefined)
    css.backgroundColor = object.color;
  if (design.opacity !== undefined) css.opacity = design.opacity;
  if (design.blend) css.mixBlendMode = design.blend;
  if (design.radius !== undefined) css.borderRadius = `${design.radius}px`;
  const shadow = ordered(design.shadows).map(
    (item) =>
      `${item.inset ? "inset " : ""}${item.x}px ${item.y}px ${item.blur}px ${item.spread}px ${item.color}`,
  );
  if (design.stroke && design.stroke.width > 0) {
    const stroke = design.stroke;
    if (stroke.align === "inside")
      shadow.unshift(`inset 0 0 0 ${stroke.width}px ${stroke.color}`);
    else {
      css.outline = `${stroke.width}px solid ${stroke.color}`;
      css.outlineOffset =
        stroke.align === "center" ? `${-stroke.width / 2}px` : "0px";
    }
  }
  if (shadow.length) css.boxShadow = shadow.join(",");
  if (design.blur) css.filter = `blur(${design.blur}px)`;
  if (design.layout?.clip) css.overflow = "hidden";
  const type = design.typography;
  if (type) {
    if (type.family) {
      // FontFace accepts a family name; CSS requires quoting names such as
      // the library namespace "team/Inter". Let the browser parse lists first.
      const valid =
        typeof CSS !== "undefined"
          ? CSS.supports("font-family", type.family)
          : !type.family.includes("/");
      css.fontFamily = valid ? type.family : JSON.stringify(type.family);
    }
    if (type.size) css.fontSize = `${type.size}px`;
    if (type.weight) css.fontWeight = type.weight;
    if (type.lineHeight) css.lineHeight = type.lineHeight;
    if (type.align) css.textAlign = type.align;
  }
  if (design.foreground) css.color = String(design.foreground);
  return css;
}
export function pathSvg(object: CanvasObject): string {
  const path = designOf(object).path;
  if (path?.pathD) return path.pathD;
  const points = ordered(path?.points);
  if (!points.length) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  const segment = (from: PathPoint, to: PathPoint) =>
    from.outX || from.outY || to.inX || to.inY
      ? ` C ${from.x + (from.outX ?? 0)} ${from.y + (from.outY ?? 0)} ${to.x + (to.inX ?? 0)} ${to.y + (to.inY ?? 0)} ${to.x} ${to.y}`
      : ` L ${to.x} ${to.y}`;
  for (let i = 1; i < points.length; i++)
    d += segment(points[i - 1], points[i]);
  if (path?.closed) {
    d += segment(points.at(-1)!, points[0]);
    d += " Z";
  }
  return d;
}

const xml = (value: unknown) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function pathSvgMarkup(
  object: CanvasObject,
  prefix = `path-${object.id}`,
  inner = false,
): string {
  const design = designOf(object),
    path = pathSvg(object),
    id = prefix.replace(/[^a-z0-9_-]/gi, "-"),
    paints = ordered(design.fills),
    shadows = ordered(design.shadows),
    blendValues = new Set([
      "normal",
      "multiply",
      "screen",
      "overlay",
      "darken",
      "lighten",
      "difference",
    ]);
  let defs = "";
  for (const paint of paints) {
    const pid = `${id}-${paint.id}`,
      image = (
        object.data.__materializedPaints as Record<string, string> | undefined
      )?.[paint.id];
    if (paint.type === "linear" || paint.type === "radial")
      defs += svgGradient(paint, pid, object.width, object.height);
    else if (paint.type !== "solid" && image)
      defs += `<pattern id="${xml(pid)}" patternUnits="userSpaceOnUse" width="${object.width}" height="${object.height}"><image href="${xml(image)}" width="${object.width}" height="${object.height}" preserveAspectRatio="none"/></pattern>`;
  }
  defs += `<clipPath id="${id}-clip"><path d="${xml(path)}"/></clipPath><mask id="${id}-outside"><rect width="100%" height="100%" fill="white"/><path d="${xml(path)}" fill="black"/></mask>`;
  if (shadows.length || design.blur) {
    let primitives = "",
      outer = "",
      inside = "";
    shadows.forEach((shadow, index) => {
      const sid = `s${index}`,
        spread = finite(shadow.spread),
        blur = Math.max(0, Math.min(200, finite(shadow.blur)));
      primitives += `<feMorphology in="SourceAlpha" operator="${spread < 0 ? "erode" : "dilate"}" radius="${Math.abs(spread)}" result="${sid}-spread"/><feGaussianBlur in="${sid}-spread" stdDeviation="${blur / 2}" result="${sid}-blur"/><feOffset in="${sid}-blur" dx="${finite(shadow.x)}" dy="${finite(shadow.y)}" result="${sid}-offset"/>`;
      if (shadow.inset)
        primitives += `<feComposite in="SourceAlpha" in2="${sid}-offset" operator="out" result="${sid}-shape"/>`;
      primitives += `<feFlood flood-color="${xml(shadow.color)}" result="${sid}-color"/><feComposite in="${sid}-color" in2="${sid}-${shadow.inset ? "shape" : "offset"}" operator="in" result="${sid}"/>`;
      if (shadow.inset) inside += `<feMergeNode in="${sid}"/>`;
      else outer += `<feMergeNode in="${sid}"/>`;
    });
    primitives += `<feMerge result="shadowed">${outer}<feMergeNode in="SourceGraphic"/>${inside}</feMerge>`;
    if (design.blur)
      primitives += `<feGaussianBlur in="shadowed" stdDeviation="${Math.max(0, Math.min(100, finite(design.blur)))}"/>`;
    defs += `<filter id="${id}-effects" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${primitives}</filter>`;
  }
  let shapes = paints.length
    ? paints
        .map(
          (paint) =>
            `<path d="${xml(path)}" fill="${paint.type === "solid" ? xml(paint.color ?? object.color) : `url(#${id}-${xml(paint.id)})`}" opacity="${Math.max(0, Math.min(1, finite(paint.opacity, 1)))}" style="mix-blend-mode:${blendValues.has(paint.blend ?? "normal") ? (paint.blend ?? "normal") : "normal"}"/>`,
        )
        .join("")
    : `<path d="${xml(path)}" fill="${design.path?.closed ? xml(object.color) : "none"}"/>`;
  const stroke = design.stroke,
    lineStyle =
      (object.data.freehand as { namespace?: string } | undefined)
        ?.namespace === "workanything.freehand.v1"
        ? ' stroke-linecap="round" stroke-linejoin="round"'
        : "";
  if (stroke && stroke.width > 0)
    shapes += `<path d="${xml(path)}" fill="none" stroke="${xml(stroke.color)}" stroke-width="${stroke.width * (stroke.align === "center" ? 1 : 2)}"${lineStyle}${stroke.align === "inside" ? ` clip-path="url(#${id}-clip)"` : stroke.align === "outside" ? ` mask="url(#${id}-outside)"` : ""}/>`;
  else if (!design.path?.closed)
    shapes += `<path d="${xml(path)}" fill="none" stroke="${xml(object.color === "#ffffff" ? "#2559d6" : object.color)}" stroke-width="2"${lineStyle}/>`;
  const markup = `<defs>${defs}</defs><g${shadows.length || design.blur ? ` filter="url(#${id}-effects)"` : ""}>${shapes}</g>`;
  return inner
    ? markup
    : `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ${object.width} ${object.height}" preserveAspectRatio="none">${markup}</svg>`;
}

function shared(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const map = new Y.Map<unknown>();
    for (const [key, child] of Object.entries(value))
      if (child !== undefined) map.set(key, shared(child));
    return map;
  }
  return clone(value);
}
export function setSharedPath(
  object: Y.Map<unknown>,
  path: string,
  value: unknown,
) {
  const keys = path.split(".");
  if (
    keys.some((key) => ["__proto__", "prototype", "constructor"].includes(key))
  )
    throw new Error("허용하지 않는 속성 경로입니다");
  let current = object;
  for (const key of keys.slice(0, -1)) {
    let child = current.get(key);
    if (!(child instanceof Y.Map)) {
      child = shared(
        child && typeof child === "object" && !Array.isArray(child)
          ? child
          : {},
      );
      current.set(key, child);
    }
    current = child as Y.Map<unknown>;
  }
  const key = keys.at(-1)!;
  if (value === undefined) current.delete(key);
  else current.set(key, shared(value));
}
export function patchDesign(
  session: DocumentSession,
  id: string,
  patch: Record<string, unknown>,
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    const object = session.objects.get(id);
    if (!object) return;
    for (const [path, value] of Object.entries(patch))
      setSharedPath(object, `data.design.${path}`, value);
  });
  session.undoManager.stopCapturing();
}
export function setInstanceOverride(
  session: DocumentSession,
  id: string,
  path: string,
  field: string,
  value: unknown,
) {
  const key = `${encodeURIComponent(path).replaceAll(".", "%2E")}|${encodeURIComponent(field).replaceAll(".", "%2E")}`;
  session.undoManager.stopCapturing();
  session.transact(() => {
    const object = session.objects.get(id);
    if (!object) return;
    setSharedPath(object, `data.instance.overrideFields.${key}`, value);
  });
  session.undoManager.stopCapturing();
}
export function decodeOverridePaths(instance: Instance): Instance {
  if (inspectInstance(instance).length)
    return {
      sourceId: typeof instance?.sourceId === "string" ? instance.sourceId : "",
      overrides: {},
    };
  const overrides = Object.assign(
    Object.create(null) as Record<string, Record<string, unknown>>,
    Object.fromEntries(
      Object.entries(instance.overrides ?? {}).map(([path, fields]) => [
        path.replaceAll("%2E", "."),
        Object.fromEntries(
          Object.entries(fields).map(([field, value]) => [
            field.replaceAll("%2E", "."),
            value,
          ]),
        ),
      ]),
    ),
  );
  for (const [key, value] of Object.entries(instance.overrideFields ?? {})) {
    const [path, field] = key.split("|").map(decodeURIComponent);
    if (path && field) {
      if (!Object.hasOwn(overrides, path))
        overrides[path] = Object.create(null) as Record<string, unknown>;
      overrides[path][field] = value;
    }
  }
  return { ...instance, overrides };
}
export function createDesignObject(
  kind: string,
  x: number,
  y: number,
  z: number,
  title = kind,
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind,
    title,
    x,
    y,
    width: kind === "icon" ? 64 : 320,
    height: kind === "icon" ? 64 : 200,
    z,
    color: "#ffffff",
    text: "",
    data: { design: {} },
    contentVersion: 1,
  };
}
export function addDesignObject(
  session: DocumentSession,
  object: CanvasObject,
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    insertObject(session.doc, object);
  });
  session.undoManager.stopCapturing();
}
export function makeComponent(
  session: DocumentSession,
  ids: string[],
): string | undefined {
  const objects = session
    .snapshot()
    .objects.filter(
      (item) => ids.includes(item.id) && !METADATA_KINDS.has(item.kind),
    );
  if (!objects.length) return;
  const left = Math.min(...objects.map((item) => item.x)) - 16,
    top = Math.min(...objects.map((item) => item.y)) - 16;
  const component = {
    ...createDesignObject(
      "component",
      left,
      top,
      Math.min(...objects.map((item) => item.z)) - 1,
      "새 컴포넌트",
    ),
    width: Math.max(...objects.map((item) => item.x + item.width)) - left + 16,
    height: Math.max(...objects.map((item) => item.y + item.height)) - top + 16,
    data: {
      component: { reusable: true },
      design: { layout: { direction: "none", clip: false } },
    },
  };
  session.undoManager.stopCapturing();
  session.transact(() => {
    insertObject(session.doc, component);
    for (const object of objects)
      session.objects.get(object.id)?.set("parentId", component.id);
  });
  session.undoManager.stopCapturing();
  return component.id;
}
export function createInstance(
  session: DocumentSession,
  sourceId: string,
  x?: number,
  y?: number,
): string {
  const source = session
    .snapshot()
    .objects.find((item) => item.id === sourceId);
  if (!source || source.kind !== "component")
    throw new Error("컴포넌트 원본을 선택하세요");
  const object = {
    ...createDesignObject(
      "instance",
      x ?? source.x + source.width + 48,
      y ?? source.y,
      source.z + 1,
      `${source.title} 인스턴스`,
    ),
    width: source.width,
    height: source.height,
    data: { instance: { sourceId, overrides: {}, overrideFields: {} } },
  };
  addDesignObject(session, object);
  return object.id;
}
export function detachInstance(session: DocumentSession, id: string) {
  const root = resolveDesignTree(session.snapshot().objects, id);
  const list: ResolvedDesignNode[] = [];
  const visit = (node: ResolvedDesignNode) => {
    list.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  const ids = new Map(
    list.map((node) => [node.id, node === root ? id : crypto.randomUUID()]),
  );
  session.undoManager.stopCapturing();
  session.transact(() => {
    const oldOwned = new Set([id]);
    let added = true;
    while (added) {
      added = false;
      for (const object of session.snapshot().objects)
        if (
          object.parentId &&
          oldOwned.has(object.parentId) &&
          !oldOwned.has(object.id)
        ) {
          oldOwned.add(object.id);
          added = true;
        }
    }
    for (const owned of oldOwned)
      if (owned !== id) session.objects.delete(owned);
    const write = (node: ResolvedDesignNode, parentId?: string) => {
      const next: CanvasObject = {
        id: ids.get(node.id)!,
        kind:
          node === root
            ? "frame"
            : node.kind === "instance"
              ? "frame"
              : node.kind,
        title: node.title,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        z: node.z,
        color: node.color,
        text: node.text,
        data: { ...node.data },
        contentVersion: node.contentVersion,
        ...(parentId ? { parentId } : {}),
      };
      delete next.data.instance;
      delete next.data.component;
      delete next.data.__resolvedKind;
      delete next.data.slotPath;
      const existing = session.objects.get(next.id);
      if (existing) {
        existing.set("kind", next.kind);
        const data = existing.get("data"),
          changes = { ...next.data };
        delete changes.review;
        if (data instanceof Y.Map) {
          reconcileShared(data, changes);
          for (const key of [
            "instance",
            "component",
            "__resolvedKind",
            "slotPath",
          ])
            data.delete(key);
        } else
          existing.set(
            "data",
            shared(
              sharedData({
                ...next.data,
                review: (data as Record<string, unknown> | undefined)?.review,
              }),
            ),
          );
        existing.set("width", next.width);
        existing.set("height", next.height);
        existing.set("color", next.color);
        existing.set("x", next.x);
        existing.set("y", next.y);
        existing.set("title", next.title);
      } else {
        insertObject(session.doc, { ...next, data: copiedData(next.data) });
      }
      node.children.forEach((child) => write(child, next.id));
    };
    write(root);
  });
  session.undoManager.stopCapturing();
}
export function flattenDesignTree(
  root: ResolvedDesignNode,
): ResolvedDesignNode[] {
  return [root, ...root.children.flatMap(flattenDesignTree)];
}
