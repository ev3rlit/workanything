import { UiStreamRun, type UiStreamOptions } from "./progressiveStream";
import { UI_CATALOG } from "./progressiveUi";
import { createUiScopedChange } from "./uiScopedChanges";
import {
  validateUiGenerationRequestSnapshot,
  uiGenerationSourceScreen,
  type UiGenerationRequestSnapshot,
} from "./uiGenerationContext";
import type { UiDraft, UiReviewedRequest } from "./progressiveSession";

export function uiGenerationRunOptions(
  request: UiGenerationRequestSnapshot,
): UiStreamOptions {
  const source = uiGenerationSourceScreen(request);
  return {
    initialUi:
      !!request.source ||
      !["screen", "new-screen"].includes(request.target.scope),
    allowScreenMetadata: source.catalog.version === UI_CATALOG.version,
    validateComplete: (candidate) =>
      createUiScopedChange(source, candidate, {
        requestId: request.requestId,
        objectId: request.target.objectId,
        scope:
          request.target.scope === "new-screen"
            ? "screen"
            : request.target.scope,
        elementIds: request.target.elementIds,
      }).violations,
  };
}

export function exportedUiReviewedRequest(review: UiReviewedRequest) {
  const outputFormat =
    !review.request.source &&
    ["screen", "new-screen"].includes(review.request.target.scope)
      ? "ui-spec"
      : "ui-scoped-patches";
  const prompts = review.prompts.map((prompt, index) => ({
    prompt,
    bytes: new TextEncoder().encode(prompt).length,
    outputFormat,
    requestId: review.request.requestId,
    variantIndex: index + 1,
  }));
  return {
    format: "workanything.ui-generation-export.v1",
    ...prompts[0],
    prompts,
  };
}

/** The reviewed baseline is authoritative even when the current document has changed. */
export function importedUiDraft(
  review: UiReviewedRequest,
  raw: string,
  fileName: string,
  variantIndex: number,
): UiDraft {
  const request = validateUiGenerationRequestSnapshot(review.request);
  if (
    request.connection.source !== "file" ||
    request.connection.capability !== "final-only"
  )
    throw Error("외부 도구용으로 검토한 요청을 먼저 선택하세요.");
  if (
    !Number.isSafeInteger(variantIndex) ||
    variantIndex < 1 ||
    variantIndex > request.resultCount ||
    review.prompts.length !== request.resultCount
  )
    throw Error("이 파일에 해당하는 검토 요청과 시안 순서를 선택하세요.");
  if (new TextEncoder().encode(raw).length > 900_000)
    throw Error(
      "외부 결과는 900000 UTF-8 바이트 이내로 가져오세요. 원본 파일은 변경하지 않았습니다.",
    );
  let output = raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    /* Receiver preserves its bounded JSON fence support. */
  }
  if (
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    typeof (parsed as Record<string, unknown>).format === "string" &&
    String((parsed as Record<string, unknown>).format).startsWith(
      "workanything.ui-generation-result.",
    )
  ) {
    const result = parsed as Record<string, unknown>;
    if (
      result.format !== "workanything.ui-generation-result.v1" ||
      Object.keys(result).some(
        (key) =>
          !["format", "requestId", "variantIndex", "output"].includes(key),
      ) ||
      result.requestId !== request.requestId ||
      result.variantIndex !== variantIndex ||
      !result.output ||
      (typeof result.output !== "string" &&
        (typeof result.output !== "object" || Array.isArray(result.output)))
    )
      throw Error(
        "출력의 요청 ID·시안 순서·버전이 선택한 요청과 다릅니다. 원본 파일을 보존하고 해당 요청을 선택하세요.",
      );
    output =
      typeof result.output === "string"
        ? result.output
        : JSON.stringify(result.output);
  }
  const run = new UiStreamRun(
    crypto.randomUUID(),
    uiGenerationSourceScreen(request),
    "final-only",
    uiGenerationRunOptions(request),
  );
  run.receive({ runId: run.runId, seq: 1, text: output, done: true });
  return {
    runId: run.runId,
    baseRevision: request.base.revision ?? "",
    baseScreen: JSON.stringify(request.base.screen),
    request,
    requestPrompt: review.prompts[variantIndex - 1],
    variantIndex,
    screen: run.screen,
    source: "file",
    capability: "final-only",
    status: run.status,
    errors: [...run.errors],
    events: [...run.events],
    rawOutput: {
      text: raw,
      fileName: Array.from(fileName).slice(0, 255).join(""),
    },
  };
}
