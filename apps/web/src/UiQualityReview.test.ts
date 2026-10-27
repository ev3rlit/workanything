import { describe, expect, it, vi } from "vitest";
import { createUiQualityNotesWriter } from "./UiQualityReview";

const deferred = () => {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

describe("private quality notes save recovery", () => {
  it("retains latest edits after failure, pauses queued saves and retries only the newest notes", async () => {
    const gate = deferred(),
      write = vi
        .fn()
        .mockReturnValueOnce(gate.promise)
        .mockResolvedValue(undefined);
    const writer = createUiQualityNotesWriter(
      "quality-failure",
      {},
      write,
      () => {},
    );
    writer.update({ hierarchy: "첫 입력" });
    writer.update({ hierarchy: "대기 중 추가 입력" });
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    gate.reject(Error("disk full"));
    await vi.waitFor(() => expect(writer.snapshot().saving).toBe(false));
    writer.update({ hierarchy: "최신 실패 복구 입력\r\n  " });
    expect(write).toHaveBeenCalledTimes(1);
    expect(writer.snapshot()).toMatchObject({
      notes: { hierarchy: "최신 실패 복구 입력\r\n  " },
      dirty: true,
      paused: true,
      error: "disk full",
      saved: false,
    });
    await writer.retry();
    expect(write).toHaveBeenLastCalledWith("quality-failure", {
      format: "workanything.ui-quality-notes.v1",
      notes: { hierarchy: "최신 실패 복구 입력\r\n  " },
    });
    expect(writer.snapshot()).toMatchObject({
      dirty: false,
      paused: false,
      saved: true,
      error: "",
    });
    writer.dispose();
  });
  it("serializes remounts of the same scope and never retries disposed scope writers", async () => {
    const gate = deferred(),
      values: string[] = [];
    const write = vi.fn(
      async (_key: string, value: { notes: { hierarchy?: string } }) => {
        if (!values.length) {
          values.push("old-start");
          await gate.promise;
        }
        values.push(value.notes.hierarchy ?? "");
      },
    );
    const old = createUiQualityNotesWriter(
      "quality-scope",
      {},
      write,
      () => {},
    );
    old.update({ hierarchy: "old" });
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    old.update({ hierarchy: "old-queued" });
    old.dispose();
    const current = createUiQualityNotesWriter(
      "quality-scope",
      {},
      write,
      () => {},
    );
    current.update({ hierarchy: "new" });
    await old.retry();
    expect(write).toHaveBeenCalledTimes(1);
    gate.resolve();
    await vi.waitFor(() => expect(current.snapshot().saving).toBe(false));
    expect(values).toEqual(["old-start", "old", "new"]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(current.snapshot()).toMatchObject({
      notes: { hierarchy: "new" },
      dirty: false,
    });
    current.dispose();
  });
  it("keeps edits made during explicit retry dirty without starting another automatic write", async () => {
    const gate = deferred(),
      write = vi
        .fn()
        .mockRejectedValueOnce(Error("offline"))
        .mockReturnValueOnce(gate.promise)
        .mockResolvedValue(undefined);
    const writer = createUiQualityNotesWriter(
      "quality-retry-edit",
      {},
      write,
      () => {},
    );
    writer.update({ consistency: "실패한 입력" });
    await vi.waitFor(() => expect(writer.snapshot().saving).toBe(false));
    const retry = writer.retry();
    writer.update({ consistency: "재시도 도중 최신 입력" });
    gate.resolve();
    await retry;
    expect(write).toHaveBeenCalledTimes(2);
    expect(writer.snapshot()).toMatchObject({
      notes: { consistency: "재시도 도중 최신 입력" },
      dirty: true,
      paused: true,
      error: "",
    });
    await writer.retry();
    expect(write).toHaveBeenCalledTimes(3);
    expect(writer.snapshot().dirty).toBe(false);
    writer.dispose();
  });
});
