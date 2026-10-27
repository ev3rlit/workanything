import { digest } from "lib0/hash/sha256";
import { validDesign, validStyle } from "./progressivePresentation";
import type { UiScreen } from "./progressiveUi";

export const DESIGN_FOUNDATION_FORMAT = "workanything.design-foundation.v1";
export type DesignFoundationV1 = {
  format: typeof DESIGN_FOUNDATION_FORMAT;
  role: "board" | "mockup";
  sourceId: string;
  sourceHash: string;
  applied: Record<string, { token: string; value: string | number }>;
  renderHash?: string;
};
export type DesignFoundationRead =
  | { status: "absent" }
  | { status: "supported"; metadata: DesignFoundationV1 }
  | { status: "unsupported"; format: string; raw: unknown }
  | { status: "invalid"; errors: string[]; raw: unknown };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const safeId = (value: unknown): value is string =>
  typeof value === "string" &&
  !!value &&
  encoder.encode(value).length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(value) &&
  decoder.decode(encoder.encode(value)) === value &&
  !["__proto__", "prototype", "constructor"].includes(value);
const hash = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const groupFor = (property: string) =>
  ["color", "backgroundColor", "borderColor"].includes(property)
    ? "color"
    : [
          "fontFamily",
          "fontSize",
          "fontWeight",
          "lineHeight",
          "borderWidth",
          "shadow",
        ].includes(property)
      ? property
      : ["radius", "borderRadius"].includes(property)
        ? "radius"
        : /^(?:gap|rowGap|columnGap|padding(?:Top|Right|Bottom|Left)?|marginTop|marginBottom|top|bottom)$/.test(
              property,
            )
          ? "space"
          : [
                "width",
                "height",
                "minWidth",
                "maxWidth",
                "minHeight",
                "maxHeight",
                "flexBasis",
                "flexGrow",
                "flexShrink",
                "columns",
                "columnSpan",
                "letterSpacing",
                "aspectRatio",
                "zIndex",
              ].includes(property)
            ? "number"
            : undefined;
function pathParts(path: string): string[] | undefined {
  if (!path.startsWith("/") || path.length > 2048 || /~(?![01])/.test(path))
    return;
  const parts = path
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
  if (parts.some((part) => !safeId(part))) return;
  return parts;
}
function validApplied(path: string, token: unknown, value: unknown): boolean {
  if (
    typeof token !== "string" ||
    !/^(?:color|fontFamily|fontSize|fontWeight|lineHeight|space|radius|borderWidth|shadow|number)\.[a-z][a-z0-9-]{0,31}$/.test(
      token,
    ) ||
    !(
      typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value))
    )
  )
    return false;
  const parts = pathParts(path),
    group = token.split(".")[0];
  if (group === "number" && typeof value !== "number") return false;
  if (!parts) return false;
  if (parts[0] === "design") {
    if (parts.length === 3 && parts[1] === "colors")
      return (
        group === "color" && validDesign({ colors: { [parts[2]]: value } })
      );
    return (
      parts.length === 2 &&
      group === groupFor(parts[1]) &&
      validDesign({ [parts[1]]: value })
    );
  }
  if (
    parts[0] !== "ui" ||
    parts[1] !== "elements" ||
    parts[3] !== "props" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(parts[2])
  )
    return false;
  if (parts.length === 6 && parts[4] === "style")
    return group === groupFor(parts[5]) && validStyle({ [parts[5]]: value });
  if (
    parts.length !== 5 ||
    !["gap", "padding", "columns"].includes(parts[4]) ||
    group !== groupFor(parts[4]) ||
    typeof value !== "number"
  )
    return false;
  return parts[4] === "columns"
    ? Number.isInteger(value) && value >= 1 && value <= 12
    : value >= 0 && value <= 96;
}
export function validateDesignFoundation(value: unknown): string[] {
  if (value === undefined) return [];
  if (!record(value) || !safeId(value.format))
    return ["디자인 토대의 format을 확인하세요."];
  try {
    if (encoder.encode(JSON.stringify(value)).length > 1_000_000)
      return ["디자인 토대 데이터 한도를 넘었습니다."];
  } catch {
    return ["디자인 토대는 JSON으로 보존할 수 있어야 합니다."];
  }
  if (value.format !== DESIGN_FOUNDATION_FORMAT) return [];
  const errors: string[] = [];
  if (
    Object.keys(value).some(
      (key) =>
        ![
          "format",
          "role",
          "sourceId",
          "sourceHash",
          "applied",
          "renderHash",
        ].includes(key),
    ) ||
    !["board", "mockup"].includes(value.role as string) ||
    !safeId(value.sourceId) ||
    !hash(value.sourceHash) ||
    (value.renderHash !== undefined &&
      (value.role !== "board" || !hash(value.renderHash)))
  )
    errors.push("디자인 토대의 출처·역할·hash 형식을 확인하세요.");
  if (!record(value.applied) || Object.keys(value.applied).length > 5000)
    return [...errors, "디자인 토대 적용 map은 5000개 이내여야 합니다."];
  for (const [path, applied] of Object.entries(value.applied))
    if (
      !record(applied) ||
      Object.keys(applied).length !== 2 ||
      Object.keys(applied).some((key) => !["token", "value"].includes(key)) ||
      !validApplied(path, applied.token, applied.value)
    )
      errors.push(`디자인 토대 적용 경로·토큰·값을 확인하세요: ${path}`);
  return errors;
}
export function readDesignFoundation(value: unknown): DesignFoundationRead {
  if (value === undefined) return { status: "absent" };
  const errors = validateDesignFoundation(value);
  if (errors.length) return { status: "invalid", errors, raw: value };
  if ((value as { format: string }).format !== DESIGN_FOUNDATION_FORMAT)
    return {
      status: "unsupported",
      format: (value as { format: string }).format,
      raw: value,
    };
  return {
    status: "supported",
    metadata: structuredClone(value) as DesignFoundationV1,
  };
}
export function requireSupportedDesignFoundation(
  value: unknown,
): DesignFoundationV1 | undefined {
  const result = readDesignFoundation(value);
  if (result.status === "absent") return undefined;
  if (result.status === "supported") return result.metadata;
  throw Error(
    result.status === "invalid"
      ? result.errors.join("\n")
      : `지원하지 않는 디자인 토대 버전입니다: ${result.format}. 원문을 보존하세요.`,
  );
}
/** Same sorted-key JSON and array-order semantics as uiGenerationScreenHash. */
export function designFoundationRenderHash(screen: UiScreen): string {
  const json = JSON.stringify(screen, (_key, value: unknown) =>
    record(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
  return [...digest(encoder.encode(json))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
export function remapDesignFoundation(
  value: unknown,
  options: {
    sourceIds?: ReadonlyMap<string, string>;
    elementIds?: ReadonlyMap<string, string>;
    screen?: UiScreen;
  },
): unknown {
  const result = readDesignFoundation(value);
  if (result.status !== "supported") return structuredClone(value);
  const metadata = result.metadata;
  metadata.sourceId =
    options.sourceIds?.get(metadata.sourceId) ?? metadata.sourceId;
  metadata.applied = Object.fromEntries(
    Object.entries(metadata.applied).map(([path, binding]) => {
      const parts = pathParts(path)!;
      if (parts[0] === "ui" && options.elementIds?.has(parts[2]))
        parts[2] = options.elementIds.get(parts[2])!;
      return [
        "/" +
          parts
            .map((part) => part.replaceAll("~", "~0").replaceAll("/", "~1"))
            .join("/"),
        binding,
      ];
    }),
  );
  if (metadata.role === "board" && options.screen)
    metadata.renderHash = designFoundationRenderHash(options.screen);
  return metadata;
}
