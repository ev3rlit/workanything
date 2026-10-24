import { describe, expect, it } from "vitest";
import {
  connectorGeometry,
  flattenConnectorScene,
  inkObject,
  MAX_INK_POINTS,
  resolvedConnectorChildren,
} from "../src/figjamDrawing";
import type { CanvasObject } from "../src/document";
const object = (id: string): CanvasObject => ({
  id,
  kind: "shape",
  title: id,
  text: "",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  z: 0,
  color: "#fff",
  contentVersion: 1,
  data: {},
});
describe("기본 캔버스 획과 연결선", () => {
  it("미설치 plugin의 같은 이름 payload를 파생 children으로 해석하지 않는다", () => {
    const opaque = {
      ...object("opaque"),
      kind: "plugin:external.widget",
      data: { __resolvedChildren: "literal payload" },
    };
    expect(flattenConnectorScene([opaque])).toEqual([opaque]);
    const nested = {
      ...opaque,
      data: { __resolvedChildren: [object("not-a-document-child")] },
    };
    expect(flattenConnectorScene([nested]).map((value) => value.id)).toEqual([
      "opaque",
    ]);
  });
  it("문서 노드 형상이 아닌 자식과 순환 중복을 순회하지 않고 원본 payload를 보존한다", () => {
    const child = object("child"),
      malformed = { ...object("invalid"), width: "not-a-number" };
    const parent = {
      ...object("parent"),
      data: {
        __resolvedChildren: [
          null,
          "literal",
          { id: "partial" },
          malformed,
          child,
        ],
      },
    };
    const original = JSON.stringify(parent.data);
    expect(resolvedConnectorChildren(parent)).toEqual([child]);
    expect(
      flattenConnectorScene([parent, parent]).map((value) => value.id),
    ).toEqual(["parent", "child"]);
    expect(JSON.stringify(parent.data)).toBe(original);
    child.children = [parent];
    expect(flattenConnectorScene([parent]).map((value) => value.id)).toEqual([
      "parent",
      "child",
    ]);
    expect(
      resolvedConnectorChildren({
        ...object("string"),
        data: { __resolvedChildren: "literal" },
      }),
    ).toEqual([]);
  });
  it("원본 포인터 점을 음수 world좌표에서도 보존하고 stroke의 가장자리를 자르지 않는다", () => {
    const samples = [
        { x: -20, y: -15 },
        { x: 10, y: 50 },
        { x: 60, y: -10 },
      ],
      ink = inkObject(samples, "#118833", 7, 9);
    const points = Object.values(
      (
        ink.data.design as {
          path: { points: Record<string, { x: number; y: number }> };
        }
      ).path.points,
    );
    expect(points.map((p) => ({ x: p.x + ink.x, y: p.y + ink.y }))).toEqual(
      samples,
    );
    expect(Math.min(...points.map((p) => p.x))).toBeGreaterThan(3.5);
    expect(Math.max(...points.map((p) => p.x))).toBeLessThan(ink.width - 3.5);
    expect(ink.data.freehand).toMatchObject({
      namespace: "workanything.freehand.v1",
      sampleCount: 3,
    });
  });
  it("한점 tap은 round cap dot으로 표현하고 획은 bounded native point 모델을 사용한다", () => {
    const tap = inkObject([{ x: 10, y: 20 }], "#111111", 3, 1);
    expect(
      Object.keys(
        (tap.data.design as { path: { points: object } }).path.points,
      ),
    ).toHaveLength(2);
    const long = inkObject(
      Array.from({ length: MAX_INK_POINTS + 100 }, (_, x) => ({ x, y: 0 })),
      "#111111",
      3,
      1,
    );
    expect((long.data.freehand as { sampleCount: number }).sampleCount).toBe(
      MAX_INK_POINTS,
    );
  });
  it("중첩 flex 파생 world기하로 endpoint와 레이블 위치를 찾는다", () => {
    const a = { ...object("a"), x: 80, y: 100 },
      b = { ...object("b"), x: 420, y: 200 },
      root = {
        ...object("root"),
        data: { __resolvedChildren: [{ ...a, children: [b] }] },
      };
    const line = {
      ...object("wire"),
      kind: "connector",
      data: { fromId: "a", toId: "b" },
    };
    const geometry = connectorGeometry(line, flattenConnectorScene([root]));
    expect(geometry.start).toEqual({ x: 180, y: 125 });
    expect(geometry.end).toEqual({ x: 420, y: 225 });
    expect(geometry.label).toEqual({ x: 300, y: 165 });
    expect(geometry.d).toContain("C300 125,300 225,420 225");
  });
});
