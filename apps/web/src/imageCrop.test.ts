import { describe, expect, it } from "vitest";
import {
  dragImageCrop,
  CROP_HANDLES,
  cropFrame,
  croppedGeometry,
  cropPoint,
} from "./imageCrop";
import type { CanvasObject } from "./document";
import { validCrop } from "./objectViews";

const crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.7 };
describe("이미지 직접 자르기", () => {
  const image = {
    x: 100,
    y: 200,
    width: 400,
    height: 200,
    data: {},
  } as CanvasObject;
  const full = { x: 0, y: 0, width: 1, height: 1 };
  it("이미 선택된 원본 픽셀 위치를 유지하며 자르고 다시 펼친다", () => {
    const selected = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const geometry = croppedGeometry(image, full, selected, {
      width: 800,
      height: 400,
    });
    expect(geometry).toEqual({ x: 200, y: 250, width: 200, height: 100 });
    expect(cropFrame({ ...image, ...geometry }, selected)).toEqual({
      left: -100,
      top: -50,
      width: 400,
      height: 200,
    });
    expect(
      croppedGeometry({ ...image, ...geometry }, selected, full, {
        width: 800,
        height: 400,
      }),
    ).toEqual({ x: 100, y: 200, width: 400, height: 200 });
  });
  it("회전한 이미지의 자른 영역도 원래 캔버스 위치를 유지한다", () => {
    const result = croppedGeometry(
      { ...image, data: { rotation: 90 } },
      full,
      { ...full, width: 0.5 },
      { width: 800, height: 400 },
    );
    expect(result.x).toBeCloseTo(200);
    expect(result.y).toBeCloseTo(100);
    expect(result.width).toBe(200);
  });
  it("확대·축소와 회전된 화면 좌표를 원본 좌표로 역변환한다", () => {
    // A 400×200 image, rotated 90° and displayed at 2×, occupies 400×800.
    const point = cropPoint(
      { x: 200, y: 200 },
      { left: 0, top: 0, width: 400, height: 800 },
      { width: 400, height: 200 },
      2,
      90,
    );
    expect(point.x).toBeCloseTo(0.25);
    expect(point.y).toBeCloseTo(0.5);
  });
  it("양방향으로 새 영역을 만들며 이미지 밖으로 나가지 않는다", () => {
    for (const [from, to] of [
      [
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.1 },
      ],
      [
        { x: 0.2, y: 0.1 },
        { x: 0.8, y: 0.8 },
      ],
    ]) {
      const result = dragImageCrop(crop, "new", from, to);
      expect(result.x).toBeCloseTo(0.2);
      expect(result.width).toBeCloseTo(0.6);
      expect(result.height).toBeCloseTo(0.7);
    }
    expect(dragImageCrop(crop, "new", { x: 0, y: 0 }, { x: 2, y: 3 })).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
  it("이동은 크기를 유지하고 원본 경계에서 멈춘다", () => {
    const result = dragImageCrop(crop, "move", { x: 0, y: 0 }, { x: -1, y: 1 });
    expect(result).toEqual({ ...crop, x: 0, y: 1 - crop.height });
  });
  it("8개 핸들은 경계를 넘거나 반전되지 않고 최소 크기를 지킨다", () => {
    for (const handle of CROP_HANDLES)
      for (const end of [
        { x: -2, y: -2 },
        { x: 2, y: 2 },
      ]) {
        const result = dragImageCrop(crop, handle.mode, { x: 0, y: 0 }, end, {
          width: 0.05,
          height: 0.05,
        });
        expect(validCrop(result)).toBe(true);
        expect(result.width).toBeGreaterThanOrEqual(0.049999);
        expect(result.height).toBeGreaterThanOrEqual(0.049999);
      }
  });
  it("드래그 시작과 끝이 경계에서 겹쳐도 유효한 영역을 반환한다", () => {
    const result = dragImageCrop(crop, "new", { x: 1, y: 1 }, { x: 1, y: 1 });
    expect(validCrop(result)).toBe(true);
  });
});
