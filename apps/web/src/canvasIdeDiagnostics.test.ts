import { describe, expect, it } from "vitest";
import { ideDiagnosticLocation } from "./canvasIdeDiagnostics";
import type { IdeSnapshotFile } from "./canvasIde";

const snapshot = {
  files: ["data/items.csv", "src/한글.js"].map(
    (path) => ({ path }) as IdeSnapshotFile,
  ),
};
describe("실행 진단의 범용 파일 위치", () => {
  it("같은 run의 알려진 파일 prefix만 위치로 연결하고 원문을 보존한다", () => {
    const message = "data/items.csv:2:1 잘못된 값입니다";
    expect(ideDiagnosticLocation({ message }, snapshot)).toEqual({
      message,
      path: "data/items.csv",
      line: 2,
      column: 1,
    });
    expect(
      ideDiagnosticLocation({ message: "src/한글.js:3:8" }, snapshot),
    ).toEqual({
      message: "src/한글.js:3:8",
      path: "src/한글.js",
      line: 3,
      column: 8,
    });
  });
  it("이미 알려진 위치를 덮지 않는다", () => {
    const original = {
      message: "data/items.csv:2:1 설명",
      path: "src/한글.js",
      line: 7,
      column: 4,
    };
    expect(ideDiagnosticLocation(original, snapshot)).toBe(original);
  });
  it("알 수 없는 파일·URL·잘못된 좌표는 그대로 남긴다", () => {
    for (const message of [
      "other.csv:2:1 설명",
      "https://elsewhere.test/file.js:2:1 설명",
      "data/items.csv:0:1 설명",
      "data/items.csv:2:0 설명",
      "data/items.csv:9999999999999999999:1 설명",
      "data/items.csv:2:1suffix",
      "위치 없는 설명",
    ]) {
      const original = { message };
      expect(ideDiagnosticLocation(original, snapshot)).toBe(original);
    }
  });
});
