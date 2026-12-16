import { describe, it, expect } from "vitest";
import { addLayer, drawing, gridCells, shape, box, type Stroke } from "./paint";
import { geometry, frame } from "./sheets";
import { block } from "../model";
import { rasterSize } from "./pixels";
import { guidePrompt, guideSchema, styleDelta } from "./style";

const brush: Stroke = {
  kind: "pen",
  points: [
    [0, 0.5],
    [0.5, 1],
  ],
  color: "#abcdef",
  grid: 16,
  width: 0.02,
};
describe("portable image authoring", () => {
  it("contains large photos before pixel reads without accepting an oversized source", () => {
    expect(rasterSize(4096, 4096, 640)).toEqual({ width: 640, height: 640 });
    expect(rasterSize(1, 8192, 240)).toEqual({ width: 1, height: 240 });
    expect(rasterSize(2048, 1024, 960)).toEqual({ width: 960, height: 480 });
    expect(rasterSize(32, 12, 240)).toEqual({ width: 32, height: 12 });
    expect(rasterSize(3072, 4096)).toEqual({ width: 3072, height: 4096 });
    expect(() => rasterSize(4097, 4096, 240)).toThrow();
    expect(() => rasterSize(8193, 1, 240)).toThrow();
    expect(() => rasterSize(1, 1, NaN)).toThrow();
  });
  it("keeps a click and the last pixel at the far boundary and fills gaps", () => {
    expect(gridCells([[1, 1]], 4)).toEqual([[3, 3]]);
    expect(
      gridCells(
        [
          [0, 0],
          [1, 1],
          [0, 0],
        ],
        4,
      ),
    ).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(
      shape(
        { ...brush, kind: "pixel", grid: 4, points: [[0.999, 0.999]] },
        128,
        64,
      ),
    ).toMatchObject({ line: "M96 48H128V64H96Z", fill: true });
    expect(shape({ ...brush, points: [[0, 0]] }, 128, 128).line).toBe(
      "M0 0l.0001 .0001",
    );
    expect(box([0.75, 0.5], [0.25, 0.25], 200, 80)).toEqual({
      x: 50,
      y: 20,
      w: 100,
      h: 20,
    });
  });
  it("validates all brush data before drawing or composing SVG", () => {
    const base = addLayer("back", "one");
    for (const patch of [
      { points: [] },
      { kind: "script" },
      { color: 'red" href="' },
      { width: 10 },
      { grid: -1 },
      { points: [[1, Infinity]] },
    ]) {
      expect(() =>
        drawing([{ ...base, paths: [{ ...brush, ...patch }] }]),
      ).toThrow();
    }
    expect(() => drawing([base, base])).toThrow();
    expect(() =>
      drawing([
        {
          ...base,
          paths: Array.from({ length: 20 }, () => ({
            ...brush,
            points: Array(2048).fill([0.1, 0.2]),
          })),
        },
      ]),
    ).toThrow();
  });
  it("places trailing frames without hiding labels", () => {
    const spec = {
      kind: "sprite" as const,
      size: 64,
      columns: 2,
      fps: 6,
      cells: Array.from({ length: 3 }, () => frame(block("art", 0, 0, 1))),
    };
    expect(geometry(spec)).toEqual({
      width: 128,
      height: 128,
      positions: [
        { x: 0, y: 0 },
        { x: 64, y: 0 },
        { x: 0, y: 64 },
      ],
    });
    expect(geometry({ ...spec, kind: "character" }).height).toBe(152);
    expect(() =>
      geometry({ ...spec, cells: Array(33).fill(spec.cells[0]) }),
    ).toThrow();
  });
});

describe("guide evidence", () => {
  const source = {
    width: 1,
    height: 2,
    data: new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255]),
  };
  const guide = guideSchema.parse({
    title: "등불",
    face: "눈",
    wardrobe: "망토",
    proportions: "두 등신",
    style: "점토",
    colors: ["#000000", "#646464"],
    portrait: [0, 0, 1, 0.5],
    clothing: [0, 0.5, 1, 1],
  });
  it("measures changes in the selected region and accounts for aspect ratio", () => {
    expect(styleDelta(guide, source, source).maximum).toBe(0);
    const changed = structuredClone(source);
    changed.data[7] = 0;
    expect(styleDelta(guide, source, changed)).toMatchObject({
      portrait: 0,
      clothing: 63.75,
      palette: 50,
      aspect: 0,
    });
    expect(
      styleDelta(guide, source, { ...changed, width: 2, height: 1 }).aspect,
    ).toBe(191.25);
  });
  it("does not let multiple background shades hide a real accent, and ignores isolated noise", () => {
    const data = new Uint8ClampedArray(10000 * 4);
    const image = { width: 100, height: 100, data };
    for (let i = 0; i < 10000; i++) {
      const shade = i < 5000 ? 64 : i < 8000 ? 112 : 208;
      data.set([shade, shade, shade, 255], 4 * i);
    }
    const red = { ...guide, colors: ["#ff0000"] };
    data.set([255, 0, 0, 255], 0);
    expect(styleDelta(red, image, image).palette).toBeGreaterThan(90);
    for (let i = 1; i < 50; i++) data.set([255, 0, 0, 255], 4 * i);
    expect(styleDelta(red, image, image).palette).toBe(0);
    for (let i = 0; i < 50; i++) data[4 * i + 3] = 0;
    expect(styleDelta(red, image, image).palette).toBeGreaterThan(90);
  });
  it("requires inspectable areas and preserves the character criteria in the generation prompt", () => {
    expect(guidePrompt(guide)).toContain("두 등신");
    expect(guidePrompt(guide)).toContain("색상 · #000000 #646464");
    expect(() =>
      guideSchema.parse({ ...guide, portrait: [0.8, 0.5, 0.2, 0.9] }),
    ).toThrow();
    expect(() => guideSchema.parse({ ...guide, style: " " })).toThrow();
  });
});
