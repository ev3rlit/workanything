import { it, expect, describe } from "vitest";
import { defineTool, readTool } from "@workanything/ade-sdk/tool";
import { binomial, compute } from "./compute";
import { createRecipe, toolPorts } from "./spec";
import { block, link } from "../model";
import { presented } from "../presentation";
describe("portable tools", () => {
  it("decodes a single local instruction and never guesses between tool kinds", () => {
    const a = createRecipe("RPG 경험치 곡선을 조절할 수 있는 도구를 만들어줘");
    expect(a.values).toEqual({ base: 100, growth: 1.25, levels: 100 });
    const out = compute(a);
    expect(out.samples).toHaveLength(100);
    expect(out.sheet.rows[2]).toEqual([3, 156, 381]);
    expect(
      createRecipe("경험치 기본값 80 성장률 1.15 최고 레벨 5").values,
    ).toEqual({ base: 80, growth: 1.15, levels: 5 });
    expect(() => createRecipe("경험치와 확률 도구")).toThrow();
    expect(() => createRecipe("새 외부 명령을 실행")).toThrow();
  });
  it("rejects extra capabilities, non-finite values, unsafe arithmetic, bad formulas and invisible inputs", () => {
    const recipe = defineTool("experience", "xp");
    expect(() => readTool({ ...recipe, script: "network" })).toThrow();
    expect(() =>
      readTool({ ...recipe, values: { ...recipe.values, levels: NaN } }),
    ).toThrow();
    expect(() =>
      compute(defineTool("experience", "unsafe", { values: { growth: 1.5 } })),
    ).toThrow("INTEGER_OVERFLOW");
    expect(() =>
      compute(defineTool("formula", "bad", { expression: "a[0]" })),
    ).toThrow();
    expect(() =>
      compute(defineTool("formula", "bad", { expression: "import(x)" })),
    ).toThrow();
    expect(() => compute(defineTool("conversion", "csv"))).toThrow();
    expect(() => compute(defineTool("manager", "admin"))).toThrow();
  });
  it("shares numeric parameters with typed channels and exports deterministically", () => {
    const recipe = defineTool("experience", "xp");
    const obj = block("generator", 0, 0, 0, { recipe });
    expect(Object.keys(toolPorts(obj)!.inputs)).toEqual([
      "base",
      "growth",
      "levels",
    ]);
    const items = defineTool("items", "loot");
    expect(compute(items)).toEqual(
      compute(readTool(JSON.parse(JSON.stringify(items)))),
    );
    const coords = compute(
      defineTool("formula", "plot", {
        expression: "a*x+b",
        values: { count: 3, a: 2, b: 1 },
      }),
    );
    expect(coords.samples).toEqual([-9, 1, 11]);
    const convert = compute(
      defineTool("conversion", "values", { values: { scale: 3, offset: 2 } }),
      { x: [-1, 0, 1] },
    );
    expect(convert.samples).toEqual([-1, 2, 5]);
  });
  it("matches the binomial mass and extreme endpoints independently", () => {
    expect(binomial(2, 0.5)).toEqual([0.25, 0.5, 0.25]);
    expect(binomial(1, 1)).toEqual([0, 1]);
    expect(binomial(2, 0)).toEqual([1, 0, 0]);
    const dist = compute(defineTool("probability", "p"));
    expect(dist.last).toBeCloseTo(1 - 0.95 ** 100, 12);
    expect(binomial(500, 0.997).reduce((a, b) => a + b)).toBeCloseTo(1, 11);
  });
  it("creates editable animation, palette and sheet coordinates", () => {
    const easing = compute(defineTool("easing", "motion"));
    expect(easing.samples).toHaveLength(31);
    expect(easing.samples![15]).toBeCloseTo(0.5);
    const colors = compute(
      defineTool("palette", "hue", { color: "#be3351" }),
    ).colors!;
    expect(colors[0]).toBe("#be3351");
    expect(new Set(colors).size).toBe(6);
    const sprites = compute(defineTool("sprites", "sheet"));
    expect(sprites.sheet.rows.at(-1)).toEqual([15, 3, 3, 1.25]);
  });
  it("folds archived checks in the view only, preserving selection, links and orphan recovery", () => {
    const parent = block("verification", 0, 0, 1),
      item = block("record", 700, 0, 2, {
        sourceId: parent.id,
        inHistory: true,
      });
    const edge = link(parent, item, "output");
    const all = [parent, item, edge];
    expect(presented(all)).toEqual([parent]);
    expect(presented(all, [item.id])).toEqual(all);
    expect(presented([item])).toEqual([item]);
    expect(
      presented([...all, { ...edge, data: { ...edge.data, channel: {} } }]),
    ).toHaveLength(4);
  });
});
