import { it, expect } from "vitest";
import { changedLines, normalize, parseTests } from "./cases";
it("bounds JSON samples and accepts named calls with structured arguments", () => {
  const tests = '[{"args":[2,false,{"quantity":3}],"want":{"cost":6}}]';
  expect(parseTests("quote", tests)[0].args).toEqual([
    2,
    false,
    { quantity: 3 },
  ]);
  for (const name of ["", "new Date", "quote()", "a.b", "a b", "~fn"])
    expect(() => parseTests(name, tests)).toThrow();
  for (const data of [
    "{}",
    "[]",
    "invalid",
    '[{"args":[]}]',
    '[{"args":[],"want":1e999}]',
    JSON.stringify(Array(17).fill({ args: [], want: 1 })),
  ])
    expect(() => parseTests("calc", data)).toThrow();
});
it("preserves file encoding conventions and highlights replaced lines", () => {
  expect(normalize("a\nb\n", "\uFEFFa\r\n")).toBe("\uFEFFa\r\nb\r\n");
  expect(normalize("\uFEFFa\r\n", "a\n")).toBe("a\n");
  expect(changedLines("a\nb\n", "a\nc\n")).toEqual([
    { mark: " ", value: "a\n" },
    { mark: "-", value: "b\n" },
    { mark: "+", value: "c\n" },
  ]);
});
