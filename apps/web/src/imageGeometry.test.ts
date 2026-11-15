import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { renderHtml } from "./importExport";
import {
  DocumentSession,
  LOCAL_ORIGIN,
  insertObject,
  objectFromMap,
  type CanvasObject,
} from "./document";
import {
  FULL_CROP,
  IMAGE_VIEW,
  fitImageObject,
  imageResize,
} from "./objectViews";

const image: CanvasObject = {
  id: "image",
  kind: "image",
  title: "Image",
  x: 0,
  y: 0,
  width: 600,
  height: 400,
  z: 0,
  color: "#fff",
  text: "",
  contentVersion: 1,
  data: {
    url: "/image.png",
    imageSize: { sourceUrl: "/image.png", width: 1600, height: 900 },
  },
};

function localSession(value = image, role = "admin") {
  const doc = new Y.Doc();
  insertObject(doc, value);
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const session = Object.create(DocumentSession.prototype) as DocumentSession;
  Object.assign(session, {
    doc,
    objects,
    personal: true,
    localViewOnly: false,
    state: { role },
    imageDimensions: new Map(),
    refreshObjects: vi.fn(),
    undoManager: new Y.UndoManager(objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    }),
  });
  return session;
}

describe("이미지 원본 비율과 가상 자르기", () => {
  it("기존 여백 있는 틀을 원본 비율로 표시하고 세로 이미지도 맞춘다", () => {
    expect(fitImageObject(image).height).toBe(337.5);
    expect(fitImageObject(image, { width: 400, height: 1200 }).height).toBe(
      1800,
    );
    expect(fitImageObject({ ...image, kind: "video" })).toEqual({
      ...image,
      kind: "video",
    });
  });
  it("URL이 바뀌면 이전 원본 치수를 적용하지 않는다", () => {
    const changed = { ...image, data: { ...image.data, url: "/new.png" } };
    expect(fitImageObject(changed)).toEqual(changed);
  });
  it("가로·세로 드래그로 확대/축소해도 비율과 최소 크기를 유지한다", () => {
    const fitted = fitImageObject(image);
    expect(imageResize(fitted, 0, 90)).toEqual({ width: 760, height: 427.5 });
    expect(imageResize(fitted, -160, 0)).toEqual({ width: 440, height: 247.5 });
    const small = imageResize(fitted, -1000, -1000);
    expect(small.width).toBeGreaterThanOrEqual(48);
    expect(small.height).toBeGreaterThanOrEqual(40);
    expect(small.width / small.height).toBeCloseTo(16 / 9);
  });
  it("가상 자르기·undo·redo가 원본을 보존하고 틀 비율도 되돌린다", () => {
    const doc = new Y.Doc();
    const map = insertObject(doc, image);
    const undo = new Y.UndoManager(doc.getMap("objects"));
    const cropped = {
      namespace: IMAGE_VIEW,
      sourceUrl: "/image.png",
      sourceWidth: 1600,
      sourceHeight: 900,
      crop: { ...FULL_CROP, width: 0.5 },
    };
    doc.transact(() =>
      (map.get("data") as Y.Map<unknown>).set("imageView", cropped),
    );
    expect(objectFromMap(map).height).toBe(675);
    undo.undo();
    expect(objectFromMap(map).height).toBe(337.5);
    undo.redo();
    expect(objectFromMap(map).height).toBe(675);
    expect(objectFromMap(map).data.url).toBe(image.data.url);
    doc.destroy();
  });
  it("치수 로드는 undo를 만들지 않고 높이 입력도 비율을 유지한다", () => {
    const session = localSession({ ...image, data: { url: "/image.png" } });
    session.observeImageDimensions(image.id, "/image.png", {
      width: 1600,
      height: 900,
    });
    expect(session.undoManager.canUndo()).toBe(false);
    expect(objectFromMap(session.objects.get(image.id)!).height).toBe(337.5);
    session.update(image.id, { height: 450 });
    expect(objectFromMap(session.objects.get(image.id)!).width).toBe(800);
    session.undoManager.undo();
    expect(objectFromMap(session.objects.get(image.id)!).height).toBe(337.5);
    session.doc.destroy();
  });
  it("읽기 전용·잠금·지난 원본의 치수 이벤트는 공유 문서를 변경하지 않는다", () => {
    for (const value of [
      { role: "viewer", locked: false },
      { role: "admin", locked: true },
    ]) {
      const session = localSession(
        { ...image, data: { url: "/image.png", locked: value.locked } },
        value.role,
      );
      const before = Y.encodeStateAsUpdate(session.doc);
      session.observeImageDimensions(image.id, "/image.png", {
        width: 200,
        height: 400,
      });
      session.observeImageDimensions(image.id, "/previous.png", {
        width: 900,
        height: 100,
      });
      expect(Y.encodeStateAsUpdate(session.doc)).toEqual(before);
      session.doc.destroy();
    }
  });
  it("정적 HTML도 원본과 자른 영역의 비율을 출력한다", async () => {
    const url = "data:image/png;base64,AAAA";
    const value = {
      ...image,
      data: {
        ...image.data,
        url,
        imageSize: { sourceUrl: url, width: 1600, height: 900 },
      },
    };
    const context = {
      title: "이미지",
      objects: [value],
      loadAsset: async () => {
        throw Error("내장 이미지");
      },
    };
    const full = await renderHtml([value], context);
    expect(full.box.height).toBe(337.5);
    const cropped = {
      ...value,
      data: {
        ...value.data,
        imageView: {
          namespace: IMAGE_VIEW,
          sourceUrl: url,
          sourceWidth: 1600,
          sourceHeight: 900,
          crop: { ...FULL_CROP, width: 0.5 },
        },
      },
    };
    const partial = await renderHtml([cropped], {
      ...context,
      objects: [cropped],
    });
    expect(partial.box.height).toBe(675);
    expect(partial.html).toContain('viewBox="0 0 800 900"');
  });
});
