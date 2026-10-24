import { describe, expect, it } from "vitest";
import {
  designCss,
  designOf,
  designProblems,
  ordered,
  resolveCanvasObjects,
  resolveDesignTree,
} from "../src/design";
import { inspectDesign } from "../src/designValidation";
import { renderHtml } from "../src/importExport";
import { stopsOf } from "../src/paint";
import type { CanvasObject } from "../src/document";
const node = (design: unknown): CanvasObject => ({
  id: "bad",
  kind: "shape",
  title: "원문 복구",
  text: "보존할 본문",
  x: 10,
  y: 20,
  width: 100,
  height: 80,
  z: 0,
  color: "#e5e9f4",
  contentVersion: 1,
  data: { design, future: { keep: true } },
});
describe("잘못된 known-design의 읽기/복구 경계", () => {
  it("금지된 binding 경로는 예외 대신 원문을 보존하는 경고다", () => {
    const object = node({ bindings: { "constructor.foo": "number" } }),
      variable = {
        ...node(undefined),
        id: "number",
        kind: "variable",
        data: { variable: { type: "number", name: "number", value: 1 } },
      };
    expect(() => resolveCanvasObjects([object, variable])).not.toThrow();
    expect(
      resolveCanvasObjects([object, variable])[0].data.__resolvedIssues,
    ).toEqual(expect.arrayContaining([expect.stringContaining("bindings")]));
  });
  it.each([
    { overrideFields: { "$root|constructor%2Efoo": 1 } },
    { overrideFields: { "%|text": "원문" } },
    { overrides: { $root: null } },
  ])("깨진 instance 경로도 예외 대신 복구 가능한 경고다: %j", (value) => {
    const master = { ...node({}), id: "master", kind: "component" },
      instance = {
        ...node({}),
        id: "instance",
        kind: "instance",
        data: { instance: { sourceId: "master", ...value } },
      },
      before = JSON.stringify(instance);
    expect(() =>
      resolveDesignTree([master, instance], instance.id),
    ).not.toThrow();
    expect(
      resolveDesignTree([master, instance], instance.id).issues.join(" "),
    ).toContain("data.instance");
    expect(JSON.stringify(instance)).toBe(before);
  });
  it.each([
    { fills: { bad: null } },
    { fills: "literal" },
    { fills: { p: { type: "linear", stops: { bad: null } } } },
    { path: { points: { p: null } } },
    { layout: "horizontal" },
    { layout: { padding: [1, 2] } },
    { typography: { size: "large" } },
    { shaderEffects: { fx: null } },
  ])("원문을 고치지 않고 명시 경고와 기본 표시를 반환한다: %j", (design) => {
    const object = node(design),
      before = JSON.stringify(object),
      scene = resolveCanvasObjects([object]);
    expect(designOf(object)).toEqual({});
    expect(designProblems(object)[0]).toContain("data.design");
    expect(designCss(object).backgroundColor).toBe("#e5e9f4");
    expect(scene[0].data.__resolvedIssues).toEqual(designProblems(object));
    expect(JSON.stringify(object)).toBe(before);
  });
  it("standalone HTML도 같은 경고/기하를 사용하며 원문은 문서에 남긴다", async () => {
    const object = node({ fills: { bad: null } }),
      before = JSON.stringify(object);
    const output = await renderHtml([object], {
      title: "복구",
      objects: [object],
      loadAsset: async () => {
        throw Error("첨부가 없는 fixture");
      },
    });
    expect(output.warnings.join(" ")).toContain("data.design.fills.bad");
    expect(output.html).toContain("보존할 본문");
    expect(output.box).toEqual({ x: 10, y: 20, width: 100, height: 80 });
    expect(JSON.stringify(object)).toBe(before);
  });
  it("안전한 collection 순서와 bounded 진단은 원문/미래 필드를 삭제하지 않는다", () => {
    expect(
      ordered({ null: null, number: 1, valid: { id: "v", order: 1 } } as never),
    ).toEqual([{ id: "v", order: 1 }]);
    expect(stopsOf({ stops: { bad: null } } as never)).toEqual([]);
    const value = { radius: 4, future: { literal: [null, 7] } };
    expect(inspectDesign(value).value).toBe(value);
    const invalid = {
      fills: Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [String(i), null]),
      ),
    };
    expect(inspectDesign(invalid).issues).toHaveLength(10);
    expect(Object.keys(invalid.fills)).toHaveLength(30);
  });
});
