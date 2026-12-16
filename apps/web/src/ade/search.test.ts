import { describe, expect, it } from "vitest";
import { palette } from "./Palette";
import { matchName, searchEntries } from "./search";

describe("finding tools without knowing their menu group", () => {
  const results = (q: string) =>
    searchEntries(palette, q).map((item) => item.tool);
  it("gives exact visible tool names priority over aliases and broader tools", () => {
    for (const item of palette)
      expect(results(item.label)[0]).toEqual(item.tool);
    expect(results("  함수  ").slice(0, 2)).toEqual(["formula", "math"]);
    expect(results("3D")[0]).toBe("model");
    expect(results("  매개변수")[0]).toBe("parameter");
    expect(results("메트릭".normalize("NFD"))[0]).toBe("metric");
  });
  it("uses the same Korean, English and compatibility-normalized aliases", () => {
    expect(results("  ADE  슬라이더 ")).toEqual(["parameter"]);
    expect(results("ｇＬＴＦ")).toEqual(["model"]);
    expect(results("게임 편집기")).toEqual(["gameEditor"]);
    expect(results("편집기 게임")).toEqual(["gameEditor"]);
    expect(results("  기획 제품 ")).toEqual(["planning"]);
    expect(results("없는 도구")).toEqual([]);
    expect(results("ADE")).toHaveLength(27);
    expect(results("metal")).toEqual(["solstice"]);
    expect(results("C++ 3D")).toEqual(["solstice"]);
    expect(matchName("3D · 애니메이션", "애니메이션 3D")).toBe(true);
  });
  it("keeps a command with the requested name above other hits", () => {
    const commands = palette.map((p) => ({
      ...p,
      toolName: p.label,
      label: p.label + " 추가",
    }));
    expect(searchEntries(commands, "함수")[0].tool).toBe("formula");
    expect(searchEntries(commands, "추가 함수")[0].tool).toBe("formula");
    expect(searchEntries(commands, "슬라이더 추가").map((p) => p.tool)).toEqual(
      ["parameter"],
    );
  });
});
