import postcss, { type Rule } from "postcss";
import type { IdeSnapshot } from "./canvasIde";

export type IdeCssDeclaration = { id: number; property: string; value: string };
export type IdeCssRule = {
  id: string;
  fileId: string;
  path: string;
  digest: string;
  source: string;
  ruleIndex: number;
  selector: string;
  media: string[];
  line: number;
  declarations: IdeCssDeclaration[];
};
export type IdeCssSources = { rules: IdeCssRule[]; warnings: string[] };
const propertyName = /^(?:--[A-Za-z0-9_-]+|[A-Za-z-]+)$/;
function context(rule: Rule): string[] | undefined {
  const media: string[] = [];
  let parent = rule.parent;
  while (parent && parent.type !== "root") {
    if (parent.type !== "atrule" || parent.name.toLowerCase() !== "media")
      return;
    media.unshift(parent.params);
    parent = parent.parent;
  }
  return media;
}
/** Map existing source declarations; never infer or rewrite generated JS/JSX styles. */
export function ideCssSources(snapshot: IdeSnapshot): IdeCssSources {
  const rules: IdeCssRule[] = [],
    warnings: string[] = [];
  for (const file of snapshot.files) {
    if (
      file.encoding !== "utf-8" ||
      file.mediaType !== "text/css" ||
      typeof file.text !== "string"
    )
      continue;
    try {
      const root = postcss.parse(file.text, { map: false });
      let index = 0;
      root.walkRules((rule) => {
        const ruleIndex = index++,
          media = context(rule);
        if (!media || rule.selector.includes("&")) {
          warnings.push(
            `${file.path}:${rule.source?.start?.line ?? 1} 중첩·조건부 CSS는 코드에서 편집하세요.`,
          );
          return;
        }
        const declarations: IdeCssDeclaration[] = [];
        rule.nodes?.forEach((node, id) => {
          if (node.type === "decl" && propertyName.test(node.prop))
            declarations.push({
              id,
              property: node.prop,
              value: node.value + (node.important ? " !important" : ""),
            });
        });
        if (!declarations.length) return;
        if (rules.length >= 500 || rule.selector.length > 2048) {
          if (
            !warnings.includes(
              "한 실행에서 소스 규칙은 500개까지 선택할 수 있습니다.",
            )
          )
            warnings.push(
              "한 실행에서 소스 규칙은 500개까지 선택할 수 있습니다.",
            );
          return;
        }
        rules.push({
          id: `${file.id}:${ruleIndex}`,
          fileId: file.id,
          path: file.path,
          digest: file.digest,
          source: file.text!,
          ruleIndex,
          selector: rule.selector,
          media,
          line: rule.source?.start?.line ?? 1,
          declarations,
        });
      });
    } catch (failure) {
      warnings.push(
        `${file.path}: ${failure instanceof Error ? failure.message : "CSS 원문을 해석할 수 없습니다."}`,
      );
    }
  }
  return { rules, warnings: [...new Set(warnings)].slice(0, 30) };
}
/** Prepare one declaration change against exact captured bytes. Applying is a separate CAS. */
export function ideCssDeclarationEdit(
  rule: IdeCssRule,
  declarationId: number,
  value: string,
  currentSource: string,
): string {
  if (currentSource !== rule.source)
    throw Error(
      "CSS 원문이 변경되었습니다. 새 실행에서 요소를 다시 선택하세요. 기존 입력은 보존했습니다.",
    );
  if (value.length > 16384) throw Error("CSS 속성 값은 최대 16Ki 문자입니다.");
  const root = postcss.parse(currentSource, { map: false });
  let index = 0,
    target: Rule | undefined;
  root.walkRules((node) => {
    if (index++ === rule.ruleIndex) target = node;
  });
  const node = target?.nodes?.[declarationId];
  if (
    !target ||
    target.selector !== rule.selector ||
    node?.type !== "decl" ||
    !propertyName.test(node.prop) ||
    !rule.declarations.some(
      (candidate) =>
        candidate.id === declarationId && candidate.property === node.prop,
    )
  )
    throw Error("선택한 소스 선언의 위치를 확인할 수 없습니다.");
  const parsed = postcss.parse(`wa-selector{${node.prop}:${value}}`, {
    map: false,
  });
  const parsedRule = parsed.nodes[0],
    next = parsedRule?.type === "rule" ? parsedRule.nodes?.[0] : undefined;
  if (
    parsed.nodes.length !== 1 ||
    parsedRule?.type !== "rule" ||
    parsedRule.nodes?.length !== 1 ||
    next?.type !== "decl" ||
    next.prop !== node.prop
  )
    throw Error(
      "하나의 CSS 속성 값만 입력하세요. 다른 선언이나 규칙을 추가하지 않았습니다.",
    );
  node.value = next.value;
  node.important = next.important;
  const output = root.toString();
  return currentSource.startsWith("\ufeff") && !output.startsWith("\ufeff")
    ? "\ufeff" + output
    : output;
}

/** Small read-only payload to the sandbox. Source text and app credentials stay in the parent. */
export function ideCssPickRules(sources: IdeCssSources) {
  return sources.rules.map(({ id, path, selector, media, declarations }) => ({
    id,
    path,
    selector,
    media,
    properties: declarations.map((declaration) => declaration.property),
  }));
}
