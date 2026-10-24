import {
  createDesignObject,
  ordered,
  type ThemeValues,
  type Variable,
  type VariableType,
  type VariableValue,
} from "./design";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
  libraryMemberOf,
} from "./document";

type TokenMeta = { name: string; rawString?: boolean };
export type TokenChange = {
  name: string;
  id: string;
  before?: Variable;
  after: Variable;
  beforeMeta?: unknown;
  meta: TokenMeta;
  changed: boolean;
};
export type TokenPreview = {
  changes: TokenChange[];
  missing: string[];
  warnings: string[];
};
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
function nameOf(object: CanvasObject): string {
  const meta = object.data.cssToken as TokenMeta | undefined;
  const name = meta?.name ?? (object.data.variable as Variable).name;
  return name.startsWith("--")
    ? name
    : `--${name.replace(/[^\p{L}\p{N}_-]/gu, "-")}`;
}
function variableMap(objects: CanvasObject[]) {
  const result = new Map<string, CanvasObject>();
  for (const object of objects.filter((o) => o.kind === "variable")) {
    const name = nameOf(object);
    if (result.has(name))
      throw Error(`CSS 이름 충돌: ${name}. 변수 이름을 구분해 주세요.`);
    result.set(name, object);
  }
  return result;
}
function themeSelector(selector: string): ThemeValues | undefined {
  if (selector.trim() === ":root") return {};
  if (selector.trim() === ".dark") return { mode: "dark" };
  const input = selector.trim().replace(/^:root/, ""),
    theme: ThemeValues = {};
  const pattern =
    /\[data-(?:wa-theme-([\w-]+)|theme)\s*=\s*["']?([\w-]+)["']?\]/g;
  let end = 0;
  for (const match of input.matchAll(pattern)) {
    if (match.index !== end) return undefined;
    theme[match[1] ?? "mode"] = match[2];
    end = match.index! + match[0].length;
  }
  return end === input.length && end > 0 ? theme : undefined;
}
function parseValue(raw: string): {
  type: VariableType;
  value: VariableValue;
  alias?: string;
  rawString?: boolean;
} {
  const alias = /^var\(\s*(--[^\s,)]+)\s*\)$/.exec(raw);
  if (alias)
    return { type: "string", value: { alias: alias[1] }, alias: alias[1] };
  if (raw === "true" || raw === "false")
    return { type: "boolean", value: raw === "true" };
  if (
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) &&
    Number.isFinite(Number(raw))
  )
    return { type: "number", value: Number(raw) };
  if (CSS.supports("color", raw)) return { type: "color", value: raw };
  if (raw.startsWith('"')) {
    try {
      return { type: "string", value: JSON.parse(raw) as string };
    } catch {
      /* preserve valid CSS syntax as raw */
    }
  }
  if (
    raw.startsWith("'") &&
    raw.endsWith("'") &&
    !raw.slice(1, -1).includes("\\")
  )
    return { type: "string", value: raw.slice(1, -1) };
  return { type: "string", value: raw, rawString: true };
}

/** Native CSSOM parses without adopting the sheet: no styles or imported resources execute. */
export function previewCssTokens(
  css: string,
  objects: CanvasObject[],
): TokenPreview {
  if (css.length > 1_000_000) throw Error("CSS 입력은 1 MB 이하로 제한합니다.");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const warnings: string[] = [],
    entries = new Map<string, { raw: string; when: ThemeValues }[]>();
  if (/@import\b/i.test(css))
    warnings.push(
      "@import는 실행하거나 다운로드하지 않습니다. 필요한 CSS를 직접 입력하세요.",
    );
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) {
      warnings.push(
        `지원하지 않는 CSS 규칙은 건너뜁니다: ${rule.cssText.slice(0, 80)}`,
      );
      continue;
    }
    for (const selector of rule.selectorText.split(",")) {
      const when = themeSelector(selector);
      if (!when) {
        warnings.push(
          `선택자 ${selector.trim()}는 변수·테마로 변환하지 않습니다.`,
        );
        continue;
      }
      for (const name of rule.style)
        if (name.startsWith("--")) {
          const raw = rule.style.getPropertyValue(name).trim();
          if (rule.style.getPropertyPriority(name))
            warnings.push(
              `${name}: !important 우선순위는 변수로 옮기지 않습니다.`,
            );
          const list = entries.get(name) ?? [];
          const previous = list.findIndex(
            (entry) => canonical(entry.when) === canonical(when),
          );
          if (previous >= 0) list.splice(previous, 1);
          list.push({ raw, when });
          entries.set(name, list);
        }
    }
  }
  if (!entries.size)
    throw Error(
      ":root 또는 지원하는 테마 선택자에서 CSS custom property를 찾지 못했습니다.",
    );
  const current = variableMap(objects),
    ids = new Map([...current].map(([name, o]) => [name, o.id]));
  for (const name of entries.keys())
    if (!ids.has(name)) ids.set(name, crypto.randomUUID());
  const infer = (name: string, trail = new Set<string>()): VariableType => {
    if (trail.has(name))
      throw Error(`CSS 별칭 순환: ${[...trail, name].join(" → ")}`);
    const entry =
      entries.get(name)?.find((e) => !Object.keys(e.when).length) ??
      entries.get(name)?.[0];
    if (!entry) {
      const object = current.get(name);
      if (!object) throw Error(`누락된 CSS 별칭: ${name}`);
      return (object.data.variable as Variable).type;
    }
    const parsed = parseValue(entry.raw);
    return parsed.alias
      ? infer(parsed.alias, new Set([...trail, name]))
      : parsed.type;
  };
  const changes: TokenChange[] = [];
  for (const [name, list] of entries) {
    const object = current.get(name),
      before = object?.data.variable as Variable | undefined;
    const base = list.find((e) => !Object.keys(e.when).length),
      source = base ?? list[0],
      parsed = parseValue(source.raw),
      type = infer(name);
    if (!base && !before)
      warnings.push(
        `${name}: 기본값이 없어 첫 테마 값을 기본값으로 사용합니다.`,
      );
    const convert = (raw: string): VariableValue => {
      const value = parseValue(raw);
      if (value.alias) {
        const id = ids.get(value.alias);
        if (!id) throw Error(`누락된 CSS 별칭: ${value.alias}`);
        if (infer(value.alias) !== type)
          throw Error(`${name}: 별칭 타입이 다릅니다.`);
        return { alias: id };
      }
      if (value.type !== type)
        throw Error(`${name}: 테마 값 타입이 ${type}과 다릅니다.`);
      return value.value;
    };
    const values = { ...before?.values };
    for (const entry of list.filter((e) => Object.keys(e.when).length)) {
      const matching = Object.values(values).find(
        (v) => canonical(v.when) === canonical(entry.when),
      );
      const id = matching?.id ?? crypto.randomUUID();
      values[id] = {
        id,
        order: matching?.order ?? Object.keys(values).length,
        when: entry.when,
        value: convert(entry.raw),
      };
    }
    const after: Variable = {
      name: before?.name ?? name.slice(2),
      type,
      value: base ? convert(base.raw) : (before?.value ?? convert(source.raw)),
      ...(Object.keys(values).length ? { values } : {}),
    };
    const meta: TokenMeta = {
      name,
      ...(parsed.rawString ? { rawString: true } : {}),
    };
    if (parsed.rawString)
      warnings.push(
        `${name}: 단위·계산식은 String으로 보존합니다. 디자인의 Number로 자동 환산하지 않습니다.`,
      );
    changes.push({
      name,
      id: ids.get(name)!,
      before,
      after,
      beforeMeta: object?.data.cssToken,
      meta,
      changed:
        canonical(before) !== canonical(after) ||
        canonical(object?.data.cssToken) !== canonical(meta),
    });
  }
  return {
    changes,
    missing: [...current.keys()].filter((name) => !entries.has(name)),
    warnings: [...new Set(warnings)],
  };
}

export function applyCssTokens(
  session: DocumentSession,
  preview: TokenPreview,
  selected: Set<string>,
) {
  if (!session.editable) throw Error("편집 권한이 필요합니다.");
  const current = variableMap(session.snapshot().objects),
    chosen = preview.changes.filter((c) => selected.has(c.id) && c.changed);
  const available = new Set([...current.values()].map((o) => o.id));
  chosen.forEach((c) => available.add(c.id));
  const variables = new Map(
    [...current.values()].map((o) => [o.id, o.data.variable as Variable]),
  );
  chosen.forEach((c) => variables.set(c.id, c.after));
  const checkAliases = (id: string, trail = new Set<string>()) => {
    if (trail.has(id)) throw Error("선택한 변경에 CSS 별칭 순환이 있습니다.");
    const variable = variables.get(id)!;
    for (const value of [
      variable.value,
      ...Object.values(variable.values ?? {}).map((v) => v.value),
    ])
      if (typeof value === "object") {
        const target = variables.get(value.alias);
        if (!target) throw Error("별칭 대상도 함께 선택하세요.");
        if (target.type !== variable.type)
          throw Error(
            "선택하지 않은 별칭 대상과 타입이 다릅니다. 관련 변경을 함께 선택하세요.",
          );
        checkAliases(value.alias, new Set([...trail, id]));
      }
  };
  for (const change of chosen) {
    const object = current.get(change.name);
    if (
      (object?.id ?? change.id) !== change.id ||
      canonical(object?.data.variable) !== canonical(change.before) ||
      canonical(object?.data.cssToken) !== canonical(change.beforeMeta)
    )
      throw Error(
        `${change.name}가 미리보기 후 변경되었습니다. diff를 다시 확인하세요.`,
      );
    for (const value of [
      change.after.value,
      ...Object.values(change.after.values ?? {}).map((v) => v.value),
    ])
      if (typeof value === "object" && !available.has(value.alias))
        throw Error(`${change.name}의 별칭 대상도 함께 선택하세요.`);
    checkAliases(change.id);
  }
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const change of chosen) {
      if (current.has(change.name))
        session.update(change.id, {
          data: { variable: change.after, cssToken: change.meta },
        });
      else
        insertObject(session.doc, {
          ...createDesignObject("variable", 0, 0, 0, change.after.name),
          id: change.id,
          data: { variable: change.after, cssToken: change.meta },
        });
    }
    const themeObject = session
      .snapshot()
      .objects.find((o) => o.kind === "theme" && !libraryMemberOf(o));
    const config = themeObject?.data.theme as
      { axes?: Record<string, string[]>; selected?: ThemeValues } | undefined;
    const axes: Record<string, string[]> = { ...config?.axes };
    for (const change of chosen)
      for (const value of Object.values(change.after.values ?? {}))
        for (const [axis, choice] of Object.entries(value.when))
          axes[axis] = [
            ...new Set([
              ...(axes[axis] ?? (axis === "mode" ? ["light", "dark"] : [])),
              choice,
            ]),
          ];
    if (Object.keys(axes).length) {
      const selected = { ...config?.selected };
      for (const [axis, choices] of Object.entries(axes))
        selected[axis] ??= choices[0];
      if (themeObject)
        session.update(themeObject.id, { data: { theme: { axes, selected } } });
      else
        insertObject(session.doc, {
          ...createDesignObject("theme", 0, 0, 0, "문서 테마"),
          data: { theme: { axes, selected } },
        });
    }
  });
  session.undoManager.stopCapturing();
  return chosen.length;
}

export function exportCssTokens(objects: CanvasObject[]): string {
  const current = variableMap(objects),
    names = new Map([...current].map(([name, o]) => [o.id, name]));
  const groups = new Map<string, string[]>();
  function emit(
    selector: string,
    name: string,
    value: VariableValue,
    variable: Variable,
    raw: boolean,
  ) {
    let text: string;
    if (typeof value === "object") {
      const target = names.get(value.alias);
      if (!target) throw Error(`${name}: 별칭 대상이 없습니다.`);
      text = `var(${target})`;
    } else if (variable.type === "string" && !raw)
      text = JSON.stringify(String(value));
    else text = String(value);
    // A value must occupy exactly one custom property; reject injected rule syntax.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`:root { ${CSS.escape(name)}: ${text}; }`);
    const rule = sheet.cssRules[0];
    if (
      sheet.cssRules.length !== 1 ||
      !(rule instanceof CSSStyleRule) ||
      rule.style.length !== 1 ||
      rule.style.getPropertyValue(name).trim() !== text
    )
      throw Error(`${name}: CSS 값으로 안전하게 출력할 수 없습니다.`);
    const lines = groups.get(selector) ?? [];
    lines.push(`  ${CSS.escape(name)}: ${text};`);
    groups.set(selector, lines);
  }
  for (const [name, object] of current) {
    const variable = object.data.variable as Variable,
      raw = !!(object.data.cssToken as TokenMeta | undefined)?.rawString;
    emit(":root", name, variable.value, variable, raw);
    for (const entry of ordered(variable.values)) {
      const selector = Object.entries(entry.when)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([axis, value]) =>
            `[data-wa-theme-${CSS.escape(axis)}=${JSON.stringify(value)}]`,
        )
        .join("");
      if (selector) emit(selector, name, entry.value, variable, raw);
    }
  }
  return (
    "/* WorkAnything CSS tokens. Explicit import/export; no background file synchronization. */\n" +
    [...groups]
      .map(([selector, lines]) => `${selector} {\n${lines.join("\n")}\n}`)
      .join("\n\n") +
    "\n"
  );
}
