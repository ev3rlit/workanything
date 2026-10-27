import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
import {
  buildUiGenerationRequest,
  serializeUiGenerationPrompt,
} from "./uiGenerationContext";
import {
  importedUiDraft,
  exportedUiReviewedRequest,
} from "./uiExternalGeneration";
import { assessUiScopedChange, createUiScopedChange } from "./uiScopedChanges";
import { uiDraftCandidate } from "./uiDraftApplication";

function review() {
  const object = createUiScreen("screen");
  const request = buildUiGenerationRequest({
    requestId: "reviewed-request",
    createdAt: "2026-10-25T00:00:00.000Z",
    objects: [object],
    target: {
      canvasId: "canvas",
      objectId: object.id,
      scope: "text",
      elementIds: ["title"],
    },
    revision: "old-revision",
    brief: { prompt: "제목만 바꿔 주세요" },
    connection: { source: "file", capability: "final-only" },
    resultCount: 2,
  });
  return {
    request,
    prompts: [1, 2].map(
      (index) => serializeUiGenerationPrompt(request, index).prompt,
    ),
    reviewedAt: request.createdAt,
  };
}
const output = JSON.stringify({
  patches: [
    {
      op: "replace",
      path: "/elements/title/props/text",
      value: "외부에서 만든 제목",
    },
  ],
});
describe("external result binding", () => {
  it("refines manual D against its own scope while accumulating adoption against A and preserving unrelated C", () => {
    const original = createUiScreen("screen"),
      a = readScreen(original)!;
    a.interactions.old = {
      id: "old",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    original.data.progressiveUi = {
      ...(original.data.progressiveUi as object),
      interactions: a.interactions,
    };
    const parent = buildUiGenerationRequest({
      requestId: "parent",
      createdAt: "2026-10-25T00:00:00Z",
      objects: [original],
      target: { canvasId: "canvas", objectId: "screen", scope: "screen" },
      revision: "revision-A",
      brief: { prompt: "첫 요청" },
      connection: { source: "file", capability: "final-only" },
    });
    const d = structuredClone(a);
    d.ui.elements.title.props.text = "수동으로 수정한 문화센터";
    d.start = true;
    d.interactions = {};
    const request = buildUiGenerationRequest({
      requestId: "refine",
      createdAt: parent.createdAt,
      objects: [original],
      target: {
        canvasId: "canvas",
        objectId: "screen",
        scope: "layout",
        elementIds: ["layout"],
      },
      revision: "current-C",
      brief: { prompt: "여백만 넓혀 주세요" },
      connection: { source: "file", capability: "final-only" },
      draftSource: {
        runId: "manual-D",
        screen: d,
        base: parent.base,
        applyAsCopy: true,
      },
    });
    const draft = importedUiDraft(
      {
        request,
        prompts: [serializeUiGenerationPrompt(request).prompt],
        reviewedAt: request.createdAt,
      },
      JSON.stringify({
        patches: [
          { op: "replace", path: "/elements/layout/props/gap", value: 32 },
        ],
      }),
      "refined.json",
      1,
    );
    expect(draft.status).toBe("ready");
    expect(draft.screen.ui.elements.title.props.text).toBe(
      d.ui.elements.title.props.text,
    );
    expect(draft.screen.ui.elements.layout.props.gap).toBe(32);
    expect(JSON.parse(draft.baseScreen)).toEqual(a);
    expect(draft.baseRevision).toBe("revision-A");
    const candidate = uiDraftCandidate(draft.screen, request);
    expect(candidate.interactions).toEqual({});
    expect(candidate.start).toBe(true);
    expect(
      uiDraftCandidate({ ...draft.screen, start: false }, request).start,
    ).toBe(false);
    const { change, violations } = createUiScopedChange(a, candidate, {
      requestId: request.requestId,
      objectId: "screen",
      scope: "accumulated",
      elementIds: [],
    });
    expect(violations).toEqual([]);
    const c = structuredClone(a);
    c.ui.elements.description.props.text = "동료가 수정한 설명";
    const assessment = assessUiScopedChange(c, change);
    expect(assessment.conflicts).toEqual([]);
    expect(assessment.screen!.ui.elements.description.props.text).toBe(
      "동료가 수정한 설명",
    );
    expect(assessment.screen!.ui.elements.title.props.text).toBe(
      d.ui.elements.title.props.text,
    );
    expect(assessment.screen!.ui.elements.layout.props.gap).toBe(32);
    expect(parent.base.screen).toEqual(a);
  });
  it("keeps the reviewed baseline after current edits and exposes the original field conflict", () => {
    const saved = review(),
      draft = importedUiDraft(saved, output, "result.json", 2);
    const current = readScreen(createUiScreen("screen"))!;
    current.ui.elements.title.props.text = "동료가 고친 제목";
    expect(draft.status).toBe("ready");
    expect(draft.baseRevision).toBe("old-revision");
    expect(draft.variantIndex).toBe(2);
    expect(draft.requestPrompt).toBe(saved.prompts[1]);
    const { change } = createUiScopedChange(
      JSON.parse(draft.baseScreen),
      draft.screen,
      {
        requestId: saved.request.requestId,
        objectId: "screen",
        scope: "text",
        elementIds: ["title"],
      },
    );
    expect(
      assessUiScopedChange(current, change).conflicts.some(
        (value) => value.path === "/ui/elements/title/props/text",
      ),
    ).toBe(true);
    expect(current.ui.elements.title.props.text).toBe("동료가 고친 제목");
  });
  it("checks an optional result envelope and exports only the exact reviewed public prompts", () => {
    const saved = review();
    const envelope = {
      format: "workanything.ui-generation-result.v1",
      requestId: saved.request.requestId,
      variantIndex: 2,
      output: JSON.parse(output),
    };
    const raw = JSON.stringify(envelope);
    expect(importedUiDraft(saved, raw, "result.json", 2).rawOutput?.text).toBe(
      raw,
    );
    expect(() => importedUiDraft(saved, raw, "result.json", 1)).toThrow(
      "요청 ID",
    );
    expect(() =>
      importedUiDraft(
        saved,
        JSON.stringify({ ...envelope, requestId: "other" }),
        "result.json",
        2,
      ),
    ).toThrow("요청 ID");
    const exported = exportedUiReviewedRequest(saved);
    expect(exported.prompts.map((value) => value.prompt)).toEqual(
      saved.prompts,
    );
    expect(exported.outputFormat).toBe("ui-scoped-patches");
    expect(exported).not.toHaveProperty("request");
    expect(exported).not.toHaveProperty("base");
  });
});
