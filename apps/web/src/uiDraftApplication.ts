import type { CanvasObject } from "./document";
import { remapUiDesignRuleAssets } from "./uiDesignAssets";
import {
  readDesignFoundation,
  remapDesignFoundation,
} from "./designFoundationMetadata";
import {
  createUiScreen,
  readScreen,
  screenData,
  validateScreen,
  type UiScreen,
} from "./progressiveUi";
import {
  requireSupportedUiDesignContext,
  uiDesignRuleSha256,
} from "./uiDesignContext";
import {
  uiGenerationScreenHash,
  uiGenerationSourceScreen,
  type UiGenerationRequestSnapshot,
} from "./uiGenerationContext";

const stable = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, item]) => [key, stable(item)]),
        )
      : value;
export const sameUiContext = (a: unknown, b: unknown) =>
  JSON.stringify(stable(a)) === JSON.stringify(stable(b));
/** An unchanged inherited rule version is not a request to overwrite a peer's adoption. */
export function uiDraftDesignContextProposal(
  request?: UiGenerationRequestSnapshot,
) {
  if (request?.proposedDesignContext !== undefined)
    return request.proposedDesignContext;
  const inherited = request?.source?.designContext;
  return inherited !== undefined &&
    !sameUiContext(inherited, request?.base.designContext)
    ? inherited
    : undefined;
}
const matchesHash = (text: string, expected: string) => {
  try {
    return uiDesignRuleSha256(text) === expected;
  } catch {
    return false;
  }
};

/** Compare only selected context. Unrelated canvas edits do not silently rebase a request. */
export function uiRequestContextProblems(
  request: UiGenerationRequestSnapshot,
  objects: readonly CanvasObject[],
  canvasId: string,
  objectId: string,
  options: {
    compareScreen?: boolean;
    compareContext?: boolean;
    sourceScreen?: UiScreen;
  } = {},
): string[] {
  const problems: string[] = [];
  if (
    request.target.canvasId !== canvasId ||
    request.target.objectId !== objectId
  )
    return ["요청의 문서·대상이 현재 작업과 다릅니다."];
  const target = objects.find((o) => o.id === objectId),
    screen = target && readScreen(target);
  if (!screen) return ["요청의 대상 화면이 삭제되었거나 복구가 필요합니다."];
  if (
    options.compareScreen !== false &&
    uiGenerationScreenHash(screen) !== request.base.screenSha256
  )
    problems.push("기준 화면의 구조·문구·스타일·연결이 변경되었습니다.");
  if (
    options.compareContext !== false &&
    !sameUiContext(target!.data.designContext, request.base.designContext)
  )
    problems.push("화면에 채택한 디자인 규칙 버전이 변경되었습니다.");
  for (const [id, rule] of Object.entries(
    request.proposedDesignContext?.rules ?? {},
  )) {
    const source = objects.find((o) => o.id === id);
    if (
      !source ||
      source.kind !== "markdown" ||
      !matchesHash(source.text, rule.sha256)
    )
      problems.push(`디자인 규칙 원문이 변경되거나 삭제되었습니다: ${id}`);
  }
  for (const reference of Object.values(request.references)) {
    const imageSource = request.source
      ? (options.sourceScreen ?? request.source.screen)
      : screen;
    const savedSource = request.source?.screen ?? request.base.screen;
    if (
      reference.included &&
      reference.kind === "image" &&
      reference.imageId &&
      !sameUiContext(
        imageSource.images?.[reference.imageId],
        savedSource.images?.[reference.imageId],
      )
    )
      problems.push(
        `참조 이미지가 변경되거나 삭제되었습니다: ${reference.name}`,
      );
    if (!reference.included || reference.kind !== "markdown") continue;
    const source = objects.find((o) => o.id === reference.objectId);
    if (
      !source ||
      source.kind !== "markdown" ||
      !matchesHash(source.text, reference.sha256) ||
      source.title !== reference.name
    )
      problems.push(`참조 문서가 변경되거나 삭제되었습니다: ${reference.name}`);
  }
  return problems;
}

/** Flow links remain read-only during generation; explicit manual edits retain provenance. */
export function uiDraftCandidate(
  candidate: UiScreen,
  request?: UiGenerationRequestSnapshot,
  options: { manualInteractions?: boolean; allowScopedCopy?: boolean } = {},
): UiScreen {
  const next = structuredClone(candidate);
  const source = request && uiGenerationSourceScreen(request);
  if (request && !options.manualInteractions)
    next.interactions = {
      ...structuredClone(source!.interactions),
      ...next.interactions,
    };
  const errors = validateScreen(next);
  if (errors.length)
    throw Error(
      `초안을 적용할 수 없습니다. 기존 연결의 출발 요소도 유지하세요: ${errors.join("\n")}`,
    );
  return next;
}

/** Only schema-defined identities change; literal text and named input aliases stay intact. */
export function remapUiScreenIdentities(
  original: UiScreen,
  newScreenId: string,
  screenIdMapping: ReadonlyMap<string, string> = new Map(),
  nextId: () => string = () => crypto.randomUUID(),
  context: {
    elementIds?: ReadonlyMap<string, string>;
    mockStateIds?: ReadonlyMap<string, string>;
    namedInputAliases?: ReadonlySet<string>;
  } = {},
): UiScreen {
  const originalErrors = validateScreen(original);
  if (originalErrors.length) throw Error(originalErrors.join("\n"));
  const elements =
    context.elementIds ??
    new Map(Object.keys(original.ui.elements).map((key) => [key, nextId()]));
  const images = new Map(
    Object.keys(original.images ?? {}).map((key) => [key, nextId()]),
  );
  const inputAliases =
    context.namedInputAliases ??
    new Set(
      Object.values(original.ui.elements)
        .filter((element) =>
          ["Input", "Textarea", "Select", "Checkbox"].includes(element.type),
        )
        .flatMap((element) =>
          typeof element.props.name === "string" ? [element.props.name] : [],
        ),
    );
  const screen = structuredClone(original);
  screen.screenId = newScreenId;
  screen.ui = {
    root: elements.get(original.ui.root)!,
    elements: Object.fromEntries(
      Object.entries(original.ui.elements).map(([key, value]) => {
        const element = structuredClone(value);
        element.children = element.children.map((child) =>
          elements.get(child)!,
        );
        if (
          element.type === "Image" &&
          typeof element.props.assetId === "string"
        )
          element.props.assetId = images.get(element.props.assetId)!;
        return [elements.get(key)!, element];
      }),
    ),
  };
  if (screen.images)
    screen.images = Object.fromEntries(
      Object.entries(screen.images).map(([key, value]) => [
        images.get(key)!,
        value,
      ]),
    );
  screen.interactions = Object.fromEntries(
    Object.values(original.interactions).map((value) => {
      const interaction = structuredClone(value),
        newId = nextId();
      interaction.id = newId;
      interaction.elementId = elements.get(interaction.elementId)!;
      const action = interaction.action;
      if (action.type === "navigate" || action.type === "openOverlay")
        action.screenId =
          action.screenId === original.screenId
            ? newScreenId
            : (screenIdMapping.get(action.screenId) ?? action.screenId);
      if (action.type === "setMockState" && !inputAliases.has(action.key)) {
        const mapping = context.mockStateIds ?? elements;
        action.key = mapping.get(action.key) ?? action.key;
      }
      return [newId, interaction];
    }),
  );
  const errors = validateScreen(screen);
  if (errors.length) throw Error(errors.join("\n"));
  return screen;
}

/** A new copy gets new scoped identities; text and external reference IDs are never guessed/replaced. */
export function copyUiDraftObject(
  source: CanvasObject,
  candidate: UiScreen,
  designContext: unknown,
  z: number,
  nextId: () => string = () => crypto.randomUUID(),
): CanvasObject {
  const metadata = requireSupportedUiDesignContext(designContext);
  const id = nextId();
  const original = uiDraftCandidate(candidate);
  const elements = new Map(
    Object.keys(original.ui.elements).map((key) => [key, nextId()]),
  );
  const screen = remapUiScreenIdentities(original, id, undefined, nextId, {
    elementIds: elements,
  });
  screen.start = false;
  const foundation = readDesignFoundation(source.data.designFoundation);
  let foundationData: unknown;
  if (foundation.status === "unsupported")
    foundationData = structuredClone(foundation.raw);
  if (
    foundation.status === "supported" &&
    foundation.metadata.role === "mockup"
  ) {
    foundation.metadata.applied = Object.fromEntries(
      Object.entries(foundation.metadata.applied).filter(([path]) => {
        let value: unknown = original;
        for (const part of path
          .slice(1)
          .split("/")
          .map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))) {
          if (
            !value ||
            typeof value !== "object" ||
            !Object.hasOwn(value, part)
          )
            return false;
          value = (value as Record<string, unknown>)[part];
        }
        return true;
      }),
    );
    foundationData = remapDesignFoundation(foundation.metadata, {
      elementIds: elements,
    });
  }
  const ruleData = remapUiDesignRuleAssets(
    {
      ...(metadata ? { designContext: metadata } : {}),
      ...(source.data.designRuleAssets !== undefined
        ? { designRuleAssets: source.data.designRuleAssets }
        : {}),
    },
    (ref) => ref,
  );
  return {
    ...createUiScreen(id),
    title: `${Array.from(source.title || "UI 화면")
      .slice(0, 1000)
      .join("")} · 새 시안`,
    x: source.x + source.width + 48,
    y: source.y,
    width: source.width,
    height: source.height,
    z,
    data: {
      ...screenData(screen),
      ...(metadata ? { designContext: metadata } : {}),
      ...(foundationData ? { designFoundation: foundationData } : {}),
      ...(ruleData.designRuleAssets !== undefined
        ? { designRuleAssets: ruleData.designRuleAssets }
        : {}),
    },
  };
}
