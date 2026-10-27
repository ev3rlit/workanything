import { isAlias, isScalar, parseDocument, stringify, visit } from "yaml";
import { digest } from "lib0/hash/sha256";
import {
  UI_CATALOG,
  UI_COMPONENTS,
  UI_FORMAT,
  validateScreen,
  type UiScreen,
} from "./progressiveUi";
import {
  validDesign,
  validStyle,
  type UiDesign,
} from "./progressivePresentation";
import {
  requireSupportedDesignFoundation,
  type DesignFoundationV1,
} from "./designFoundationMetadata";

export const DESIGN_TOKEN_GROUPS = [
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "space",
  "radius",
  "borderWidth",
  "shadow",
  "number",
] as const;
export type DesignTokenType = (typeof DESIGN_TOKEN_GROUPS)[number];
export type DesignTokenRef = `${DesignTokenType}.${string}`;
export type DesignTokenValue = string | number;
export type DesignFoundationMetadata = DesignFoundationV1;
export interface DesignFoundationDefinition {
  format: "workanything.design-tokens.v1";
  name: string;
  mode?: "light" | "dark";
  icons?: string[];
  tokens: {
    color: Record<string, string>;
    fontFamily: Record<string, "sans" | "serif" | "mono">;
    fontSize: Record<string, number>;
    fontWeight: Record<string, number>;
    lineHeight: Record<string, number>;
    space: Record<string, number>;
    radius: Record<string, number>;
    borderWidth: Record<string, number>;
    shadow: Record<string, "none" | "sm" | "md">;
    number?: Record<string, number>;
  };
  screen: {
    colors?: Partial<
      Record<keyof NonNullable<UiDesign["colors"]>, DesignTokenRef>
    >;
    fontFamily?: DesignTokenRef;
    fontSize?: DesignTokenRef;
    lineHeight?: DesignTokenRef;
    radius?: DesignTokenRef;
    padding?: DesignTokenRef;
  };
  components: Partial<
    Record<
      (typeof UI_COMPONENTS)[number],
      {
        style: Record<string, DesignTokenRef>;
        props?: {
          gap?: DesignTokenRef;
          padding?: DesignTokenRef;
          columns?: DesignTokenRef;
        };
      }
    >
  >;
}
export type ParsedDesignFoundation = {
  definition: DesignFoundationDefinition;
  /** SHA-256 of the exact UTF-8 Markdown, including prose, BOM and line endings. */
  hash: string;
  range: { from: number; to: number; contentFrom: number; contentTo: number };
};
export const DESIGN_SYSTEM_ICONS = [
  "home",
  "search",
  "user",
  "pencil",
  "tag",
  "check",
  "arrow-right",
  "heart",
  "menu",
  "trash",
] as const;
export type DesignFoundationBinding = {
  token: DesignTokenRef;
  value: DesignTokenValue;
};
export type DesignFoundationChange = {
  path: string;
  token: DesignTokenRef;
  beforePresent: boolean;
  before?: DesignTokenValue;
  after: DesignTokenValue;
};
export type DesignFoundationSkipped = {
  path: string;
  token: string;
  currentPresent: boolean;
  current?: DesignTokenValue;
  desired?: DesignTokenValue;
  reason: "explicit-value" | "manual-override" | "binding-removed";
};
export type DesignFoundationPlan = {
  changes: DesignFoundationChange[];
  skipped: DesignFoundationSkipped[];
  screen: UiScreen;
  metadata: DesignFoundationMetadata;
};
export class DesignFoundationError extends Error {
  constructor(
    readonly code:
      | "missing-block"
      | "invalid-block"
      | "unsupported-format"
      | "invalid-definition"
      | "unsupported-catalog"
      | "invalid-metadata",
    message: string,
  ) {
    super(message);
    this.name = "DesignFoundationError";
  }
}
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function fail(message: string): never {
  throw new DesignFoundationError("invalid-definition", message);
}
const own = (value: object, key: string) => Object.hasOwn(value, key);
const keys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
) => {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      fail(`${path}/${key}: 지원하지 않는 필드입니다.`);
};
const colors = [
  "background",
  "foreground",
  "card",
  "primary",
  "primaryForeground",
  "secondary",
  "muted",
  "border",
];
const styleGroups: Record<string, DesignTokenType> = {
  color: "color",
  backgroundColor: "color",
  borderColor: "color",
  fontFamily: "fontFamily",
  fontSize: "fontSize",
  fontWeight: "fontWeight",
  lineHeight: "lineHeight",
  borderRadius: "radius",
  borderWidth: "borderWidth",
  shadow: "shadow",
  gap: "space",
  rowGap: "space",
  columnGap: "space",
  padding: "space",
  paddingTop: "space",
  paddingRight: "space",
  paddingBottom: "space",
  paddingLeft: "space",
  marginTop: "space",
  marginBottom: "space",
  top: "space",
  bottom: "space",
  width: "number",
  height: "number",
  minWidth: "number",
  maxWidth: "number",
  minHeight: "number",
  maxHeight: "number",
  flexBasis: "number",
  flexGrow: "number",
  flexShrink: "number",
  columns: "number",
  columnSpan: "number",
  letterSpacing: "number",
  aspectRatio: "number",
  zIndex: "number",
};
function tokenValid(group: DesignTokenType, value: unknown): boolean {
  if (group === "number")
    return typeof value === "number" && Number.isFinite(value);
  const field = (
    {
      color: "color",
      fontFamily: "fontFamily",
      fontSize: "fontSize",
      fontWeight: "fontWeight",
      lineHeight: "lineHeight",
      space: "gap",
      radius: "borderRadius",
      borderWidth: "borderWidth",
      shadow: "shadow",
    } as const
  )[group];
  return validStyle({ [field]: value });
}
function resolve(
  definition: DesignFoundationDefinition,
  value: unknown,
  expected: DesignTokenType,
  path: string,
): DesignFoundationBinding {
  if (typeof value !== "string")
    fail(`${path}: ${expected}.이름 형식의 토큰 참조가 필요합니다.`);
  const match = value.match(/^([A-Za-z]+)\.([a-z][a-z0-9-]{0,31})$/);
  if (!match || match[1] !== expected)
    fail(`${path}: ${expected}.이름 형식의 참조만 지원합니다.`);
  const group = definition.tokens[expected];
  if (!group || !own(group, match[2]))
    fail(`${path}: 토큰 ${value}가 없습니다. 선언하거나 참조를 제거하세요.`);
  return { token: value as DesignTokenRef, value: group[match[2]] };
}
function definitionBindings(definition: DesignFoundationDefinition) {
  const screen: Record<string, DesignFoundationBinding> = {},
    components: Record<string, Record<string, DesignFoundationBinding>> = {};
  for (const [role, ref] of Object.entries(definition.screen.colors ?? {})) {
    if (!colors.includes(role))
      fail(`screen/colors/${role}: 지원하지 않는 화면 색상 역할입니다.`);
    screen[`colors/${role}`] = resolve(
      definition,
      ref,
      "color",
      `screen/colors/${role}`,
    );
  }
  const screenTypes = {
    fontFamily: "fontFamily",
    fontSize: "fontSize",
    lineHeight: "lineHeight",
    radius: "radius",
    padding: "space",
  } as const;
  const design: Record<string, unknown> = {};
  for (const [path, binding] of Object.entries(screen)) {
    design.colors ??= {} as Record<string, unknown>;
    (design.colors as Record<string, unknown>)[path.slice(7)] = binding.value;
  }
  for (const [key, type] of Object.entries(screenTypes))
    if (own(definition.screen, key)) {
      const binding = resolve(
        definition,
        definition.screen[key as keyof typeof screenTypes],
        type,
        `screen/${key}`,
      );
      screen[key] = binding;
      design[key] = binding.value;
    }
  if (!validDesign(design))
    fail(
      "screen: 참조한 값이 현재 화면 디자인 범위를 벗어납니다. 화면 글자 크기는 10~32, 여백·반경은 0~96입니다.",
    );
  for (const [component, entry] of Object.entries(definition.components)) {
    if (
      !UI_COMPONENTS.includes(component as (typeof UI_COMPONENTS)[number]) ||
      !record(entry)
    )
      fail(`components/${component}: 지원하는 UI 컴포넌트가 필요합니다.`);
    keys(entry, ["style", "props"], `components/${component}`);
    if (!record(entry.style))
      fail(`components/${component}/style: 토큰 참조 map이 필요합니다.`);
    const bindings: Record<string, DesignFoundationBinding> = {};
    for (const [key, ref] of Object.entries(entry.style)) {
      if (!own(styleGroups, key))
        fail(
          `components/${component}/style/${key}: 이 스타일은 현재 토큰 종류로 표현할 수 없습니다.`,
        );
      const binding = resolve(
        definition,
        ref,
        styleGroups[key],
        `components/${component}/style/${key}`,
      );
      if (!validStyle({ [key]: binding.value }))
        fail(
          `components/${component}/style/${key}: 토큰 값이 현재 스타일 범위를 벗어납니다.`,
        );
      bindings[`style/${key}`] = binding;
    }
    if (entry.props !== undefined) {
      if (!record(entry.props))
        fail(`components/${component}/props: 참조 map이 필요합니다.`);
      keys(
        entry.props,
        ["gap", "padding", "columns"],
        `components/${component}/props`,
      );
      for (const [key, ref] of Object.entries(entry.props)) {
        if (
          !["Stack", "Grid"].includes(component) ||
          (key === "columns" && component !== "Grid")
        )
          fail(
            `components/${component}/props/${key}: 이 컴포넌트에 없는 기본 속성입니다.`,
          );
        const binding = resolve(
          definition,
          ref,
          key === "columns" ? "number" : "space",
          `components/${component}/props/${key}`,
        );
        const probe: UiScreen = {
          format: UI_FORMAT,
          screenId: "foundation-probe",
          catalog: { ...UI_CATALOG },
          theme: "light",
          interactions: {},
          ui: {
            root: "probe",
            elements: {
              probe: {
                type: component,
                props: {
                  ...(component === "Grid" ? { columns: 1 } : {}),
                  [key]: binding.value,
                },
                children: [],
              },
            },
          },
        };
        if (validateScreen(probe).length)
          fail(
            `components/${component}/props/${key}: 기본 속성의 숫자·정수 범위를 확인하세요.`,
          );
        bindings[key] = binding;
      }
    }
    components[component] = bindings;
  }
  return { screen, components };
}
export function validateDesignFoundationDefinition(
  value: unknown,
): asserts value is DesignFoundationDefinition {
  if (!record(value)) fail("디자인 토큰 YAML 매핑이 필요합니다.");
  if (value.format !== "workanything.design-tokens.v1")
    throw new DesignFoundationError(
      "unsupported-format",
      "지원하지 않는 디자인 토큰 버전입니다. 원문을 보존하고 호환 버전을 선택하세요.",
    );
  keys(
    value,
    ["format", "name", "mode", "icons", "tokens", "screen", "components"],
    "definition",
  );
  if (
    value.mode !== undefined &&
    value.mode !== "light" &&
    value.mode !== "dark"
  )
    fail("mode: light 또는 dark를 선택하세요.");
  if (
    value.icons !== undefined &&
    (!Array.isArray(value.icons) ||
      value.icons.length > 16 ||
      value.icons.some(
        (icon) =>
          typeof icon !== "string" ||
          !DESIGN_SYSTEM_ICONS.includes(
            icon as (typeof DESIGN_SYSTEM_ICONS)[number],
          ),
      ))
  )
    fail("icons: 지원하는 Lucide 아이콘 이름을 최대 16개 지정하세요.");
  if (
    typeof value.name !== "string" ||
    !value.name.trim() ||
    encoder.encode(value.name).length > 128 ||
    decoder.decode(encoder.encode(value.name)) !== value.name ||
    /[\u0000-\u001f\u007f]/.test(value.name)
  )
    fail("name: 128바이트 이내의 디자인 이름이 필요합니다.");
  if (!record(value.tokens)) fail("tokens: 종류별 토큰 map이 필요합니다.");
  keys(value.tokens, DESIGN_TOKEN_GROUPS, "tokens");
  let count = 0;
  for (const group of DESIGN_TOKEN_GROUPS) {
    const values = value.tokens[group];
    if (group === "number" && values === undefined) continue;
    if (!record(values))
      fail(
        `tokens/${group}: 토큰 map이 필요합니다. 사용하지 않으면 {}로 두세요.`,
      );
    count += Object.keys(values).length;
    for (const [name, token] of Object.entries(values)) {
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name))
        fail(
          `tokens/${group}/${name}: 이름은 소문자로 시작하는 1~32자 영문·숫자·하이픈이어야 합니다.`,
        );
      if (!tokenValid(group, token))
        fail(
          `tokens/${group}/${name}: 현재 카탈로그가 지원하는 ${group} 값이 아닙니다.`,
        );
    }
  }
  if (count > 128) fail("토큰은 종류 전체를 합쳐 최대 128개입니다.");
  if (!record(value.screen) || !record(value.components))
    fail("screen과 components 참조 map이 필요합니다.");
  keys(
    value.screen,
    ["colors", "fontFamily", "fontSize", "lineHeight", "radius", "padding"],
    "screen",
  );
  if (value.screen.colors !== undefined && !record(value.screen.colors))
    fail("screen/colors: 색상 역할별 참조 map이 필요합니다.");
  definitionBindings(value as unknown as DesignFoundationDefinition);
}
export function parseDesignFoundation(text: string): ParsedDesignFoundation {
  if (
    typeof text !== "string" ||
    encoder.encode(text).length > 65_536 ||
    decoder.decode(encoder.encode(text)) !== text
  )
    throw new DesignFoundationError(
      "invalid-block",
      "DESIGN.md는 올바른 UTF-8의 65536바이트 이내 원문이어야 합니다.",
    );
  const opening = /^(?:\uFEFF)?---[ \t]*(?:\r\n|\n|\r)/.exec(text);
  if (!opening)
    throw new DesignFoundationError(
      "missing-block",
      "문서 맨 앞에 YAML frontmatter(---)를 작성하세요. JSON 토큰 블록은 지원하지 않습니다. 원문은 유지합니다.",
    );
  const closing = /^---[ \t]*(?:\r\n|\n|\r|$)/m.exec(
    text.slice(opening[0].length),
  );
  if (!closing)
    throw new DesignFoundationError(
      "invalid-block",
      "YAML frontmatter의 닫는 ---가 필요합니다. 원문은 유지합니다.",
    );
  const range = {
    from: text.startsWith("\uFEFF") ? 1 : 0,
    contentFrom: opening[0].length,
    contentTo: opening[0].length + closing.index,
    to: opening[0].length + closing.index + closing[0].length,
  };
  const yaml = readFoundationYaml(
    text.slice(range.contentFrom, range.contentTo),
  );
  const definition: unknown = yaml.toJS({ maxAliasCount: 0 });
  validateDesignFoundationDefinition(definition);
  return {
    definition: structuredClone(definition),
    hash: [...digest(encoder.encode(text))]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join(""),
    range,
  };
}
function readFoundationYaml(source: string) {
  const document = parseDocument(source, {
    version: "1.2",
    stringKeys: true,
    uniqueKeys: true,
  });
  if (document.errors.length || document.warnings.length)
    throw new DesignFoundationError(
      "invalid-block",
      `YAML 문법을 확인하세요. ${[...document.errors, ...document.warnings].map((error) => error.message).join("\n")}`,
    );
  visit(document, (_key, node, path) => {
    if (
      isAlias(node) ||
      (typeof node === "object" &&
        node !== null &&
        "tag" in node &&
        node.tag) ||
      path.length > 32
    )
      throw new DesignFoundationError(
        "invalid-block",
        "YAML 별칭·태그·32단계를 넘는 중첩은 지원하지 않습니다. 원문은 유지합니다.",
      );
  });
  return document;
}
export function updateDesignMode(text: string, mode: "light" | "dark"): string {
  const parsed = parseDesignFoundation(text),
    source = text.slice(parsed.range.contentFrom, parsed.range.contentTo);
  const document = readFoundationYaml(source),
    scalar = document.getIn(["mode"], true);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const next =
    isScalar(scalar) && scalar.range
      ? text.slice(0, parsed.range.contentFrom + scalar.range[0]) +
        mode +
        text.slice(parsed.range.contentFrom + scalar.range[1])
      : text.slice(0, parsed.range.contentFrom) +
        `mode: ${mode}${eol}` +
        text.slice(parsed.range.contentFrom);
  parseDesignFoundation(next);
  return next;
}
export function updateDesignToken(
  text: string,
  ref: DesignTokenRef | string,
  value: DesignTokenValue,
): string {
  const parsed = parseDesignFoundation(text),
    match = ref.match(/^([A-Za-z]+)\.([a-z][a-z0-9-]{0,31})$/);
  if (!match || !DESIGN_TOKEN_GROUPS.includes(match[1] as DesignTokenType))
    fail("수정할 토큰 참조의 종류·이름을 확인하세요.");
  const group = parsed.definition.tokens[match[1] as DesignTokenType];
  if (!group || !own(group, match[2]))
    fail(
      "원문에 있는 토큰만 수정할 수 있습니다. 새 토큰은 YAML frontmatter에서 추가하세요.",
    );
  (group as Record<string, DesignTokenValue>)[match[2]] = value;
  validateDesignFoundationDefinition(parsed.definition);
  const body = text.slice(parsed.range.contentFrom, parsed.range.contentTo);
  const scalar = readFoundationYaml(body).getIn(
    ["tokens", match[1], match[2]],
    true,
  );
  if (!isScalar(scalar) || !scalar.range)
    fail("수정할 YAML 토큰의 위치를 확인하세요.");
  const result =
    text.slice(0, parsed.range.contentFrom + scalar.range[0]) +
    stringify(value).trimEnd() +
    text.slice(parsed.range.contentFrom + scalar.range[1]);
  parseDesignFoundation(result);
  return result;
}
const fontCss = {
  sans: 'Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans KR",sans-serif',
  serif: 'Georgia,"Noto Serif KR",serif',
  mono: "ui-monospace,SFMono-Regular,monospace",
};
const shadowCss = {
  none: "none",
  sm: "0 3px 12px #0000000d",
  md: "0 8px 24px #00000014",
};
export function exportDesignFoundationTailwind(
  definition: DesignFoundationDefinition,
): string {
  validateDesignFoundationDefinition(definition);
  const namespaces = {
    color: "color",
    fontFamily: "font",
    fontSize: "text",
    fontWeight: "font-weight",
    lineHeight: "leading",
    space: "spacing",
    radius: "radius",
    shadow: "shadow",
  } as const;
  const theme: string[] = [],
    custom: string[] = [];
  for (const group of DESIGN_TOKEN_GROUPS)
    for (const [name, value] of Object.entries(
      definition.tokens[group] ?? {},
    )) {
      const css =
        group === "fontFamily"
          ? fontCss[value as keyof typeof fontCss]
          : group === "shadow"
            ? shadowCss[value as keyof typeof shadowCss]
            : ["fontSize", "space", "radius", "borderWidth"].includes(group)
              ? `${value}px`
              : String(value);
      if (group === "borderWidth" || group === "number")
        custom.push(
          `  --wa-${group === "borderWidth" ? "border-width" : "number"}-${name}: ${css};`,
        );
      else theme.push(`  --${namespaces[group]}-${name}: ${css};`);
    }
  return (
    "/* Tailwind CSS v4: explicit DESIGN.md tokens only. Component bindings are applied separately. */\n@theme {\n" +
    theme.join("\n") +
    "\n}\n" +
    (custom.length
      ? "\n/* Custom variables only: these --wa-* namespaces do not generate Tailwind utilities. */\n:root {\n" +
        custom.join("\n") +
        "\n}\n"
      : "")
  );
}
const encode = (v: string) => v.replaceAll("~", "~0").replaceAll("/", "~1");
const parts = (path: string) =>
  path
    .slice(1)
    .split("/")
    .map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"));
function read(screen: UiScreen, path: string): DesignTokenValue | undefined {
  let value: unknown = screen;
  for (const key of parts(path)) {
    if (!record(value) || !own(value, key)) return;
    value = value[key];
  }
  return typeof value === "string" || typeof value === "number"
    ? value
    : undefined;
}
function write(screen: UiScreen, path: string, value: DesignTokenValue) {
  let target = screen as unknown as Record<string, unknown>;
  const pathParts = parts(path);
  for (const key of pathParts.slice(0, -1)) {
    if (!record(target[key])) target[key] = {};
    target = target[key] as Record<string, unknown>;
  }
  target[pathParts.at(-1)!] = value;
}
export function resolveDesignFoundationBindings(
  screen: UiScreen,
  definition: DesignFoundationDefinition,
): Record<string, DesignFoundationBinding> {
  validateDesignFoundationDefinition(definition);
  const bindings = definitionBindings(definition),
    result: Record<string, DesignFoundationBinding> = {};
  for (const [path, binding] of Object.entries(bindings.screen))
    result[`/design/${path}`] = binding;
  for (const [id, element] of Object.entries(screen.ui.elements))
    for (const [path, binding] of Object.entries(
      bindings.components[element.type] ?? {},
    ))
      result[`/ui/elements/${encode(id)}/props/${path}`] = binding;
  return result;
}
export function planDesignFoundationApplication(
  screen: UiScreen,
  parsed: ParsedDesignFoundation,
  options: {
    sourceId: string;
    role?: "board" | "mockup";
    previous?: unknown;
    replaceOverrides?: boolean;
  },
): DesignFoundationPlan {
  if (
    screen.catalog.id !== UI_CATALOG.id ||
    screen.catalog.version !== UI_CATALOG.version
  )
    throw new DesignFoundationError(
      "unsupported-catalog",
      "디자인 토큰 적용에는 1.1.0 카탈로그가 필요합니다. 원문을 보존하고 카탈로그를 명시적으로 이전하세요.",
    );
  const sourceErrors = validateScreen(screen);
  if (sourceErrors.length) fail(sourceErrors.join("\n"));
  if (!/^[a-f0-9]{64}$/.test(parsed.hash))
    fail("디자인 원본 ID·SHA-256을 확인하세요.");
  let previous: DesignFoundationMetadata | undefined;
  try {
    previous = requireSupportedDesignFoundation(options.previous);
  } catch (error) {
    throw new DesignFoundationError(
      "invalid-metadata",
      error instanceof Error ? error.message : String(error),
    );
  }
  const desired = resolveDesignFoundationBindings(screen, parsed.definition),
    next = structuredClone(screen),
    changes: DesignFoundationChange[] = [],
    skipped: DesignFoundationSkipped[] = [],
    applied: DesignFoundationMetadata["applied"] = {};
  for (const [path, binding] of Object.entries(desired)) {
    const current = read(screen, path),
      prior = previous?.applied[path];
    if (
      current === binding.value ||
      options.replaceOverrides ||
      (prior ? current === prior.value : current === undefined)
    ) {
      applied[path] = { token: binding.token, value: binding.value };
      if (current !== binding.value) {
        write(next, path, binding.value);
        changes.push({
          path,
          token: binding.token,
          beforePresent: current !== undefined,
          ...(current !== undefined ? { before: current } : {}),
          after: binding.value,
        });
      }
    } else
      skipped.push({
        path,
        token: binding.token,
        currentPresent: current !== undefined,
        ...(current !== undefined ? { current } : {}),
        desired: binding.value,
        reason: prior ? "manual-override" : "explicit-value",
      });
  }
  for (const [path, prior] of Object.entries(previous?.applied ?? {}))
    if (!own(desired, path)) {
      const current = read(screen, path);
      skipped.push({
        path,
        token: prior.token,
        currentPresent: current !== undefined,
        ...(current !== undefined ? { current } : {}),
        reason: "binding-removed",
      });
    }
  const errors = validateScreen(next);
  if (errors.length)
    fail(
      "디자인 토큰 적용 결과가 현재 UI 스키마와 맞지 않습니다: " +
        errors.join("\n"),
    );
  const metadata: DesignFoundationMetadata = {
    format: "workanything.design-foundation.v1",
    role: options.role ?? "mockup",
    sourceId: options.sourceId,
    sourceHash: parsed.hash,
    applied,
  };
  try {
    requireSupportedDesignFoundation(metadata);
  } catch (error) {
    throw new DesignFoundationError(
      "invalid-metadata",
      error instanceof Error ? error.message : String(error),
    );
  }
  return { changes, skipped, screen: next, metadata };
}

const template: DesignFoundationDefinition = {
  format: "workanything.design-tokens.v1",
  name: "서점 예약 서비스 · 시작 예시",
  tokens: {
    color: {
      background: "#ffffff",
      foreground: "#172033",
      primary: "#236346",
      "primary-foreground": "#ffffff",
      secondary: "#eaf1ed",
      error: "#b42318",
      border: "#dce3e0",
    },
    fontFamily: { body: "sans" },
    fontSize: { body: 16, title: 28 },
    fontWeight: { strong: 700 },
    lineHeight: { body: 1.5 },
    space: { compact: 8, section: 24 },
    radius: { card: 12 },
    borderWidth: { thin: 1 },
    shadow: { card: "sm" },
    number: { columns: 2 },
  },
  screen: {
    colors: {
      background: "color.background",
      foreground: "color.foreground",
      primary: "color.primary",
      primaryForeground: "color.primary-foreground",
      secondary: "color.secondary",
      border: "color.border",
    },
    fontFamily: "fontFamily.body",
    fontSize: "fontSize.body",
    lineHeight: "lineHeight.body",
    radius: "radius.card",
    padding: "space.section",
  },
  components: {
    Heading: {
      style: { fontSize: "fontSize.title", fontWeight: "fontWeight.strong" },
    },
    Card: {
      style: {
        borderColor: "color.border",
        borderWidth: "borderWidth.thin",
        borderRadius: "radius.card",
        shadow: "shadow.card",
      },
    },
    Button: {
      style: { fontWeight: "fontWeight.strong", borderRadius: "radius.card" },
    },
    Stack: { style: {}, props: { gap: "space.compact" } },
    Grid: {
      style: {},
      props: { columns: "number.columns", gap: "space.compact" },
    },
  },
};
export const DESIGN_FOUNDATION_TEMPLATE =
  "---\n" +
  stringify({
    ...template,
    mode: "light",
    icons: ["home", "search", "user", "pencil", "tag", "check"],
  }) +
  "---\n\n# 디자인 방향\n\n" +
  "동네 서점 예약 서비스의 시작 예시입니다. 따뜻하고 차분한 분위기로, 책과 예약 정보를 먼저 읽고 다음 행동을 찾을 수 있게 만듭니다. 실제 서비스의 목적과 문구에 맞게 수정하세요.\n\n## 스타일과 사용 흐름\n\n제목 → 필요한 설명 → 주요 행동 순서로 배치합니다. 강조색은 주요 행동에 사용하고, 버튼에는 ‘예약하기’처럼 다음 행동을 구체적으로 씁니다. 기본·보조·비활성 상태를 구분하고 오류에는 색과 설명을 함께 표시합니다.\n\n좁은 화면에서는 한 열로 배치합니다. 한글과 영문은 설치된 대체 글꼴로도 읽기 쉬워야 합니다. 이 본문은 디자인 의도를 전하는 프롬프트이며, 토큰 값은 위 YAML에서만 해석합니다.\n";
export const createDesignFoundationTemplate = () => DESIGN_FOUNDATION_TEMPLATE;
