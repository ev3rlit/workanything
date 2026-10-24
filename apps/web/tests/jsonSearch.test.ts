import { describe, expect, it } from "vitest";
import { searchJson } from "../src/jsonSearch";
describe("JSON literal search", () => {
  it("finds collapsed/deep values and preserves escaped JSON pointer paths", () => {
    expect(
      searchJson({ items: [{ "a/b~": { hidden: "한글 VALUE" } }] }, "value")
        .matches,
    ).toEqual([{ path: "/items/0/a~1b~0/hidden", preview: '"한글 VALUE"' }]);
    expect(searchJson({ "[literal]": null }, "[literal]").matches).toEqual([
      { path: "/[literal]", preview: "null" },
    ]);
  });
  it("bounds displayed matches and makes truncation explicit", () => {
    const result = searchJson(
      Array.from({ length: 1000 }, () => "needle"),
      "needle",
    );
    expect(result.matches).toHaveLength(200);
    expect(result.limited).toBe(true);
    expect(searchJson({ value: true }, "missing")).toEqual({
      matches: [],
      limited: false,
    });
  });
});
