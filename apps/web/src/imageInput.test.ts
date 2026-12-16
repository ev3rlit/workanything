import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeImageInput,
  imageInputBlob,
  needsImageInput,
  prepareImageInput,
} from "./imageInput";
import {
  DocumentSession,
  insertObject,
  objectFromMap,
  type CanvasObject,
} from "./document";
import * as Y from "yjs";
import * as api from "./api";
import { LOCAL_ORIGIN } from "./document";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1cAAAAASUVORK5CYII=";
const image = (url = png): CanvasObject => ({
  id: "i",
  kind: "image",
  title: "image",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  z: 0,
  color: "",
  text: "",
  contentVersion: 1,
  data: {
    url,
    imageSize: { sourceUrl: url, width: 1, height: 1 },
    imageView: {
      namespace: "workanything.image-view.v1",
      sourceUrl: url,
      sourceWidth: 1,
      sourceHeight: 1,
      crop: { x: 0, y: 0, width: 0.5, height: 1 },
    },
  },
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("Base64 image ingress", () => {
  it("업로드 중 동료 변경과 세션 종료는 적용을 취소하며 파일 세션을 유지한다", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 1, height: 1, close: vi.fn() }),
    );
    const doc = new Y.Doc(),
      old = image("https://example.test/old.png");
    insertObject(doc, old);
    const objects = doc.getMap<Y.Map<unknown>>("objects");
    const session = Object.create(DocumentSession.prototype) as DocumentSession;
    Object.assign(session, {
      doc,
      objects,
      personal: true,
      canvasId: "canvas",
      auth: { scope: "personal", token: "", projectSession: "file-a" },
      state: { role: "admin" },
      imageDimensions: new Map(),
      undoManager: new Y.UndoManager(objects, {
        trackedOrigins: new Set([LOCAL_ORIGIN]),
      }),
    });
    let resolve!: (value: { id: string; url: string }) => void;
    const upload = vi.spyOn(api, "uploadSessionAsset").mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = session.update("i", { data: { url: png } });
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    expect(upload.mock.calls[0][2].auth.projectSession).toBe("file-a");
    session.update("i", { title: "동료 변경" });
    resolve({ id: "new", url: "personal-asset:new" });
    await expect(pending).rejects.toThrow("오브젝트가 변경");
    expect(objectFromMap(objects.get("i")!)).toMatchObject({
      title: "동료 변경",
      data: { url: old.data.url },
    });
    upload.mockClear();
    const closing = session.update("i", { data: { url: png } });
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    Object.assign(session, { disposed: true });
    resolve({ id: "new", url: "personal-asset:new" });
    await expect(closing).rejects.toThrow("적용을 취소");
    expect(objectFromMap(objects.get("i")!).data.url).toBe(old.data.url);
    doc.destroy();
  });
  it("validates strict Base64 and MIME without widening links", () => {
    expect(imageInputBlob(png).type).toBe("image/png");
    for (const value of [
      png.replace("image/png", "image/jpeg"),
      "data:text/html;base64,SGk=",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/png;base64,broken!",
      png + "\n",
      "data:image/png;base64," + "A".repeat(12 * 1024 * 1024),
    ])
      expect(() => imageInputBlob(value)).toThrow();
    expect(needsImageInput(image("https://example.test/image.png"))).toBe(
      false,
    );
  });
  it("sizes a pasted image with the validated bitmap, preserving its aspect ratio and original", async () => {
    const close = vi.fn(),
      decode = vi.fn().mockResolvedValue({ width: 1280, height: 720, close });
    vi.stubGlobal("createImageBitmap", decode);
    const save = vi.fn().mockResolvedValue("personal-asset:quick");
    const original = image(),
      size = { width: original.width, height: original.height };
    const result = await prepareImageInput(original, save, undefined, {
      width: 480,
      height: 360,
    });
    expect(result).toMatchObject({
      width: 480,
      height: 270,
      data: { url: "personal-asset:quick" },
    });
    expect(original).toMatchObject(size);
    expect(decode).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
  });
  it("decodes before one attachment save and rewrites crop/size refs", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 1, height: 1, close }),
    );
    const save = vi.fn().mockResolvedValue("personal-asset:123"),
      original = image();
    const result = await prepareImageInput(original, save);
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("data:image");
    expect(result.data.imageView).toMatchObject({
      sourceUrl: "personal-asset:123",
      crop: { width: 0.5 },
    });
    expect(original.data.url).toBe(png);
    expect(close).toHaveBeenCalledOnce();
  });
  it("rejects decoder errors, pixels, storage failures without editing the input", async () => {
    const original = image();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockRejectedValue(Error("decode")),
    );
    const save = vi.fn();
    await expect(prepareImageInput(original, save)).rejects.toThrow("디코딩");
    expect(save).not.toHaveBeenCalled();
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 8193, height: 1, close }),
    );
    await expect(decodeImageInput(png)).rejects.toThrow("픽셀");
    expect(close).toHaveBeenCalledOnce();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 1, height: 1, close }),
    );
    await expect(
      prepareImageInput(original, async () => {
        throw Error("disk full");
      }),
    ).rejects.toThrow("disk full");
    expect(original.data.url).toBe(png);
  });
  it("legacy data and dimension observation stay read only, even in an editable canvas", async () => {
    const value = image(),
      save = vi.fn();
    expect(await prepareImageInput(value, save, value)).toBe(value);
    expect(save).not.toHaveBeenCalled();
    const doc = new Y.Doc();
    insertObject(doc, value);
    const objects = doc.getMap<Y.Map<unknown>>("objects");
    const session = Object.create(DocumentSession.prototype) as DocumentSession;
    Object.assign(session, {
      doc,
      objects,
      personal: true,
      state: { role: "admin" },
      imageDimensions: new Map(),
      refreshObjects: vi.fn(),
    });
    const before = Y.encodeStateAsUpdate(doc);
    session.observeImageDimensions("i", png, { width: 300, height: 200 });
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    expect(objectFromMap(objects.get("i")!).data.url).toBe(png);
    doc.destroy();
  });
});

it("일반 링크 URL 검사는 data:를 계속 거부한다", async () => {
  vi.stubGlobal("location", { origin: "https://canvas.test" });
  const { safeUrl } = await import("./content");
  expect(safeUrl(png)).toBeNull();
  expect(safeUrl("data:text/html;base64,SGk=")).toBeNull();
  expect(safeUrl("https://example.test/image.png")).toBe(
    "https://example.test/image.png",
  );
  expect(safeUrl("personal-asset:00000000-0000-0000-0000-000000000000")).toBe(
    "personal-asset:00000000-0000-0000-0000-000000000000",
  );
});
