import { describe, expect, it } from "vitest";
import {
  CODE_REFERENCE,
  IMAGE_VIEW,
  imageView,
  imageViewBox,
  pointInImage,
  validCodeReference,
  validCrop,
  type CodeReference,
} from "../src/objectViews";
import type { CanvasObject } from "../src/document";

const object = (data: Record<string, unknown>): CanvasObject => ({
  id: "photo",
  kind: "image",
  title: "photo",
  text: "",
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  z: 0,
  color: "transparent",
  contentVersion: 1,
  data,
});
describe("공유 이미지 crop와 코드 참조", () => {
  it("contain 여백을 제외하고 crop·배율 이후에도 원본 정규화 좌표를 계산한다", () => {
    expect(
      pointInImage(
        { x: 100, y: 25 },
        { left: 0, top: 0, width: 200, height: 200 },
        { width: 400, height: 200 },
      ),
    ).toBeNull();
    expect(
      pointInImage(
        { x: 100, y: 100 },
        { left: 0, top: 0, width: 200, height: 200 },
        { width: 400, height: 200 },
      ),
    ).toEqual({ x: 0.5, y: 0.5 });
    expect(
      pointInImage(
        { x: 220, y: 140 },
        { left: 20, top: 40, width: 400, height: 200 },
        { width: 800, height: 400 },
        { x: 0.5, y: 0, width: 0.5, height: 1 },
      ),
    ).toEqual({ x: 0.75, y: 0.5 });
    expect(validCrop({ x: 0.6, y: 0, width: 0.6, height: 1 })).toBe(false);
  });
  it("원본이 바뀌면 과거 crop을 새 이미지에 오적용하지 않고 알 수 없는 namespace를 보존한다", () => {
    const data = {
      url: "/api/assets/first",
      imageView: {
        namespace: IMAGE_VIEW,
        sourceUrl: "/api/assets/first",
        sourceWidth: 800,
        sourceHeight: 400,
        crop: { x: 0.5, y: 0, width: 0.5, height: 1 },
      },
    };
    expect(imageViewBox(imageView(object(data))!)).toBe("400 0 400 400");
    expect(
      imageView(object({ ...data, url: "/api/assets/second" })),
    ).toBeNull();
    expect(
      imageView(
        object({
          ...data,
          imageView: { ...data.imageView, namespace: "external.opaque" },
        }),
      ),
    ).toBeNull();
    expect(data.imageView.namespace).toBe(IMAGE_VIEW);
  });
  it("장치 경로·인증 URL·잘못된 행 범위를 공유 코드 참조에서 거부한다", () => {
    const ref: CodeReference = {
      namespace: CODE_REFERENCE,
      language: "python",
      repository: "https://example.test/team/repo",
      file: "src/main.py",
      startLine: 12,
      endLine: 20,
    };
    expect(validCodeReference(ref)).toBe(true);
    for (const file of [
      "/private/secret",
      "C:\\secret",
      "../secret",
      "src//main.py",
    ])
      expect(validCodeReference({ ...ref, file })).toBe(false);
    for (const repository of [
      "https://token@example.test/repo",
      "https://example.test/repo?token=secret",
      "file:///private/repo",
    ])
      expect(validCodeReference({ ...ref, repository })).toBe(false);
    expect(validCodeReference({ ...ref, startLine: 25 })).toBe(false);
  });
});
