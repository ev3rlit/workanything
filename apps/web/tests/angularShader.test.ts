import { describe, expect, it } from "vitest";
import type { Paint } from "../src/design";
import { angularShaderBody } from "../src/angularShader";
import type { RGBA } from "../src/paint";

const paint: Paint = {
  id: "angular",
  order: 0,
  type: "angular",
  stops: {
    a: { id: "a", order: 0, offset: 0, color: "#ff0000" },
    b: { id: "b", order: 1, offset: 1, color: "#0000ff" },
  },
};
const colors: Record<string, RGBA> = {
  a: [1, 0, 0, 1],
  b: [0, 0, 1, 1],
};

describe("GPU가 컴파일하는 Angular GLSL 생성", () => {
  it.each([undefined, 0, 360, -360, 720])(
    "default/integer turn %s uses float subtraction, not an int operand",
    (angle) => {
      const source = angularShaderBody({ ...paint, angle }, colors);
      const operand = source.match(/\+0\.25-\(?([^\)]+)\)/)?.[1];
      expect(operand).toBeDefined();
      expect(Number(operand)).toBe((angle ?? 0) / 360);
      expect(operand).toMatch(/(?:\.|[eE])/);
    },
  );
  it("integer centers/radii stay float-typed on the exact worker source path", () => {
    const source = angularShaderBody(
      { ...paint, cx: 0, cy: 100, rx: 100, ry: 200, angle: 0 },
      colors,
    );
    expect(source).toContain("vec2(0.0,1.0))/vec2(1.0,2.0)");
    expect(source).toContain("vec4(1.000000,0.000000,0.000000,1.000000)");
    expect(source).toContain("clamp((t-0.000000)/1.000000,0.0,1.0)");
  });
  it("fractional angle and geometry retain the authored numeric meaning", () => {
    const source = angularShaderBody(
      { ...paint, cx: 12.5, cy: 75, rx: 40, ry: 25, angle: 25 },
      colors,
    );
    expect(source).toContain("vec2(0.125,0.75))/vec2(0.4,0.25)");
    expect(Number(source.match(/\+0\.25-\(?([^\)]+)\)/)?.[1])).toBe(25 / 360);
  });
  it("negative turns cannot join the subtraction into a decrement token", () => {
    const source = angularShaderBody({ ...paint, angle: -360 }, colors);
    expect(source).toContain("+0.25-(-1.0)");
    expect(source).not.toContain("--");
  });
  it("non-finite geometry fails explicitly instead of emitting invalid GLSL", () => {
    expect(() => angularShaderBody({ ...paint, cx: NaN }, colors)).toThrow(
      /유한한 숫자/,
    );
  });
});
