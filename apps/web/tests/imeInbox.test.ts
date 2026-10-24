import { afterEach, describe, expect, it, vi } from "vitest";
import { ImeInbox } from "../src/imeInbox";

afterEach(() => vi.useRealTimers());
describe("실제 IME와 원격 수신의 경계", () => {
  it("조합 종료 뒤 final input과 같은 키에서 시작한 다음 조합을 기다리고 수신 순서를 유지한다", () => {
    vi.useFakeTimers();
    const apply = vi.fn(),
      resync = vi.fn(),
      idle = vi.fn(),
      owner = Symbol();
    const inbox = new ImeInbox<string>(apply, resync, idle);
    let composing = true;
    inbox.begin(owner, () => composing);
    for (const message of ["sync", "update", "ack", "presence"])
      expect(inbox.receive(message, 10)).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    composing = false;
    inbox.end(owner);
    // Native compositionend can precede final input and the next syllable's start.
    vi.advanceTimersByTime(10);
    composing = true;
    inbox.begin(owner, () => composing);
    vi.advanceTimersByTime(50);
    expect(apply).not.toHaveBeenCalled();
    composing = false;
    inbox.end(owner);
    vi.advanceTimersByTime(32);
    expect(apply.mock.calls.flat()).toEqual([
      "sync",
      "update",
      "ack",
      "presence",
    ]);
    expect(idle).toHaveBeenCalledOnce();
    expect(resync).not.toHaveBeenCalled();
    expect(inbox.receive("next", 10)).toBe(false);
    inbox.destroy();
  });
  it("개수·바이트·시간 상한은 큐를 버리고 재동기화를 한 번 요청하며 조합을 강제 종료하지 않는다", () => {
    vi.useFakeTimers();
    for (const limit of ["messages", "bytes", "time"]) {
      const apply = vi.fn(),
        resync = vi.fn(),
        idle = vi.fn(),
        owner = Symbol();
      let active = true;
      const inbox = new ImeInbox<string>(apply, resync, idle, {
        messages: limit === "messages" ? 1 : 10,
        bytes: 10,
        durationMs: 100,
        settleMs: 5,
      });
      inbox.begin(owner, () => active);
      inbox.receive("first", 5);
      if (limit === "messages") inbox.receive("second", 5);
      else if (limit === "bytes") inbox.receive("oversized", 20);
      else vi.advanceTimersByTime(100);
      inbox.receive("discarded", 1);
      expect(resync).toHaveBeenCalledOnce();
      expect(apply).not.toHaveBeenCalled();
      expect(inbox.held).toBe(true);
      active = false;
      inbox.end(owner);
      vi.advanceTimersByTime(5);
      expect(apply).not.toHaveBeenCalled();
      expect(idle).toHaveBeenCalledOnce();
      inbox.destroy();
    }
  });
  it("누락된 end는 공개 editor 상태가 안전할 때만 복구하고 destroy는 콜백을 남기지 않는다", () => {
    vi.useFakeTimers();
    const apply = vi.fn(),
      idle = vi.fn(),
      inbox = new ImeInbox<string>(apply, vi.fn(), idle),
      owner = Symbol();
    let focusedComposition = true;
    inbox.begin(owner, () => focusedComposition);
    inbox.receive("remote", 6);
    vi.advanceTimersByTime(500);
    expect(apply).not.toHaveBeenCalled();
    focusedComposition = false;
    vi.advanceTimersByTime(282);
    expect(apply).toHaveBeenCalledWith("remote");
    inbox.begin(owner, () => true);
    inbox.receive("unmounted", 9);
    inbox.destroy();
    vi.advanceTimersByTime(40000);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(idle).toHaveBeenCalledTimes(1);
  });
  it("편집기 unmount 이후 settle 전 도착한 메시지도 기존 큐 뒤에서 처리한다", () => {
    vi.useFakeTimers();
    const apply = vi.fn(),
      inbox = new ImeInbox<string>(apply, vi.fn(), vi.fn()),
      owner = Symbol();
    inbox.begin(owner, () => true);
    inbox.receive("before-unmount", 1);
    inbox.end(owner, true);
    expect(inbox.receive("after-unmount", 1)).toBe(true);
    vi.advanceTimersByTime(32);
    expect(apply.mock.calls.flat()).toEqual([
      "before-unmount",
      "after-unmount",
    ]);
    inbox.destroy();
  });
});
