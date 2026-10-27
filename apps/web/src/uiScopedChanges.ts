import rules from "../../../crates/wa-core/src/ui-presentation-rules.json" with { type: "json" };
import scopeRules from "../../../crates/wa-core/src/ui-scoped-rules.json" with { type: "json" };
import { validateScreen, type UiScreen } from "./progressiveUi";
import type { UiDesignContextV1 } from "./uiDesignContext";
import type { DesignFoundationV1 } from "./designFoundationMetadata";

export type UiChangeScope =
  "screen" | "text" | "layout" | "style" | "elements" | "accumulated";
export type UiScopedValue = { beforePresent: boolean; before?: unknown };
export type UiScopedChangeEntry = UiScopedValue & {
  path: string;
  afterPresent: boolean;
  after?: unknown;
};
export type UiScopedGuard = UiScopedValue & { path: string };
export type UiScopedChangeV1 = {
  format: "workanything.ui-scoped-change.v1";
  requestId: string;
  targetObjectId: string;
  targetScreenId: string;
  scope: UiChangeScope;
  elementIds: string[];
  guards: UiScopedGuard[];
  changes: UiScopedChangeEntry[];
};
export type UiScopedConflict = {
  path: string;
  reason: string;
  beforePresent: boolean;
  before?: unknown;
  currentPresent: boolean;
  current?: unknown;
  proposedPresent: boolean;
  proposed?: unknown;
};
export type UiScopedOptions = {
  requestId: string;
  objectId: string;
  scope: UiChangeScope;
  elementIds: readonly string[];
};
export type UiApplyOperation = {
  type: "uiApply";
  id: string;
  change: UiScopedChangeV1;
  designContext?: {
    before: UiDesignContextV1 | null;
    after: UiDesignContextV1 | null;
  };
  foundation?: {
    before: DesignFoundationV1 | null;
    after: DesignFoundationV1 | null;
  };
  sourceGuard?: { id: string; sha256: string };
};
const scopes: UiChangeScope[] = [
  "screen",
  "text",
  "layout",
  "style",
  "elements",
  "accumulated",
];
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const stable = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(stable)
    : record(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, stable(value[key])]),
        )
      : value;
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const id = (value: unknown) =>
  typeof value === "string" &&
  !!value &&
  new TextEncoder().encode(value).length <= 128 &&
  !forbidden.has(value) &&
  !/[\u0000-\u001f\u007f]/.test(value);
const encode = (value: string) =>
  value.replaceAll("~", "~0").replaceAll("/", "~1");
function parts(path: string): string[] | undefined {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.length > 2048 ||
    /~(?![01])/.test(path)
  )
    return;
  const values = path
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
  if (values.some((value) => !value || forbidden.has(value))) return;
  return values;
}
function read(
  value: unknown,
  path: string,
): { present: boolean; value?: unknown } {
  const keys = parts(path);
  if (!keys) return { present: false };
  let current = value;
  for (const key of keys) {
    if (!record(current) || !Object.hasOwn(current, key))
      return { present: false };
    current = current[key];
  }
  return { present: true, value: structuredClone(current) };
}
function write(
  screen: UiScreen,
  path: string,
  present: boolean,
  value?: unknown,
) {
  const keys = parts(path)!;
  let current = screen as unknown as Record<string, unknown>;
  const parents: [Record<string, unknown>, string][] = [];
  for (const key of keys.slice(0, -1)) {
    parents.push([current, key]);
    if (!record(current[key])) current[key] = {};
    current = current[key] as Record<string, unknown>;
  }
  if (present) current[keys.at(-1)!] = structuredClone(value);
  else delete current[keys.at(-1)!];
  for (const [parent, key] of parents.reverse())
    if (
      record(parent[key]) &&
      !Object.keys(parent[key]).length &&
      [
        "design",
        "colors",
        "style",
        "responsive",
        "xs",
        "sm",
        "md",
        "lg",
        "images",
      ].includes(key)
    )
      delete parent[key];
}
const textFields = scopeRules.text as Record<string, readonly string[]>;
const nativeLayout = scopeRules.nativeLayout as Record<
  string,
  readonly string[]
>;
const layout = new Set<string>(scopeRules.layout);
function subtree(screen: UiScreen, roots: readonly string[]): Set<string> {
  const found = new Set<string>(),
    queue = [...roots];
  while (queue.length) {
    const id = queue.shift()!;
    if (found.has(id)) continue;
    found.add(id);
    queue.push(...(screen.ui.elements[id]?.children ?? []));
  }
  return found;
}
export function uiScopedSchemaPaths(
  screen: UiScreen,
  options: {
    scope: Exclude<UiChangeScope, "accumulated">;
    elementIds: readonly string[];
  },
) {
  const { scope, elementIds } = options;
  if ((scope as UiChangeScope) === "accumulated")
    throw Error("누적 적용 범위는 생성 요청에 사용할 수 없습니다.");
  const editableElementIds =
    scope === "screen" || !elementIds.length
      ? Object.keys(screen.ui.elements)
      : scope === "elements"
        ? [...subtree(screen, elementIds)]
        : [...elementIds];
  const fields = new Set<string>();
  for (const elementId of editableElementIds) {
    const node = screen.ui.elements[elementId];
    if (!node) continue;
    if (scope === "screen" || scope === "elements") {
      for (const key of ["type", "props", "children"]) fields.add(key);
      continue;
    }
    if (scope === "text") {
      for (const key of textFields[node.type] ?? []) fields.add(`props/${key}`);
      continue;
    }
    if (screen.catalog.version === "1.1.0")
      for (const key of Object.keys(rules))
        if (layout.has(key) === (scope === "layout")) {
          fields.add(`props/style/${key}`);
          for (const bp of ["xs", "sm", "md", "lg"])
            fields.add(`props/responsive/${bp}/${key}`);
        }
    if (scope === "layout") {
      for (const key of nativeLayout[node.type] ?? [])
        fields.add(`props/${key}`);
    }
  }
  return {
    editableElementIds,
    preservedElementIds: Object.keys(screen.ui.elements).filter(
      (id) => !editableElementIds.includes(id),
    ),
    allowNewElementIds: scope === "screen" || scope === "elements",
    allowedElementFields: [...fields],
    allowedScreenFields:
      scope === "screen"
        ? [...scopeRules.screen]
        : scope === "style" && !elementIds.length
          ? ["design"]
          : [],
  };
}
function allowed(
  base: UiScreen,
  candidate: UiScreen,
  change: UiScopedChangeV1,
  path: string,
): boolean {
  const p = parts(path);
  if (!p) return false;
  if (change.scope === "screen" || change.scope === "accumulated")
    return (
      scopeRules[change.scope].includes(p[0]) &&
      (p[0] !== "ui" || ["root", "elements"].includes(p[1]))
    );
  if (
    change.scope === "style" &&
    !change.elementIds.length &&
    p[0] === "design"
  )
    return true;
  if (p[0] !== "ui" || p[1] !== "elements" || !p[2]) return false;
  const oldIds =
    change.scope === "elements"
      ? subtree(base, change.elementIds)
      : new Set(
          change.elementIds.length
            ? change.elementIds
            : Object.keys(base.ui.elements),
        );
  const newIds =
    change.scope === "elements"
      ? subtree(candidate, change.elementIds)
      : oldIds;
  if (
    !oldIds.has(p[2]) &&
    !(
      change.scope === "elements" &&
      !base.ui.elements[p[2]] &&
      newIds.has(p[2])
    )
  )
    return false;
  if (change.scope === "elements")
    return p.length === 3 || ["type", "props", "children"].includes(p[3]);
  if (p[3] !== "props") return false;
  const node = base.ui.elements[p[2]];
  if (!node) return false;
  if (change.scope === "text")
    return p.length === 5 && (textFields[node.type] ?? []).includes(p[4]);
  if (p.length === 5 && change.scope === "layout")
    return (nativeLayout[node.type] ?? []).includes(p[4]);
  if (screenStyleField(p) && base.catalog.version === "1.1.0") {
    const key = p.at(-1)!;
    return (
      Object.hasOwn(rules, key) &&
      layout.has(key) === (change.scope === "layout")
    );
  }
  return false;
}
function screenStyleField(p: string[]) {
  return (
    (p.length === 6 && p[4] === "style") ||
    (p.length === 7 &&
      p[4] === "responsive" &&
      ["xs", "sm", "md", "lg"].includes(p[5]))
  );
}
function diff(
  before: unknown,
  after: unknown,
  path: string,
  oldPresent: boolean,
  newPresent: boolean,
  out: UiScopedChangeEntry[],
) {
  if (oldPresent === newPresent && equal(before, after)) return;
  const p = parts(path);
  const atomicNode =
    (!oldPresent || !newPresent) &&
    ((p?.length === 3 && p[0] === "ui" && p[1] === "elements") ||
      (p?.length === 2 && ["images", "interactions"].includes(p[0])));
  if (
    !atomicNode &&
    (record(before) || !oldPresent) &&
    (record(after) || !newPresent) &&
    (record(before) || record(after))
  ) {
    const a = record(before) ? before : {},
      b = record(after) ? after : {};
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    if (!keys.length) return; // Empty optional style/token containers inherit the same defaults as absence.
    for (const key of keys)
      diff(
        a[key],
        b[key],
        `${path}/${encode(key)}`,
        Object.hasOwn(a, key),
        Object.hasOwn(b, key),
        out,
      );
    return;
  }
  out.push({
    path,
    beforePresent: oldPresent,
    ...(oldPresent ? { before: structuredClone(before) } : {}),
    afterPresent: newPresent,
    ...(newPresent ? { after: structuredClone(after) } : {}),
  });
}
function guard(screen: UiScreen, path: string): UiScopedGuard {
  const value = read(screen, path);
  return {
    path,
    beforePresent: value.present,
    ...(value.present ? { before: value.value } : {}),
  };
}
function changedInteractionSources(
  before: UiScreen,
  after: UiScreen,
): [string, string][] {
  return Object.entries(after.interactions).flatMap(
    ([interactionId, interaction]) =>
      !equal(before.interactions[interactionId], interaction) &&
      typeof interaction.elementId === "string"
        ? [[interactionId, interaction.elementId] as [string, string]]
        : [],
  );
}
export function createUiScopedChange(
  base: UiScreen,
  candidate: UiScreen,
  options: UiScopedOptions,
): { change: UiScopedChangeV1; violations: string[] } {
  const change: UiScopedChangeV1 = {
    format: "workanything.ui-scoped-change.v1",
    requestId: options.requestId,
    targetObjectId: options.objectId,
    targetScreenId: base.screenId,
    scope: options.scope,
    elementIds: [...options.elementIds],
    guards: [],
    changes: [],
  };
  const violations = [
    ...validateScreen(base).map((error) => `기준: ${error}`),
    ...validateScreen(candidate).map((error) => `후보: ${error}`),
  ];
  if (violations.length) return { change, violations };
  diff(base, candidate, "", true, true, change.changes);
  const paths = new Set(["/catalog"]);
  if (change.scope === "screen")
    for (const field of scopeRules.screenGuards) paths.add(`/${field}`);
  for (const entry of change.changes) {
    const p = parts(entry.path);
    if (p?.[0] === "ui" && p[1] === "elements" && p[2])
      paths.add(`/ui/elements/${encode(p[2])}/type`);
  }
  if (change.scope === "accumulated")
    for (const [interactionId, sourceId] of changedInteractionSources(
      base,
      candidate,
    )) {
      paths.add(`/interactions/${encode(interactionId)}/elementId`);
      paths.add(`/ui/elements/${encode(sourceId)}/type`);
    }
  if (change.scope === "elements")
    for (const elementId of subtree(base, change.elementIds))
      paths.add(`/ui/elements/${encode(elementId)}/children`);
  change.guards = [...paths].map((path) => guard(base, path));
  for (const entry of change.changes)
    if (!allowed(base, candidate, change, entry.path))
      violations.push(`${entry.path}: 요청 범위 밖 변경입니다.`);
  if (
    change.scope === "elements" &&
    (!change.elementIds.length ||
      change.elementIds.some((id) => !candidate.ui.elements[id]))
  )
    violations.push("선택한 subtree의 기준 요소 ID를 유지하세요.");
  const assessment = assessUiScopedChange(base, change);
  violations.push(
    ...assessment.conflicts.map((item) => `${item.path}: ${item.reason}`),
  );
  return { change, violations: [...new Set(violations)] };
}
function conflict(
  path: string,
  reason: string,
  entry?: UiScopedChangeEntry | UiScopedGuard,
  current?: { present: boolean; value?: unknown },
): UiScopedConflict {
  return {
    path,
    reason,
    beforePresent: entry?.beforePresent ?? false,
    ...(entry?.beforePresent ? { before: entry.before } : {}),
    currentPresent: current?.present ?? false,
    ...(current?.present ? { current: current.value } : {}),
    proposedPresent: !!entry && "afterPresent" in entry && entry.afterPresent,
    ...(entry && "afterPresent" in entry && entry.afterPresent
      ? { proposed: entry.after }
      : {}),
  };
}
export function assessUiScopedChange(
  current: UiScreen,
  change: UiScopedChangeV1,
): { screen?: UiScreen; conflicts: UiScopedConflict[] } {
  const conflicts: UiScopedConflict[] = [];
  if (
    !change ||
    change.format !== "workanything.ui-scoped-change.v1" ||
    !scopes.includes(change.scope) ||
    !id(change.requestId) ||
    !id(change.targetObjectId) ||
    change.targetScreenId !== current.screenId ||
    !Array.isArray(change.elementIds) ||
    change.elementIds.some((value) => !id(value)) ||
    new Set(change.elementIds).size !== change.elementIds.length ||
    !Array.isArray(change.guards) ||
    !Array.isArray(change.changes) ||
    change.changes.length > 5000 ||
    change.guards.length > 2001
  )
    return {
      conflicts: [conflict("/", "변경 형식·대상·범위·한도를 확인하세요.")],
    };
  if (change.scope === "elements" && !change.elementIds.length)
    return {
      conflicts: [conflict("/elementIds", "재생성할 기준 요소를 선택하세요.")],
    };
  if (change.scope === "accumulated" && change.elementIds.length)
    return {
      conflicts: [
        conflict(
          "/elementIds",
          "누적 적용은 화면 전체의 변경 경로를 검토합니다. 요소 선택 범위를 비우세요.",
        ),
      ],
    };
  const sourceErrors = validateScreen(current);
  if (sourceErrors.length)
    return { conflicts: [conflict("/", sourceErrors.join("\n"))] };
  if (
    change.scope !== "screen" &&
    change.elementIds.some((elementId) => !current.ui.elements[elementId])
  )
    return {
      conflicts: [conflict("/elementIds", "선택한 요소가 삭제되었습니다.")],
    };
  if (
    Object.keys(change).some(
      (key) =>
        ![
          "format",
          "requestId",
          "targetObjectId",
          "targetScreenId",
          "scope",
          "elementIds",
          "guards",
          "changes",
        ].includes(key),
    )
  )
    return { conflicts: [conflict("/", "알 수 없는 변경 필드입니다.")] };
  const seen = new Set<string>();
  for (const entry of change.changes) {
    if (
      !parts(entry.path) ||
      typeof entry.beforePresent !== "boolean" ||
      typeof entry.afterPresent !== "boolean" ||
      (entry.beforePresent && entry.before === undefined) ||
      (entry.afterPresent && entry.after === undefined) ||
      (!entry.beforePresent && Object.hasOwn(entry, "before")) ||
      (!entry.afterPresent && Object.hasOwn(entry, "after")) ||
      Object.keys(entry).some(
        (key) =>
          ![
            "path",
            "beforePresent",
            "before",
            "afterPresent",
            "after",
          ].includes(key),
      )
    ) {
      conflicts.push(
        conflict(entry.path, "변경 path·존재 여부·필드가 유효하지 않습니다."),
      );
      continue;
    }
    if (
      [...seen].some(
        (path) =>
          path === entry.path ||
          path.startsWith(entry.path + "/") ||
          entry.path.startsWith(path + "/"),
      )
    )
      conflicts.push(
        conflict(entry.path, "중복·상하위 중첩 변경은 허용하지 않습니다."),
      );
    seen.add(entry.path);
    const value = read(current, entry.path);
    if (
      value.present !== entry.beforePresent ||
      (value.present && !equal(value.value, entry.before))
    )
      conflicts.push(
        conflict(
          entry.path,
          "현재 값이 기준과 다릅니다. 후속 변경을 보존했습니다.",
          entry,
          value,
        ),
      );
    if (
      parts(entry.path)?.some((_, index, p) =>
        Array.isArray(
          read(current, "/" + p.slice(0, index).map(encode).join("/")).value,
        ),
      )
    )
      conflicts.push(conflict(entry.path, "배열은 전체 값으로만 변경하세요."));
  }
  const guardPaths = new Set<string>();
  for (const entry of change.guards) {
    const p = parts(entry.path),
      validPath =
        entry.path === "/catalog" ||
        (change.scope === "screen" &&
          p?.length === 1 &&
          scopeRules.screenGuards.includes(p[0])) ||
        (change.scope === "accumulated" &&
          p?.length === 3 &&
          p[0] === "interactions" &&
          p[2] === "elementId") ||
        (p?.length === 4 &&
          p[0] === "ui" &&
          p[1] === "elements" &&
          (p[3] === "type" ||
            (change.scope === "elements" && p[3] === "children")));
    if (
      !validPath ||
      guardPaths.has(entry.path) ||
      typeof entry.beforePresent !== "boolean" ||
      (entry.beforePresent && entry.before === undefined) ||
      (!entry.beforePresent && Object.hasOwn(entry, "before")) ||
      Object.keys(entry).some(
        (key) => !["path", "beforePresent", "before"].includes(key),
      )
    ) {
      conflicts.push(conflict(entry.path, "기준 guard 형식을 확인하세요."));
      continue;
    }
    guardPaths.add(entry.path);
    const value = read(current, entry.path);
    if (
      value.present !== entry.beforePresent ||
      (value.present && !equal(value.value, entry.before))
    )
      conflicts.push(
        conflict(
          entry.path,
          "요소 종류·구조 또는 카탈로그가 변경되었습니다.",
          entry,
          value,
        ),
      );
  }
  if (!guardPaths.has("/catalog"))
    conflicts.push(conflict("/catalog", "카탈로그 기준 guard가 필요합니다."));
  if (change.scope === "screen")
    for (const field of scopeRules.screenGuards)
      if (!guardPaths.has(`/${field}`))
        conflicts.push(
          conflict(`/${field}`, "화면 전체 기준 guard가 필요합니다."),
        );
  if (conflicts.length) return { conflicts };
  const candidate = structuredClone(current);
  try {
    for (const entry of change.changes)
      write(candidate, entry.path, entry.afterPresent, entry.after);
  } catch {
    return {
      conflicts: [conflict("/", "변경 값은 JSON으로 보존할 수 있어야 합니다.")],
    };
  }
  for (const entry of change.changes) {
    const p = parts(entry.path)!;
    if (!allowed(current, candidate, change, entry.path))
      conflicts.push(
        conflict(
          entry.path,
          "요청 범위 밖 변경입니다.",
          entry,
          read(current, entry.path),
        ),
      );
    if (
      p[0] === "ui" &&
      p[1] === "elements" &&
      p[2] &&
      !guardPaths.has(`/ui/elements/${encode(p[2])}/type`)
    )
      conflicts.push(
        conflict(entry.path, "변경 요소의 type guard가 필요합니다."),
      );
  }
  if (change.scope === "accumulated")
    for (const [interactionId, sourceId] of changedInteractionSources(
      current,
      candidate,
    ))
      for (const path of [
        `/interactions/${encode(interactionId)}/elementId`,
        `/ui/elements/${encode(sourceId)}/type`,
      ])
        if (!guardPaths.has(path))
          conflicts.push(
            conflict(path, "변경 연결의 출처·요소 종류 guard가 필요합니다."),
          );
  if (change.scope === "elements") {
    for (const elementId of change.elementIds)
      if (!current.ui.elements[elementId] || !candidate.ui.elements[elementId])
        conflicts.push(
          conflict(
            `/ui/elements/${encode(elementId)}`,
            "선택한 기준 요소 ID를 유지하세요.",
          ),
        );
    for (const elementId of subtree(current, change.elementIds))
      if (!guardPaths.has(`/ui/elements/${encode(elementId)}/children`))
        conflicts.push(
          conflict(
            `/ui/elements/${encode(elementId)}/children`,
            "subtree 구조 guard가 필요합니다.",
          ),
        );
  }
  const errors = validateScreen(candidate);
  if (errors.length)
    conflicts.push(
      conflict("/", `병합 결과를 적용할 수 없습니다: ${errors.join("\n")}`),
    );
  return conflicts.length
    ? { conflicts }
    : { screen: candidate, conflicts: [] };
}
export const applyUiScopedChange = assessUiScopedChange;
