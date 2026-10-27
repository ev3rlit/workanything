import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen, screenData } from "./progressiveUi";
import { buildUiGenerationRequest } from "./uiGenerationContext";
import {
  copyUiDraftObject,
  uiDraftCandidate,
  uiRequestContextProblems,
  uiDraftDesignContextProposal,
} from "./uiDraftApplication";

const fixture = () => {
  const object = createUiScreen("original");
  const screen = readScreen(object)!;
  screen.interactions.go = {
    id: "go",
    elementId: "button",
    event: "press",
    action: { type: "navigate", screenId: "original" },
  };
  object.data = { ...screenData(screen), review: { author: "not-to-copy" } };
  const request = buildUiGenerationRequest({
    requestId: "request",
    createdAt: "2026-10-25T00:00:00Z",
    objects: [object],
    target: { canvasId: "canvas", objectId: object.id, scope: "screen" },
    revision: "1",
    brief: { prompt: "제목 바꾸기" },
    connection: { source: "file", capability: "final-only" },
  });
  return { object, screen, request };
};
describe("reviewed UI draft application boundaries", () => {
  it("does not turn an unchanged inherited rule version into an overwrite of a peer adoption", () => {
    const { request, screen } = fixture();
    const context = {
      format: "workanything.ui-design-context.v1" as const,
      rules: {},
    };
    const refined = {
      ...request,
      base: { ...request.base, designContext: context },
      source: {
        kind: "draft" as const,
        runId: "parent",
        screen,
        screenSha256: request.base.screenSha256,
        designContext: context,
      },
    };
    expect(uiDraftDesignContextProposal(refined)).toBeUndefined();
    expect(
      uiDraftDesignContextProposal({
        ...refined,
        proposedDesignContext: context,
      }),
    ).toEqual(context);
    expect(
      uiDraftDesignContextProposal({
        ...refined,
        base: { ...request.base, designContext: undefined },
      }),
    ).toEqual(context);
  });
  it("retains original connections and refuses generated deletion of their source", () => {
    const { screen, request } = fixture();
    const candidate = structuredClone(screen);
    candidate.interactions = {};
    expect(uiDraftCandidate(candidate, request).interactions).toEqual(
      screen.interactions,
    );
    const copyRequest = {
      ...request,
      target: { ...request.target, scope: "new-screen" as const },
    };
    expect(uiDraftCandidate(candidate, copyRequest).interactions).toEqual(
      screen.interactions,
    );
    delete candidate.ui.elements.button;
    candidate.ui.elements.layout.children =
      candidate.ui.elements.layout.children.filter((id) => id !== "button");
    expect(() => uiDraftCandidate(candidate, request)).toThrow("출발 요소");
    expect(() => uiDraftCandidate(candidate, copyRequest)).toThrow("출발 요소");
    expect(
      uiDraftCandidate(candidate, request, { manualInteractions: true })
        .interactions,
    ).toEqual({});
  });
  it("new copy remaps every internal ID and self link without copying server review data", () => {
    const { object, screen } = fixture();
    let i = 0;
    const copied = copyUiDraftObject(
      object,
      screen,
      undefined,
      9,
      () => `fresh-${++i}`,
    );
    const next = readScreen(copied)!;
    expect(next.screenId).toBe(copied.id);
    expect(next.ui.root).not.toBe(screen.ui.root);
    expect(
      Object.keys(next.ui.elements).some((id) => id in screen.ui.elements),
    ).toBe(false);
    const link = Object.values(next.interactions)[0];
    expect(link.id).not.toBe("go");
    expect(link.elementId in next.ui.elements).toBe(true);
    expect(link.action).toEqual({ type: "navigate", screenId: copied.id });
    expect(next.start).toBe(false);
    expect(copied.data).not.toHaveProperty("review");
    expect(object.data.review).toEqual({ author: "not-to-copy" });
  });
  it("compares selected content while ignoring unrelated document edits", () => {
    const { object, request } = fixture();
    const other = createUiScreen("other");
    expect(
      uiRequestContextProblems(request, [object, other], "canvas", "original"),
    ).toEqual([]);
    const changed = structuredClone(object);
    (changed.data.progressiveUi as any).ui.elements.title.props.text =
      "타인 후속 변경";
    expect(
      uiRequestContextProblems(request, [changed, other], "canvas", "original"),
    ).toContain("기준 화면의 구조·문구·스타일·연결이 변경되었습니다.");
    expect(
      uiRequestContextProblems(request, [object], "another", "original")[0],
    ).toContain("문서·대상");
  });
});
