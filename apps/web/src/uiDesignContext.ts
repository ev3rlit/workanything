import { digest } from "lib0/hash/sha256";
import type { CanvasObject } from "./document";
import { validateUiDesignRuleAssets } from "./uiDesignAssets";
import { validateDesignFoundation } from "./designFoundationMetadata";

export const UI_DESIGN_CONTEXT_FORMAT = "workanything.ui-design-context.v1";
export const UI_DESIGN_RULE_LIMITS = {
  count: 8,
  bytes: 65_536,
  totalBytes: 262_144,
} as const;
export interface UiDesignContextV1 {
  format: typeof UI_DESIGN_CONTEXT_FORMAT;
  rules: Record<
    string,
    { sourceRevision: string | null; sha256: string; text: string }
  >;
}
export type UiDesignContextRead =
  | { status: "absent" }
  | { status: "supported"; context: UiDesignContextV1 }
  | { status: "unsupported"; format: string; raw: unknown }
  | { status: "invalid"; errors: string[]; raw: unknown };

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const utf8 = (value: string) => decoder.decode(encoder.encode(value)) === value;
const controls = /[\u0000-\u001f\u007f]/;
const validId = (value: string) =>
  !!value &&
  encoder.encode(value).length <= 128 &&
  !["__proto__", "prototype", "constructor"].includes(value) &&
  !controls.test(value) &&
  utf8(value);
export function uiDesignRuleSha256(text: string): string {
  if (!utf8(text))
    throw Error(
      "디자인 규칙에 올바르지 않은 UTF-8 문자가 있습니다. 원문을 먼저 복구하세요.",
    );
  return [...digest(encoder.encode(text))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Undefined means absent. Unknown versions are opaque storage/export data, never executable rules. */
export function validateUiDesignContext(value: unknown): string[] {
  if (value === undefined) return [];
  if (
    !record(value) ||
    typeof value.format !== "string" ||
    !value.format ||
    encoder.encode(value.format).length > 128 ||
    controls.test(value.format) ||
    !utf8(value.format)
  )
    return ["디자인 규칙 참조의 format을 확인하세요. 원문은 보존했습니다."];
  try {
    if (encoder.encode(JSON.stringify(value)).length > 1_000_000)
      return ["디자인 규칙 참조가 오브젝트 데이터 한도를 넘었습니다."];
  } catch {
    return ["디자인 규칙 참조는 JSON으로 보존할 수 있어야 합니다."];
  }
  if (value.format !== UI_DESIGN_CONTEXT_FORMAT) return [];
  const errors: string[] = [];
  if (Object.keys(value).some((key) => !["format", "rules"].includes(key)))
    errors.push("디자인 규칙 참조에 알 수 없는 필드가 있습니다.");
  if (!record(value.rules))
    return [...errors, "디자인 규칙의 ID map이 필요합니다."];
  if (Object.keys(value.rules).length > UI_DESIGN_RULE_LIMITS.count)
    errors.push("디자인 규칙은 최대 8개입니다.");
  let total = 0;
  for (const [id, rule] of Object.entries(value.rules)) {
    if (!validId(id)) errors.push("디자인 규칙 문서 ID를 확인하세요.");
    if (
      !record(rule) ||
      Object.keys(rule).length !== 3 ||
      Object.keys(rule).some(
        (key) => !["sourceRevision", "sha256", "text"].includes(key),
      )
    ) {
      errors.push("디자인 규칙 snapshot의 필드 형식을 확인하세요.");
      continue;
    }
    if (
      rule.sourceRevision !== null &&
      (typeof rule.sourceRevision !== "string" ||
        !rule.sourceRevision ||
        encoder.encode(rule.sourceRevision).length > 1024 ||
        controls.test(rule.sourceRevision) ||
        !utf8(rule.sourceRevision))
    )
      errors.push(
        "디자인 규칙 revision은 null 또는 1024바이트 이내의 비어 있지 않은 문자열이어야 합니다.",
      );
    if (typeof rule.text !== "string" || !utf8(rule.text)) {
      errors.push("디자인 규칙 원문은 올바른 UTF-8 텍스트여야 합니다.");
      continue;
    }
    const length = encoder.encode(rule.text).length;
    total += length;
    if (length > UI_DESIGN_RULE_LIMITS.bytes)
      errors.push("디자인 규칙은 문서당 65536바이트 이내여야 합니다.");
    if (
      typeof rule.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(rule.sha256) ||
      rule.sha256 !== uiDesignRuleSha256(rule.text)
    )
      errors.push("디자인 규칙 원문과 SHA-256이 일치하지 않습니다.");
  }
  if (total > UI_DESIGN_RULE_LIMITS.totalBytes)
    errors.push("디자인 규칙 원문 합계는 262144바이트 이내여야 합니다.");
  return errors;
}
export function isSupportedUiDesignContext(
  value: unknown,
): value is UiDesignContextV1 {
  return (
    record(value) &&
    value.format === UI_DESIGN_CONTEXT_FORMAT &&
    validateUiDesignContext(value).length === 0
  );
}
export function readUiDesignContext(value: unknown): UiDesignContextRead {
  if (value === undefined) return { status: "absent" };
  const errors = validateUiDesignContext(value);
  if (errors.length) return { status: "invalid", errors, raw: value };
  if (record(value) && value.format === UI_DESIGN_CONTEXT_FORMAT)
    return {
      status: "supported",
      context: structuredClone(value) as unknown as UiDesignContextV1,
    };
  return {
    status: "unsupported",
    format: (value as { format: string }).format,
    raw: value,
  };
}
/** Generation/adoption must call this, whereas storage may preserve opaque versions. */
export function requireSupportedUiDesignContext(
  value: unknown,
): UiDesignContextV1 | undefined {
  const result = readUiDesignContext(value);
  if (result.status === "absent") return undefined;
  if (result.status === "supported") return result.context;
  if (result.status === "invalid") throw Error(result.errors.join("\n"));
  throw Error(
    `지원하지 않는 디자인 규칙 버전입니다: ${result.format}. 원문을 내려받아 보존한 뒤 호환 버전을 검토하세요.`,
  );
}
export function validateObjectUiDesignContext(
  object: Pick<CanvasObject, "kind" | "data">,
): string[] {
  if (object.kind !== "ui-screen") return [];
  const errors = [
    ...validateUiDesignContext(object.data.designContext),
    ...validateUiDesignRuleAssets(object.data.designRuleAssets),
    ...validateDesignFoundation(object.data.designFoundation),
  ];
  try {
    if (encoder.encode(JSON.stringify(object.data)).length > 1_000_000)
      errors.push(
        "화면과 디자인 규칙을 합친 오브젝트 데이터가 1000000바이트 한도를 넘었습니다.",
      );
  } catch {
    errors.push("오브젝트 데이터는 JSON으로 보존할 수 있어야 합니다.");
  }
  return errors;
}
