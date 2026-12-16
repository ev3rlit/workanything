import { describe, it, expect } from "vitest";
import { captions } from "./captions";
import { block } from "./model";
describe("captions in source pickers", () => {
  it("separates a branch and original without renaming or leaking excluded material", () => {
    const a = block("formula", 0, 0, 0),
      b = { ...a, id: "copy" };
    const record = block(
      "record",
      0,
      0,
      0,
      { kind: "branch", pairs: [[a.id, b.id]] },
      "가설 II",
    );
    const hidden = {
      ...record,
      id: "private",
      title: "hidden",
      data: { ...record.data, private: true },
    };
    const name = captions([a, b, record, hidden]);
    expect(name.get(a.id)).toBe("함수 · 원본");
    expect(name.get(b.id)).toBe("함수 · 가설 II");
    expect(name.has("private")).toBe(false);
    expect(
      captions([a, { ...b, data: { ...a.data, hidden: true } }]).get(a.id),
    ).toBe("함수");
    expect(a.title).toBe("함수");
  });
  it("disambiguates pasted items even with an identical ID prefix", () => {
    const a = block("formula", 0, 0, 0);
    const name = captions([
      { ...a, id: "reused-a" },
      { ...a, id: "reused-b" },
    ]);
    expect(name.get("reused-a")).not.toBe(name.get("reused-b"));
  });
});
