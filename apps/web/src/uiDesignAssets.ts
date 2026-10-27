import { markdownLanguage } from "@codemirror/lang-markdown";
import { decodeString } from "micromark-util-decode-string";
import { normalizeIdentifier } from "micromark-util-normalize-identifier";
import { requireSupportedUiDesignContext } from "./uiDesignContext";

/** A location overlay. Rule text, its digest and original destination stay immutable. */
export const UI_DESIGN_ASSETS_FORMAT = "workanything.ui-design-rule-assets.v1";
export interface UiDesignRuleAssetsV1 {
  format: typeof UI_DESIGN_ASSETS_FORMAT;
  aliases: Record<string, string>;
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const encoder = new TextEncoder();
export const isUiDesignStoredAsset = (v: string): boolean =>
  encoder.encode(v).length <= 512 &&
  /^(?:personal-asset:[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}|\/api\/assets\/[\w-]+|\/api\/snapshots\/[\w-]+\/versions\/\d+\/assets\/[\w-]+|bundle:assets\/[\da-f]{64})$/.test(
    v,
  );

/** Future versions are opaque storage/export data; transfers cannot interpret them. */
export function validateUiDesignRuleAssets(value: unknown): string[] {
  if (value === undefined) return [];
  if (
    !record(value) ||
    typeof value.format !== "string" ||
    !value.format ||
    encoder.encode(value.format).length > 128 ||
    /[\u0000-\u001f\u007f]/.test(value.format)
  )
    return ["규칙 첨부 위치의 format을 확인하세요."];
  if (value.format !== UI_DESIGN_ASSETS_FORMAT) return [];
  if (
    Object.keys(value).some((k) => !["format", "aliases"].includes(k)) ||
    !record(value.aliases) ||
    Object.keys(value.aliases).length > 256
  )
    return ["규칙 첨부 위치는 최대 256개인 aliases map이어야 합니다."];
  return Object.entries(value.aliases).some(
    ([source, target]) =>
      !isUiDesignStoredAsset(source) ||
      typeof target !== "string" ||
      !isUiDesignStoredAsset(target),
  )
    ? ["규칙 첨부의 원래 주소와 현재 저장 주소를 확인하세요."]
    : [];
}
function aliasesOf(data: Record<string, unknown>): Record<string, string> {
  const value = data.designRuleAssets;
  const errors = validateUiDesignRuleAssets(value);
  if (errors.length) throw Error(errors.join("\n"));
  if (value === undefined) return {};
  if ((value as UiDesignRuleAssetsV1).format !== UI_DESIGN_ASSETS_FORMAT)
    throw Error(
      "지원하지 않는 규칙 첨부 위치 버전입니다. 원문을 보존하고 호환 버전에서 내보내세요.",
    );
  return { ...(value as UiDesignRuleAssetsV1).aliases };
}
export function requireSupportedUiDesignRuleAssets(
  value: unknown,
): UiDesignRuleAssetsV1 | undefined {
  if (value === undefined) return undefined;
  const aliases = aliasesOf({ designRuleAssets: value });
  return { format: UI_DESIGN_ASSETS_FORMAT, aliases };
}
/** Parse only Markdown images, including reference images; code/examples and links are literal. */
export function uiDesignMarkdownImages(text: string): Set<string> {
  const tree = markdownLanguage.parser.parse(text);
  const definitions = new Map<string, string>();
  tree.iterate({
    enter(ref) {
      if (ref.name !== "LinkReference") return;
      const label = ref.node.getChild("LinkLabel"),
        url = ref.node.getChild("URL");
      if (label && url) {
        const key = normalizeIdentifier(
          text.slice(label.from + 1, label.to - 1),
        );
        if (!definitions.has(key))
          definitions.set(key, text.slice(url.from, url.to));
      }
      return false;
    },
  });
  const refs = new Set<string>();
  tree.iterate({
    enter(ref) {
      if (ref.name !== "Image") return;
      const node = ref.node,
        url = node.getChild("URL"),
        label = node.getChild("LinkLabel");
      const children = [];
      for (let child = node.firstChild; child; child = child.nextSibling)
        children.push(child);
      const first = children[0],
        close = children.find(
          (c) => c.name === "LinkMark" && text.slice(c.from, c.to) === "]",
        );
      const identifier = label
        ? text.slice(label.from + 1, label.to - 1)
        : first && close
          ? text.slice(first.to, close.from)
          : "";
      const raw = url
        ? text.slice(url.from, url.to)
        : definitions.get(normalizeIdentifier(identifier));
      if (raw !== undefined) {
        const source = decodeString(raw.replace(/^<([^<>]*)>$/, "$1"));
        if (isUiDesignStoredAsset(source)) refs.add(source);
      }
      return false;
    },
  });
  return refs;
}
function prepared(data: Record<string, unknown>): Record<string, string> {
  const aliases = aliasesOf(data);
  const context = requireSupportedUiDesignContext(data.designContext);
  for (const rule of Object.values(context?.rules ?? {}))
    for (const ref of uiDesignMarkdownImages(rule.text)) aliases[ref] ??= ref;
  if (Object.keys(aliases).length > 256)
    throw Error("규칙 첨부는 최대 256개입니다. 규칙을 나누어 내보내세요.");
  return aliases;
}
export function uiDesignRuleAssetReferences(
  data: Record<string, unknown>,
): Set<string> {
  return new Set(Object.values(prepared(data)));
}
export function remapUiDesignRuleAssets(
  data: Record<string, unknown>,
  lookup: (ref: string) => string,
): Record<string, unknown> {
  const aliases = prepared(data);
  if (!Object.keys(aliases).length && data.designRuleAssets === undefined)
    return structuredClone(data);
  const next = {
    ...structuredClone(data),
    designRuleAssets: {
      format: UI_DESIGN_ASSETS_FORMAT,
      aliases: Object.fromEntries(
        Object.entries(aliases).map(([source, current]) => [
          source,
          lookup(current),
        ]),
      ),
    },
  };
  const errors = validateUiDesignRuleAssets(next.designRuleAssets);
  if (errors.length) throw Error(errors.join("\n"));
  return next;
}
/** Display resolution is opt-in for the owning historical rule, never ordinary Markdown. */
export function resolveUiDesignRuleAsset(
  data: Record<string, unknown>,
  source: string,
): string {
  try {
    return aliasesOf(data)[source] ?? source;
  } catch {
    return source;
  }
}
