import { describe, expect, it } from "vitest";
import { editableSvgPaths, importProvenance } from "../src/importSources";
import { pathSvg } from "../src/design";
import type { CanvasObject } from "../src/document";
const object = (
  path: ReturnType<typeof editableSvgPaths>["paths"][number],
): CanvasObject => ({
  id: "test-path",
  kind: "path",
  title: "test",
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  z: 0,
  color: "none",
  text: "",
  contentVersion: 1,
  data: { design: { path } },
});
describe("편집 가능한 SVG 변환", () => {
  it("상대·shorthand·quadratic·변환 행렬을 실제 anchor와 제어점으로 만든다", () => {
    const { paths } = editableSvgPaths(
      "m10 10 q15 30 30 0 t30 0 h10 v20",
      [2, 0, 0, 2, 5, -5],
    );
    const points = Object.values(paths[0].points);
    expect(points[0]).toMatchObject({ x: 25, y: 15, outX: 20, outY: 40 });
    expect(points[1]).toMatchObject({ x: 85, y: 15, inX: -20, inY: 40 });
    expect(pathSvg(object(paths[0]))).toContain("C 45 55 65 55 85 15");
    expect(points.at(-1)).toMatchObject({ x: 165, y: 55 });
    const before = pathSvg(object(paths[0]));
    points[1].x += 7;
    expect(pathSvg(object(paths[0]))).not.toBe(before);
  });
  it("arc를 cubic으로 바꾸고 여러 subpath와 winding 한계를 보고한다", () => {
    const result = editableSvgPaths(
      "M0 0 A20 20 0 0 1 40 0 Z M60 0 L80 0 L80 20Z",
    );
    expect(result.paths).toHaveLength(2);
    expect(result.paths.every((path) => path.closed)).toBe(true);
    expect(pathSvg(object(result.paths[0]))).toContain(" C ");
    expect(result.warnings.join(" ")).toMatch(/arc.*Bezier/);
    expect(result.warnings.join(" ")).toContain("winding");
    expect(() => editableSvgPaths("Mbroken")).toThrow();
  });
  it("공유 provenance에는 URL 자격증명·query·fragment를 넣지 않는다", () => {
    expect(
      importProvenance(
        "https://user:secret@example.test/page?token=private#fragment",
      ),
    ).toBe("https://example.test/page");
  });
});
