import { describe, expect, it } from "vitest";
import {
  documentSaveState,
  NO_CURRENT_DOCUMENT,
  quietSaveState,
} from "../src/saveState";

describe("current document desktop save observation", () => {
  const healthy = {
    connection: "online" as const,
    pending: 0,
    localReady: true,
    localStored: true,
    localError: "",
    error: "",
  };
  it("정상 저장만 조용히 두며 개인 저장은 협업 연결을 요구하지 않는다", () => {
    expect(quietSaveState(healthy, false)).toBe(true);
    expect(quietSaveState({ ...healthy, connection: "offline" }, true)).toBe(
      true,
    );
    expect(quietSaveState({ ...healthy, connection: "offline" }, false)).toBe(
      false,
    );
  });
  it.each([
    { pending: 1 },
    { localReady: false },
    { localStored: false },
    { localError: "disk full" },
    { error: "connection failed" },
  ])("대기·준비·실패 상태는 숨기지 않는다: %j", (patch) => {
    expect(quietSaveState({ ...healthy, ...patch }, true)).toBe(false);
    expect(quietSaveState({ ...healthy, ...patch }, false)).toBe(false);
  });
  it("관찰한 개인 저장 완료를 협업 서버 연결과 분리한다", () => {
    expect(
      JSON.parse(
        documentSaveState({
          mode: "personal",
          connection: "offline",
          pending: 0,
          localReady: true,
          localStored: true,
          localError: "",
        }),
      ),
    ).toMatchObject({
      mode: "personal",
      connection: "offline",
      localStored: true,
    });
  });
  it("keeps pending and device persistence independent of connection wording", () => {
    for (const connection of [
      "online",
      "offline",
      "connecting",
      "denied",
    ] as const) {
      expect(
        JSON.parse(
          documentSaveState({
            connection,
            pending: 2,
            localReady: true,
            localStored: false,
            localError: "기기 저장 오류 · 로컬 진단",
          }),
        ),
      ).toEqual({
        version: 1,
        kind: "document",
        connection,
        pending: 2,
        localReady: true,
        localStored: false,
        localError: true,
      });
    }
  });
  it("distinguishes an explicit document-free view from an unknown or loading document", () => {
    expect(JSON.parse(NO_CURRENT_DOCUMENT)).toEqual({
      version: 1,
      kind: "none",
    });
    expect(
      JSON.parse(
        documentSaveState({
          connection: "connecting",
          pending: 0,
          localReady: false,
          localStored: false,
          localError: "",
        }),
      ),
    ).toEqual({
      version: 1,
      kind: "document",
      connection: "connecting",
      pending: 0,
      localReady: false,
      localStored: false,
      localError: false,
    });
  });
});
