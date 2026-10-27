import { expect, it } from "vitest";
import { stringify } from "yaml";
import {
  createDesignFoundationTemplate,
  parseDesignFoundation,
  type DesignFoundationDefinition,
} from "./designFoundation";
import { createFoundationBoard } from "./designFoundationBoard";
import { requireSupportedDesignFoundation } from "./designFoundationMetadata";
import { uiGenerationScreenHash } from "./uiGenerationContext";
import { createUiScreen, readScreen, validateScreen } from "./progressiveUi";

it("creates a schema-valid bound board and explicitly refreshes stable identities without clamping or omitting large token sets", () => {
  const source = {
    ...createUiScreen("foundation-source"),
    kind: "markdown",
    title: "서점 DESIGN.md",
    text: "\ufeff" + createDesignFoundationTemplate().replaceAll("\n", "\r\n"),
    data: {},
  };
  const original = structuredClone(source);
  const parsed = parseDesignFoundation(source.text);
  const board = createFoundationBoard(source, parsed);
  const screen = readScreen(board)!;
  expect(validateScreen(screen)).toEqual([]);
  expect(screen.viewport!.height).toBeLessThanOrEqual(4096);
  expect(
    screen.ui.elements["foundation-button-default"].props.style,
  ).toMatchObject({ fontWeight: 700, borderRadius: 12 });
  expect(screen.design!.colors!.primary).toBe(
    parsed.definition.tokens.color.primary,
  );
  expect(screen.design!.colors!.secondary).toBe(
    parsed.definition.tokens.color.secondary,
  );
  expect(screen.ui.elements["foundation-button-secondary"].props.variant).toBe(
    "secondary",
  );
  expect(screen.ui.elements["foundation-button-disabled"].props.disabled).toBe(
    true,
  );
  expect(
    screen.ui.elements["foundation-sample-heading"].props.style,
  ).toMatchObject({ fontSize: 28, fontWeight: 700 });
  expect(
    screen.ui.elements["foundation-color-primary-swatch"].props.style,
  ).toMatchObject({ backgroundColor: "#236346" });
  expect(screen.ui.elements["foundation-responsive-grid"].props.columns).toBe(
    2,
  );
  expect(
    screen.ui.elements["foundation-responsive-grid"].props.responsive,
  ).toEqual({ xs: { columns: 1 }, md: { columns: 2 } });
  expect(requireSupportedDesignFoundation(board.data.designFoundation)).toEqual(
    {
      format: "workanything.design-foundation.v1",
      role: "board",
      sourceId: source.id,
      sourceHash: parsed.hash,
      applied: {},
      renderHash: uiGenerationScreenHash(screen),
    },
  );
  expect(board.data.designContext).toMatchObject({
    rules: { [source.id]: { text: source.text, sha256: parsed.hash } },
  });
  expect(source).toEqual(original);
  const originalBoard = structuredClone(board);
  const nextSource = {
    ...source,
    text: source.text.replace("#236346", "#124bad"),
  };
  const moved = {
    ...board,
    x: -41,
    y: 87,
    width: 720,
    height: 1100,
    data: { ...board.data, preserved: { comment: "kept" } },
  };
  const originalMoved = structuredClone(moved);
  const refreshed = createFoundationBoard(
    nextSource,
    parseDesignFoundation(nextSource.text),
    moved,
  );
  expect([
    refreshed.id,
    refreshed.x,
    refreshed.y,
    refreshed.width,
    refreshed.height,
  ]).toEqual([moved.id, -41, 87, 720, 1100]);
  expect(refreshed.data.preserved).toEqual({ comment: "kept" });
  expect(Object.keys(readScreen(refreshed)!.ui.elements)).toEqual(
    Object.keys(screen.ui.elements),
  );
  expect(
    readScreen(refreshed)!.ui.elements["foundation-color-primary-swatch"].props
      .style,
  ).toMatchObject({ backgroundColor: "#124bad" });
  expect(() => createFoundationBoard(nextSource, parsed, moved)).toThrow(
    "최신 원문",
  );
  expect(board).toEqual(originalBoard);
  expect(moved).toEqual(originalMoved);

  const large: DesignFoundationDefinition = {
    format: "workanything.design-tokens.v1",
    name: "큰 글자 견본",
    tokens: {
      color: {},
      fontFamily: {},
      fontSize: Object.fromEntries(
        Array.from({ length: 128 }, (_, index) => [`size-${index}`, 96]),
      ),
      fontWeight: {},
      lineHeight: {},
      space: {},
      radius: {},
      borderWidth: {},
      shadow: {},
    },
    screen: {},
    components: {},
  };
  const largeSource = {
    ...source,
    text: "---\n" + stringify(large) + "---\n\n# 큰 글자\n",
  };
  const largeBoard = readScreen(
    createFoundationBoard(largeSource, parseDesignFoundation(largeSource.text)),
  )!;
  expect(validateScreen(largeBoard)).toEqual([]);
  expect(largeBoard.viewport!.height).toBe(4096);
  const samples = Object.entries(largeBoard.ui.elements).filter(([key]) =>
    /^foundation-fontSize-size-\d+-sample$/.test(key),
  );
  expect(samples).toHaveLength(128);
  expect(
    samples.every(
      ([, element]) =>
        (element.props.style as { fontSize: number }).fontSize === 96,
    ),
  ).toBe(true);
  expect(largeBoard.ui.elements[largeBoard.ui.root].props.style).toMatchObject({
    overflow: "auto",
  });
});
