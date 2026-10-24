import { describe, expect, it } from "vitest";
import { documentSaveState, NO_CURRENT_DOCUMENT } from "../src/saveState";

describe("current document desktop save observation", () => {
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
