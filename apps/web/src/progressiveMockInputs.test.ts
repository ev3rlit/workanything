import { describe, expect, it } from "vitest";
import { updateMockInputs } from "./progressiveMockInputs";
import { createUiScreen, readScreen, type UiScreen } from "./progressiveUi";

function field(
  screenId: string,
  id: string,
  type: string,
  name: string,
): UiScreen {
  const screen = readScreen(createUiScreen(screenId))!;
  screen.ui = {
    root: "layout",
    elements: {
      layout: { type: "Stack", props: {}, children: [id] },
      [id]: { type, props: { name }, children: [] },
    },
  };
  return screen;
}
describe("prototype mock input actions", () => {
  it("lets a newer name action replace the canonical ID after prior typing or ID actions", () => {
    const screens = [field("one", "field", "Input", "memo")];
    const original = { one: { field: "typed", other: "preserve" } };
    const byId = updateMockInputs(original, screens, {
      type: "setMockState",
      key: "field",
      value: "id-value",
    });
    const byName = updateMockInputs(byId, screens, {
      type: "setMockState",
      key: "memo",
      value: "newer-name",
    });
    expect(byName.one).toEqual({ field: "newer-name", other: "preserve" });
    expect(
      { ...{ field: "old-id", memo: "newer-name" }, ...byName.one }.field,
    ).toBe("newer-name");
    expect(original.one.field).toBe("typed");
  });
  it("resolves Textarea, Select and Checkbox names while keeping other screens and users unchanged", () => {
    const screens = [
      field("area-screen", "area", "Textarea", "body"),
      field("choice-screen", "choice", "Select", "status"),
      field("check-screen", "check", "Checkbox", "notify"),
    ];
    const original = {
      "area-screen": { area: "typed" },
      "choice-screen": { choice: "old" },
      "check-screen": { check: false },
      unrelated: { value: 17 },
    };
    const otherUser = structuredClone(original);
    let next = updateMockInputs(original, screens, {
      type: "setMockState",
      key: "body",
      value: "after",
    });
    next = updateMockInputs(next, screens, {
      type: "setMockState",
      key: "status",
      value: "done",
    });
    next = updateMockInputs(next, screens, {
      type: "setMockState",
      key: "notify",
      value: true,
    });
    expect(next).toMatchObject({
      "area-screen": { area: "after" },
      "choice-screen": { choice: "done" },
      "check-screen": { check: true },
    });
    expect(next.unrelated).toBe(original.unrelated);
    expect(original).toEqual(otherUser);
  });
  it("updates matching names in separate screen ID maps without sharing input objects", () => {
    const screens = [
      field("one", "first", "Input", "shared"),
      field("two", "second", "Input", "shared"),
    ];
    const next = updateMockInputs({}, screens, {
      type: "setMockState",
      key: "shared",
      value: "changed",
    });
    expect(next).toEqual({
      one: { first: "changed" },
      two: { second: "changed" },
    });
    expect(next.one).not.toBe(next.two);
  });
  it("preserves navigation and unknown keys, ignores non-fields, and clears only on reset", () => {
    const original = { one: { field: "typed" } };
    const screens = [field("one", "field", "Input", "memo")];
    expect(updateMockInputs(original, screens, { type: "back" })).toBe(
      original,
    );
    expect(
      updateMockInputs(original, screens, {
        type: "navigate",
        screenId: "two",
      }),
    ).toBe(original);
    expect(
      updateMockInputs(original, screens, {
        type: "setMockState",
        key: "unknown",
        value: "noop",
      }),
    ).toBe(original);
    const display = field("one", "label", "Text", "memo");
    expect(
      updateMockInputs(original, [display], {
        type: "setMockState",
        key: "label",
        value: "noop",
      }),
    ).toBe(original);
    expect(updateMockInputs(original, screens, { type: "resetFlow" })).toEqual(
      {},
    );
    expect(original.one.field).toBe("typed");
  });
});
