import { expect, it } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
import { dependencyClosure, remapObjects } from "./importExport";
import { uiGenerationScreenHash } from "./uiGenerationContext";
import {
  DESIGN_FOUNDATION_FORMAT,
  designFoundationRenderHash,
  readDesignFoundation,
  requireSupportedDesignFoundation,
  validateDesignFoundation,
} from "./designFoundationMetadata";
import { copyUiDraftObject } from "./uiDraftApplication";

it("keeps foundation provenance and remaps only copied source/element identities with refreshed board hashes", () => {
  const source = {
    ...createUiScreen("source"),
    kind: "design-system",
    text: "---\nname: 디자인 시스템\n---\n스타일 규칙",
    data: {},
  };
  const board = createUiScreen("board");
  const marker = {
    format: DESIGN_FOUNDATION_FORMAT,
    role: "board" as const,
    sourceId: source.id,
    sourceHash: "a".repeat(64),
    applied: {
      "/ui/elements/title/props/style/fontSize": {
        token: "fontSize.body",
        value: 20,
      },
    },
    renderHash: designFoundationRenderHash(readScreen(board)!),
  };
  board.data.designFoundation = marker;
  expect(validateDesignFoundation(marker)).toEqual([]);
  expect(marker.renderHash).toBe(uiGenerationScreenHash(readScreen(board)!));
  const closure = dependencyClosure([board, source], [board]);
  expect(closure.dependencyIds).toContain(source.id);
  const copied = remapObjects(
    closure.objects,
    0,
    new Map([
      [board.id, "new-board"],
      [source.id, "new-source"],
    ]),
  );
  const next = copied.find((object) => object.id === "new-board")!,
    screen = readScreen(next)!;
  const metadata = requireSupportedDesignFoundation(
    next.data.designFoundation,
  )!;
  expect(metadata.sourceId).toBe("new-source");
  expect(metadata.sourceHash).toBe(marker.sourceHash);
  expect(Object.keys(metadata.applied)[0]).not.toContain("/title/");
  expect(Object.values(metadata.applied)[0]).toEqual({
    token: "fontSize.body",
    value: 20,
  });
  expect(metadata.renderHash).toBe(uiGenerationScreenHash(screen));
  const missing = remapObjects(
    [board],
    0,
    new Map([
      [board.id, "missing-source-board"],
      [source.id, "should-not-remap"],
    ]),
  )[0];
  expect(
    requireSupportedDesignFoundation(missing.data.designFoundation)!.sourceId,
  ).toBe(source.id);
  const future = {
    format: "workanything.design-foundation.v2",
    sourceId: source.id,
    applied: { sourceId: source.id },
  };
  board.data.designFoundation = future;
  expect(readDesignFoundation(future).status).toBe("unsupported");
  expect(() => requireSupportedDesignFoundation(future)).toThrow(
    "지원하지 않는",
  );
  expect(remapObjects([board, source])[0].data.designFoundation).toEqual(
    future,
  );
  expect(
    validateDesignFoundation({
      ...marker,
      applied: {
        "/ui/elements/title/props/onClick": {
          token: "number.code",
          value: "alert()",
        },
      },
    }),
  ).not.toEqual([]);
  const mockup = createUiScreen("mockup"),
    candidate = readScreen(mockup)!;
  candidate.ui.elements.title.props.style = { fontSize: 24 };
  mockup.data.designFoundation = {
    ...marker,
    role: "mockup",
    renderHash: undefined,
    applied: {
      ...marker.applied,
      "/ui/elements/deleted/props/style/fontSize": {
        token: "fontSize.body",
        value: 20,
      },
    },
  };
  let id = 0;
  const copy = copyUiDraftObject(
    mockup,
    candidate,
    undefined,
    3,
    () => `fresh-${++id}`,
  );
  const binding = requireSupportedDesignFoundation(copy.data.designFoundation)!;
  expect(binding.role).toBe("mockup");
  expect(Object.keys(binding.applied)).toHaveLength(1);
  expect(Object.values(binding.applied)[0].value).toBe(20); // manual override remains distinguishable from applied token
  expect(
    Object.values(readScreen(copy)!.ui.elements).find(
      (element) => element.type === "Heading",
    )!.props.style,
  ).toEqual({ fontSize: 24 });
  mockup.data.designFoundation = marker;
  expect(
    copyUiDraftObject(mockup, candidate, undefined, 3).data,
  ).not.toHaveProperty("designFoundation");
  mockup.data.designFoundation = future;
  expect(
    copyUiDraftObject(mockup, candidate, undefined, 3).data.designFoundation,
  ).toEqual(future);
});
