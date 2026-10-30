import { describe, expect, it } from "vitest";
import { placeSelectionTools, type FloatingRect } from "./floatingGeometry";
const overlap = (a: FloatingRect, b: FloatingRect) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
describe("선택 도구의 플로팅 배치", () => {
  it("왼쪽 끝 작업물과 세로 도구를 모두 피한다", () => {
    const target = { left: 12, top: 120, right: 232, bottom: 320 };
    const rail = { left: 12, top: 12, right: 56, bottom: 380 };
    const size = { width: 190, height: 44 };
    const result = placeSelectionTools(
      target,
      size,
      { width: 390, height: 788 },
      [rail],
    );
    const rect = {
      ...result,
      right: result.left + size.width,
      bottom: result.top + size.height,
    };
    expect(overlap(rect, rail)).toBe(0);
    expect(overlap(rect, target)).toBe(0);
    expect(rect.right).toBeLessThanOrEqual(382);
  });
  it("화면 아래의 선택 도구는 줌 위젯과 겹치지 않는다", () => {
    const target = { left: 180, top: 250, right: 385, bottom: 400 };
    const zoom = { left: 200, top: 350, right: 380, bottom: 385 };
    const size = { width: 200, height: 44 };
    const result = placeSelectionTools(
      target,
      size,
      { width: 390, height: 400 },
      [zoom],
    );
    const rect = {
      ...result,
      right: result.left + size.width,
      bottom: result.top + size.height,
    };
    expect(overlap(rect, zoom)).toBe(0);
    expect(rect.top).toBeGreaterThanOrEqual(8);
    expect(rect.bottom).toBeLessThanOrEqual(392);
  });
  it("장애물이 없으면 선택한 작업물 가까이에 둔다", () => {
    expect(
      placeSelectionTools(
        { left: 100, top: 150, right: 300, bottom: 350 },
        { width: 200, height: 40 },
        { width: 800, height: 600 },
        [],
      ),
    ).toEqual({ left: 100, top: 102 });
  });
});
