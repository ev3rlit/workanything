import valueParser from "postcss-value-parser";
const asset =
  /^(?:\/api\/(?:assets|snapshots\/[a-zA-Z0-9-]+\/versions\/\d+\/assets)\/[a-zA-Z0-9-]+|personal-asset:[\da-f-]{36})$/;
export function cssAssetReferences(value: string): string[] {
  const refs = new Set<string>();
  valueParser(value).walk((node) => {
    if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
    const child = node.nodes[0];
    if (
      node.nodes.length === 1 &&
      child &&
      (child.type === "string" || child.type === "word") &&
      asset.test(child.value)
    )
      refs.add(child.value);
    return false;
  });
  return [...refs];
}
export function replaceCssAssetReferences(
  value: string,
  lookup: (ref: string) => string,
): string {
  const parsed = valueParser(value);
  parsed.walk((node) => {
    if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
    const child = node.nodes[0];
    if (
      node.nodes.length === 1 &&
      child &&
      (child.type === "string" || child.type === "word") &&
      (asset.test(child.value) ||
        /^bundle:assets\/[a-f0-9]{64}$/.test(child.value))
    ) {
      child.type = "string";
      (child as valueParser.StringNode).quote = '"';
      child.value = lookup(child.value);
    }
    return false;
  });
  return parsed.toString();
}
export function rewriteCssAssetReferences(
  value: string,
  replacements: ReadonlyMap<string, string>,
): string {
  return replaceCssAssetReferences(
    value,
    (ref) => replacements.get(ref) ?? ref,
  );
}
