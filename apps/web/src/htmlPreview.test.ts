import { beforeEach, expect, test, vi } from "vitest";
import type { DocumentSession } from "./document";
import {
  createHtmlObject,
  finishHtmlPreview,
  htmlRunSnapshot,
  htmlSourceHash,
  readHtmlPreview,
  requestHtmlPreview,
  saveHtmlPreview,
  startHtmlRun,
  stopHtmlRun,
} from "./htmlPreview";
import { uploadAsset } from "./importExport";
vi.mock("./importExport", () => ({ uploadAsset: vi.fn() }));

const asset = "personal-asset:11111111-1111-4111-8111-111111111111";
const png = "data:image/png;base64,iVBORw0KGgo=";
function fixture() {
  const object = createHtmlObject("<h1>프리뷰</h1>");
  const value = {
    editable: true,
    viewOnly: false,
    personal: true,
    canvasId: "canvas",
    auth: { token: "" },
    snapshot: () => ({ objects: [object] }),
    update: vi.fn(async (_id, patch) => {
      object.data = { ...object.data, ...patch.data };
    }),
  };
  return { object, value, session: value as unknown as DocumentSession };
}
beforeEach(() => vi.mocked(uploadAsset).mockReset());

test("명시한 프리뷰 생성만 임시 실행하고 완료·중지는 원문을 보존한다", () => {
  const { object, session } = fixture();
  expect(htmlRunSnapshot(session, object.id).source).toBeNull();
  requestHtmlPreview(session, object.id);
  const run = htmlRunSnapshot(session, object.id);
  expect(run.previewOnly).toBe(true);
  expect(run.source).toBe(object.text);
  finishHtmlPreview(session, object.id, run.previewRequest);
  expect(htmlRunSnapshot(session, object.id).source).toBeNull();
  expect(object.text).toBe("<h1>프리뷰</h1>");
  startHtmlRun(session, object.id);
  requestHtmlPreview(session, object.id);
  finishHtmlPreview(
    session,
    object.id,
    htmlRunSnapshot(session, object.id).previewRequest,
  );
  expect(htmlRunSnapshot(session, object.id).source).toBe(object.text);
});

test("저장 프리뷰는 첨부 참조와 당시 소스 해시만 좁게 수정한다", async () => {
  const { object, session, value } = fixture();
  object.data.keep = "다른 협업 변경";
  vi.mocked(uploadAsset).mockResolvedValue(asset);
  requestHtmlPreview(session, object.id);
  await saveHtmlPreview(
    session,
    object.id,
    htmlRunSnapshot(session, object.id).previewRequest,
    png,
  );
  expect(readHtmlPreview(object)).toEqual({
    version: 1,
    url: asset,
    sourceHash: await htmlSourceHash(object.text),
  });
  expect(value.update).toHaveBeenCalledWith(object.id, {
    data: { htmlPreview: readHtmlPreview(object) },
  });
  expect(object.data.keep).toBe("다른 협업 변경");
});

test.each(["source", "permission", "stop"])(
  "업로드 중 %s 변경은 기존 프리뷰를 덮어쓰지 않는다",
  async (change) => {
    const { object, session, value } = fixture();
    const previous = { version: 1, url: asset, sourceHash: "a".repeat(64) };
    object.data.htmlPreview = previous;
    vi.mocked(uploadAsset).mockImplementation(async () => {
      if (change === "source") object.text = "수정된 소스";
      if (change === "permission") value.editable = false;
      if (change === "stop") stopHtmlRun(session, object.id);
      return asset;
    });
    requestHtmlPreview(session, object.id);
    await expect(
      saveHtmlPreview(
        session,
        object.id,
        htmlRunSnapshot(session, object.id).previewRequest,
        png,
      ),
    ).rejects.toThrow("저장하지 않았습니다");
    expect(object.data.htmlPreview).toEqual(previous);
    expect(value.update).not.toHaveBeenCalled();
  },
);

test("저장할 PNG가 아닌 데이터와 외부 URL을 거부한다", async () => {
  const { object, session } = fixture();
  requestHtmlPreview(session, object.id);
  await expect(
    saveHtmlPreview(
      session,
      object.id,
      htmlRunSnapshot(session, object.id).previewRequest,
      "data:text/html;base64,PHNjcmlwdD4=",
    ),
  ).rejects.toThrow("프리뷰 이미지");
  object.data.htmlPreview = {
    version: 1,
    url: "https://external.invalid/image.png",
    sourceHash: "a".repeat(64),
  };
  expect(readHtmlPreview(object)).toBeNull();
  expect(uploadAsset).not.toHaveBeenCalled();
});
