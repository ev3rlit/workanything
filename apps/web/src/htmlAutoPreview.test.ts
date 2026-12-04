import { afterEach, expect, test, vi } from "vitest";
import type { DocumentSession } from "./document";
import {
  createHtmlObject,
  htmlRunSnapshot,
  htmlSourceHash,
} from "./htmlPreview";
import {
  automaticHtmlPreview,
  cancelAutomaticHtmlPreview,
  finishAutomaticHtmlPreview,
  queueAutomaticHtmlPreview,
  saveAutomaticHtmlPreview,
} from "./htmlAutoPreview";
import { uploadAsset } from "./importExport";
vi.mock("./importExport", () => ({ uploadAsset: vi.fn() }));
const disposals: (() => void)[] = [];
const asset = "personal-asset:11111111-1111-4111-8111-111111111111";
function fixture() {
  const object = createHtmlObject("<p>자동 프리뷰</p>");
  object.data = {}; // Existing documents use automatic preview generation.
  const value = {
    editable: true,
    viewOnly: false,
    personal: true,
    canvasId: "canvas",
    auth: { token: "" },
    snapshot: () => ({ objects: [object] }),
    updateGeneratedHtmlPreview: vi.fn(),
  };
  const session = value as unknown as DocumentSession;
  disposals.push(() => cancelAutomaticHtmlPreview(session, object.id, "owner"));
  return { object, session, value };
}
afterEach(async () => {
  disposals.splice(0).forEach((dispose) => dispose());
  await Promise.resolve();
  vi.mocked(uploadAsset).mockReset();
});

test("여러 오브젝트는 직렬 처리하고 동일 해시의 중복·실패 자동 재시도를 막는다", async () => {
  const a = fixture(),
    b = fixture();
  queueAutomaticHtmlPreview(a.session, a.object, "a", "owner");
  queueAutomaticHtmlPreview(b.session, b.object, "b", "owner");
  const first = automaticHtmlPreview(a.session, a.object.id)!;
  expect(first).not.toBeNull();
  expect(automaticHtmlPreview(b.session, b.object.id)).toBeNull();
  queueAutomaticHtmlPreview(a.session, a.object, "a", "owner");
  expect(automaticHtmlPreview(a.session, a.object.id)).toBe(first);
  finishAutomaticHtmlPreview(a.session, a.object.id, first, "실패");
  await Promise.resolve();
  expect(automaticHtmlPreview(b.session, b.object.id)).not.toBeNull();
  queueAutomaticHtmlPreview(a.session, a.object, "a", "remounted-owner");
  cancelAutomaticHtmlPreview(b.session, b.object.id, "owner");
  await Promise.resolve();
  expect(automaticHtmlPreview(a.session, a.object.id)).toBeNull();
});

test("비활성 취소는 재시도 가능하고 일반 게임 실행 상태를 바꾸지 않는다", async () => {
  const { session, object } = fixture();
  const before = htmlRunSnapshot(session, object.id);
  queueAutomaticHtmlPreview(session, object, "a", "owner");
  cancelAutomaticHtmlPreview(session, object.id, "owner");
  queueAutomaticHtmlPreview(session, object, "a", "owner");
  expect(automaticHtmlPreview(session, object.id)).not.toBeNull();
  expect(htmlRunSnapshot(session, object.id).source).toBe(before.source);
  expect(htmlRunSnapshot(session, object.id).generation).toBe(
    before.generation,
  );
});

test("자동 뷰포트와 소스 크기를 제한한다", () => {
  const { session, object } = fixture();
  object.width = 20_000;
  object.height = 10_000;
  queueAutomaticHtmlPreview(session, object, "a", "owner");
  const job = automaticHtmlPreview(session, object.id)!;
  expect(Math.max(job.width, job.height)).toBeLessThanOrEqual(1600);
  expect(job.width * job.height).toBeLessThanOrEqual(1_500_000);
  cancelAutomaticHtmlPreview(session, object.id, "owner");
  object.text = "a".repeat(1_000_001);
  queueAutomaticHtmlPreview(session, object, "b", "owner");
  expect(automaticHtmlPreview(session, object.id)).toBeNull();
  expect(htmlRunSnapshot(session, object.id).previewError).toContain(
    "1,000,000",
  );
});

test("자동 저장은 derived 메서드를 쓰며 업로드 중 최신 소스가 바뀌면 적용하지 않는다", async () => {
  const { session, object, value } = fixture();
  queueAutomaticHtmlPreview(session, object, "a", "owner");
  const job = automaticHtmlPreview(session, object.id)!;
  vi.mocked(uploadAsset).mockResolvedValue(asset);
  await saveAutomaticHtmlPreview(
    session,
    object.id,
    job,
    "data:image/png;base64,iVBORw0KGgo=",
  );
  expect(value.updateGeneratedHtmlPreview).toHaveBeenCalledWith(
    object.id,
    object.text,
    { version: 1, url: asset, sourceHash: await htmlSourceHash(object.text) },
  );
  value.updateGeneratedHtmlPreview.mockClear();
  vi.mocked(uploadAsset).mockImplementation(async () => {
    object.text = "새 소스";
    return asset;
  });
  await expect(
    saveAutomaticHtmlPreview(
      session,
      object.id,
      job,
      "data:image/png;base64,iVBORw0KGgo=",
    ),
  ).rejects.toThrow("이전 프리뷰");
  expect(value.updateGeneratedHtmlPreview).not.toHaveBeenCalled();
});
