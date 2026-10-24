/** Synchronous view boundary for document data, including offline/optimistic edits.
 * Unknown fields stay literal. Invalid known fields disable the derived design;
 * the shared source is never repaired, deleted, or rewritten by rendering.
 */
type RecordValue = Record<string, unknown>;
export const isDesignRecord = (value: unknown): value is RecordValue =>
  value !== null && typeof value === "object" && !Array.isArray(value);
type Checked = { value: RecordValue; issues: string[] };
const checked = new WeakMap<object, Checked>();
export const unsafeDesignPath = (path: string) =>
  path
    .replaceAll("%2E", ".")
    .split(".")
    .some((key) => ["constructor", "prototype", "__proto__"].includes(key));
export function inspectInstance(value: unknown): string[] {
  if (!isDesignRecord(value))
    return ["data.instance: JSON object가 필요합니다."];
  const issues: string[] = [];
  const issue = (path: string) => {
    if (issues.length < 10)
      issues.push(
        `${path}: 인스턴스 경로·값을 확인하세요. 원문은 보존했습니다.`,
      );
  };
  if (typeof value.sourceId !== "string") issue("data.instance.sourceId");
  const field = (name: string, value: unknown, path: string) => {
    if (unsafeDesignPath(name)) issue(path);
    if (["id", "kind", "parentId"].includes(name)) issue(path);
    if (["text", "title", "color"].includes(name) && typeof value !== "string")
      issue(path);
    if (
      ["x", "y", "width", "height", "z"].includes(name) &&
      (typeof value !== "number" || !Number.isFinite(value))
    )
      issue(path);
    if (name === "data" && !isDesignRecord(value)) issue(path);
  };
  if (value.overrides !== undefined) {
    if (!isDesignRecord(value.overrides)) issue("data.instance.overrides");
    else
      for (const [path, fields] of Object.entries(value.overrides)) {
        if (!isDesignRecord(fields)) issue(`data.instance.overrides.${path}`);
        else
          for (const [name, item] of Object.entries(fields))
            field(
              name.replaceAll("%2E", "."),
              item,
              `data.instance.overrides.${path}.${name}`,
            );
      }
  }
  if (value.overrideFields !== undefined) {
    if (!isDesignRecord(value.overrideFields))
      issue("data.instance.overrideFields");
    else
      for (const [key, item] of Object.entries(value.overrideFields)) {
        try {
          const parts = key.split("|");
          if (parts.length !== 2) {
            issue(`data.instance.overrideFields.${key}`);
            continue;
          }
          const [path, name] = parts.map(decodeURIComponent);
          if (!path || !name) issue(`data.instance.overrideFields.${key}`);
          else field(name, item, `data.instance.overrideFields.${key}`);
        } catch {
          issue(`data.instance.overrideFields.${key}`);
        }
      }
  }
  return issues;
}
export function clearDesignInspection(value: unknown) {
  if (isDesignRecord(value)) checked.delete(value);
}
export function inspectDesign(value: unknown): Checked {
  if (value === undefined) return { value: {}, issues: [] };
  if (!isDesignRecord(value))
    return { value: {}, issues: ["data.design: JSON object가 필요합니다."] };
  const previous = checked.get(value);
  if (previous) return previous;
  const issues: string[] = [];
  const issue = (path: string, expected: string) => {
    if (issues.length < 10) issues.push(`${path}: ${expected}이 필요합니다.`);
  };
  const fields = (
    item: RecordValue,
    path: string,
    numbers = "",
    strings = "",
    booleans = "",
  ) => {
    for (const key of numbers.split(" ").filter(Boolean))
      if (
        item[key] !== undefined &&
        (typeof item[key] !== "number" || !Number.isFinite(item[key]))
      )
        issue(`${path}.${key}`, "유한한 숫자");
    for (const key of strings.split(" ").filter(Boolean))
      if (item[key] !== undefined && typeof item[key] !== "string")
        issue(`${path}.${key}`, "문자열");
    for (const key of booleans.split(" ").filter(Boolean))
      if (item[key] !== undefined && typeof item[key] !== "boolean")
        issue(`${path}.${key}`, "boolean");
  };
  const block = (
    raw: unknown,
    path: string,
    visit: (item: RecordValue) => void,
  ) => {
    if (raw === undefined) return;
    if (!isDesignRecord(raw)) issue(path, "JSON object");
    else visit(raw);
  };
  const entries = (
    raw: unknown,
    path: string,
    visit: (item: RecordValue, path: string) => void,
  ) =>
    block(raw, path, (values) => {
      for (const [key, item] of Object.entries(values))
        block(item, `${path}.${key}`, (entry) =>
          visit(entry, `${path}.${key}`),
        );
    });
  fields(
    value,
    "data.design",
    "opacity radius blur iconStrokeWidth",
    "blend icon foreground",
  );
  if (
    typeof value.iconStrokeWidth === "number" &&
    (value.iconStrokeWidth < 0.5 || value.iconStrokeWidth > 8)
  )
    issue("data.design.iconStrokeWidth", "0.5~8 사이의 선 두께");
  entries(value.fills, "data.design.fills", (paint, path) => {
    fields(
      paint,
      path,
      "order opacity angle cx cy length rx ry rotation",
      "id type color blend shaderId",
    );
    if (
      paint.type !== undefined &&
      !["solid", "linear", "radial", "angular", "mesh", "shader"].includes(
        String(paint.type),
      )
    )
      issue(`${path}.type`, "지원하는 채우기 종류");
    entries(paint.stops, `${path}.stops`, (stop, p) =>
      fields(stop, p, "order offset opacity", "id color"),
    );
    block(paint.mesh, `${path}.mesh`, (mesh) => {
      fields(mesh, `${path}.mesh`, "rows columns");
      entries(mesh.points, `${path}.mesh.points`, (point, p) =>
        fields(point, p, "row column x y opacity", "id color"),
      );
    });
  });
  entries(value.shadows, "data.design.shadows", (shadow, path) =>
    fields(shadow, path, "order x y blur spread", "id color", "inset"),
  );
  entries(value.shaderEffects, "data.design.shaderEffects", (effect, path) =>
    fields(effect, path, "order", "id shaderId", "enabled"),
  );
  block(value.stroke, "data.design.stroke", (stroke) =>
    fields(stroke, "data.design.stroke", "width", "color align"),
  );
  block(value.typography, "data.design.typography", (type) =>
    fields(
      type,
      "data.design.typography",
      "size weight lineHeight",
      "family align",
    ),
  );
  block(value.layout, "data.design.layout", (layout) => {
    fields(
      layout,
      "data.design.layout",
      "gap",
      "direction justify align widthMode heightMode",
      "absolute clip",
    );
    if (
      layout.padding !== undefined &&
      !(
        typeof layout.padding === "number" && Number.isFinite(layout.padding)
      ) &&
      !(
        Array.isArray(layout.padding) &&
        layout.padding.length === 4 &&
        layout.padding.every(
          (item) => typeof item === "number" && Number.isFinite(item),
        )
      )
    )
      issue("data.design.layout.padding", "숫자 또는 숫자 4개 배열");
  });
  block(value.path, "data.design.path", (path) => {
    fields(path, "data.design.path", "", "pathD", "closed");
    entries(path.points, "data.design.path.points", (point, p) =>
      fields(point, p, "order x y inX inY outX outY", "id"),
    );
  });
  for (const key of ["theme", "bindings"])
    block(value[key], `data.design.${key}`, (record) => {
      for (const [name, item] of Object.entries(record)) {
        if (typeof item !== "string")
          issue(`data.design.${key}.${name}`, "문자열");
        if (key === "bindings" && unsafeDesignPath(name))
          issue(`data.design.bindings.${name}`, "허용된 속성 경로");
      }
    });
  block(value.slot, "data.design.slot", (slot) => {
    fields(slot, "data.design.slot", "", "name");
    if (
      slot.recommendedIds !== undefined &&
      !(
        Array.isArray(slot.recommendedIds) &&
        slot.recommendedIds.every((id) => typeof id === "string")
      )
    )
      issue("data.design.slot.recommendedIds", "문자열 배열");
  });
  const result = { value: issues.length ? {} : value, issues };
  checked.set(value, result);
  return result;
}
