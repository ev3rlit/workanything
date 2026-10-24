import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("./personalStore", () => ({
  getPersonalTransfer: storage.get,
  setPersonalTransfer: storage.set,
  deletePersonalTransfer: storage.remove,
}));
import {
  clearUiDraft,
  restoreUiDraft,
  saveUiDraft,
  uiLocalSnapshot,
  updateUiLocal,
  type UiDraft,
} from "./progressiveSession";

let nextKey = 0;
const key = () => `private-draft-test-${++nextKey}`;
function draft(runId = "run-1"): UiDraft {
  const screen = readScreen(createUiScreen("screen-one"))!;
  return {
    runId,
    baseRevision: "1",
    baseScreen: JSON.stringify(screen),
    screen,
    status: "ready",
    source: "fixture",
    capability: "patch-stream",
    errors: [],
    events: [],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  storage.records.clear();
  storage.get
    .mockReset()
    .mockImplementation(async (k: string) =>
      structuredClone(storage.records.get(k) ?? null),
    );
  storage.set
    .mockReset()
    .mockImplementation(async (k: string, value: unknown) => {
      storage.records.set(k, structuredClone(value));
    });
  storage.remove.mockReset().mockImplementation(async (k: string) => {
    storage.records.delete(k);
  });
});

describe("Private UI draft persistence lifecycle", () => {
  it("serializes clear after pending writes and rejects a retired run's late publication", async () => {
    const k = key(),
      pending = deferred<void>(),
      first = draft();
    storage.set.mockImplementationOnce(async (name: string, value: unknown) => {
      await pending.promise;
      storage.records.set(name, structuredClone(value));
    });
    const write = saveUiDraft(k, first);
    await Promise.resolve();
    const clear = clearUiDraft(k, first.runId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    await saveUiDraft(k, { ...first, status: "canceled" });
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    pending.resolve();
    await Promise.all([write, clear]);
    expect(storage.records.has(k)).toBe(false);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    await restoreUiDraft(k, first.screen.screenId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
  });
  it("cannot restore a stale in-flight read after clear or a new run", async () => {
    const k = key(),
      pending = deferred<unknown>(),
      old = draft();
    storage.get.mockImplementationOnce(() => pending.promise);
    const restoring = restoreUiDraft(k, old.screen.screenId);
    await Promise.resolve();
    await clearUiDraft(k, old.runId);
    const replacement = draft("new-run");
    await saveUiDraft(k, replacement);
    pending.resolve(old);
    await restoring;
    expect(uiLocalSnapshot(k).draft?.runId).toBe("new-run");
    await clearUiDraft(k, old.runId);
    expect(uiLocalSnapshot(k).draft?.runId).toBe("new-run");
    expect((storage.records.get(k) as UiDraft).runId).toBe("new-run");
  });
  it("shows the original without deleting or re-restoring the preserved draft", async () => {
    const k = key(),
      value = draft();
    await saveUiDraft(k, value);
    updateUiLocal(k, { previewDraft: false });
    await restoreUiDraft(k, value.screen.screenId);
    expect(uiLocalSnapshot(k).draft?.runId).toBe(value.runId);
    expect(uiLocalSnapshot(k).previewDraft).toBe(false);
    expect(storage.remove).not.toHaveBeenCalled();
    updateUiLocal(k, { previewDraft: true });
    expect(uiLocalSnapshot(k).draft?.screen).toEqual(value.screen);
  });
  it("restores an interrupted empty or partial safe draft as canceled", async () => {
    for (const root of ["", "layout"]) {
      const k = key(),
        value = draft();
      value.status = "streaming";
      value.screen.ui = {
        root,
        elements: root
          ? {
              layout: {
                type: "Stack",
                props: {},
                children: ["not-received-yet"],
              },
            }
          : {},
      };
      storage.records.set(k, value);
      await restoreUiDraft(k, "screen-one");
      expect(uiLocalSnapshot(k).draft?.status).toBe("canceled");
      expect(uiLocalSnapshot(k).draft?.screen.ui).toEqual(value.screen.ui);
    }
  });
  it("rejects malformed, unsafe, foreign-screen and oversized recovery records without deleting them", async () => {
    const unsafe = draft();
    unsafe.screen.ui.elements.button.props.onClick = "fetch('/api')";
    for (const value of [
      "wrong",
      { screen: null },
      { ...draft(), events: [{}] },
      { ...draft(), errors: [4] },
      { ...draft(), baseScreen: "not JSON" },
      unsafe,
      { ...draft(), screen: { ...draft().screen, screenId: "another-screen" } },
      { ...draft(), baseScreen: "x".repeat(900001) },
    ]) {
      const k = key();
      storage.records.set(k, value);
      await expect(restoreUiDraft(k, "screen-one")).rejects.toThrow(
        /보존 초안/,
      );
      expect(uiLocalSnapshot(k).draft).toBeUndefined();
      expect(storage.records.get(k)).toEqual(value);
    }
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it("reports a failed deletion and does not revive the applied draft in the active session", async () => {
    const k = key(),
      value = draft();
    await saveUiDraft(k, value);
    storage.remove.mockRejectedValueOnce(new Error("offline owner"));
    await expect(clearUiDraft(k, value.runId)).rejects.toThrow("offline owner");
    await Promise.resolve();
    await restoreUiDraft(k, value.screen.screenId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    expect(uiLocalSnapshot(k).storageError).toContain("갱신하지 못했습니다");
    expect(storage.records.has(k)).toBe(true);
  });
});
