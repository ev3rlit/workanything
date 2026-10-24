import { describe, expect, it, vi } from "vitest";
import type { DocumentSession } from "./document";
const storage = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  return {
    values,
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    }),
  };
});
vi.mock("./personalStore", () => ({
  getPersonalTransfer: storage.get,
  setPersonalTransfer: storage.set,
}));
import {
  clearIdeCellDraft,
  ideDraftKey,
  ideDraftSnapshot,
  restoreIdeDrafts,
  retryIdeDraftSave,
  saveIdeCellDraft,
  waitIdeDraftWrites,
} from "./canvasIdeDrafts";

describe("private IDE cell recovery", () => {
  it("scopes recovery by authority, user, canvas, view and file", () => {
    const session = (serverUrl: string, userId: string, canvasId = "canvas") =>
      ({
        auth: { scope: "team", serverUrl, user: { id: userId } },
        canvasId,
      }) as unknown as DocumentSession;
    const a = ideDraftKey(session("http://one.test", "a"), "view", "file");
    expect(a).not.toBe(
      ideDraftKey(session("http://two.test", "a"), "view", "file"),
    );
    expect(a).not.toBe(
      ideDraftKey(session("http://one.test", "b"), "view", "file"),
    );
    expect(a).not.toBe(
      ideDraftKey(session("http://one.test", "a", "other"), "view", "file"),
    );
    expect(a).not.toBe(
      ideDraftKey(session("http://one.test", "a"), "other", "file"),
    );
    expect(a).not.toBe(
      ideDraftKey(session("http://one.test", "a"), "view", "other"),
    );
  });
  it("restores a stale draft without applying it to the canonical file", async () => {
    const key = "restore-test",
      saved = {
        version: 1,
        drafts: {
          "0:1": {
            source: "name,value\r\nA,1\r\n",
            value: "draft 9",
            updatedAt: "2026-10-24T00:00:00Z",
          },
        },
      };
    storage.values.set(key, saved);
    await restoreIdeDrafts(key);
    expect(ideDraftSnapshot(key).drafts["0:1"].value).toBe("draft 9");
    expect(storage.values.get(key)).toEqual(saved);
    expect(ideDraftSnapshot(key).blocked).toBe(false);
  });
  it("serializes save and clear so a queued write cannot resurrect applied input", async () => {
    const key = "ordered-test";
    await restoreIdeDrafts(key);
    saveIdeCellDraft(key, "0:1", "name,value\nA,1\n", "2");
    clearIdeCellDraft(key, "0:1");
    await waitIdeDraftWrites(key);
    expect(storage.values.get(key)).toEqual({ version: 1, drafts: {} });
    expect(ideDraftSnapshot(key).pending).toBe(false);
  });
  it("preserves an unreadable record and blocks automatic overwriting", async () => {
    const key = "malformed-test",
      saved = { version: 99, original: "보존" };
    storage.values.set(key, saved);
    await restoreIdeDrafts(key);
    expect(ideDraftSnapshot(key).blocked).toBe(true);
    expect(() => saveIdeCellDraft(key, "0:1", "a,b", "new")).toThrow(
      "준비되지",
    );
    expect(storage.values.get(key)).toEqual(saved);
  });
  it("keeps in-memory recovery and reports a failed write before allowing retry", async () => {
    const key = "failure-test";
    await restoreIdeDrafts(key);
    storage.set.mockRejectedValueOnce(Error("quota"));
    saveIdeCellDraft(key, "0:1", "a,b", "미저장 값");
    await waitIdeDraftWrites(key);
    expect(ideDraftSnapshot(key).drafts["0:1"].value).toBe("미저장 값");
    expect(ideDraftSnapshot(key).error).toContain("저장하지 못했습니다");
    retryIdeDraftSave(key);
    await waitIdeDraftWrites(key);
    expect(ideDraftSnapshot(key).error).toBe("");
    expect((storage.values.get(key) as any).drafts["0:1"].value).toBe(
      "미저장 값",
    );
  });
});
