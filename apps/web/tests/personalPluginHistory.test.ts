import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasObject } from "../src/document";

vi.mock("../src/jsonSchemaValidation", () => ({
  // Schema execution itself is covered by the actual Ajv Worker/UI tests.
  validateJsonSchema: vi.fn(async (_schema, data: { count?: unknown }) => ({
    valid: Number.isInteger(data.count),
    errors: Number.isInteger(data.count)
      ? []
      : [{ path: "/count", message: "must be integer" }],
  })),
}));
const original: CanvasObject = {
  id: "opaque-original",
  kind: "plugin:org.workanything.history",
  title: "기존 미설치 원문",
  x: 0,
  y: 0,
  width: 360,
  height: 240,
  z: 0,
  color: "#fff",
  text: "지킬 원문",
  contentVersion: 1,
  data: {
    pluginVersion: "1.0.0",
    count: "정수 스키마와 다른 원문",
    opaque: { keep: true },
  },
};
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  vi.stubGlobal("workanythingPersonal", {
    call: vi.fn(async () => ({
      packages: [
        {
          id: "org.workanything.history",
          packageVersion: "1.0.0",
          hostApiVersion: 1,
          schemaVersion: 1,
          enabled: true,
          installed: true,
          owner: "personal",
          order: 0,
          title: "정수counter",
          fields: [],
          permissions: [],
          assets: [],
          dataSchema: {
            type: "object",
            properties: { count: { type: "integer" } },
            required: ["count"],
          },
        },
      ],
    })),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("개인 확장 확정 원문 복원 경계", () => {
  it("미설치 원문의 삭제도 확정 payload receipt를 남겨 설치 후 undo를 보존한다", async () => {
    const policy = await import("../src/personalPlugins");
    const keys = await policy.validatePersonalPluginSnapshot(
      [],
      [original],
      "canvas-a",
      new Set(),
    );
    expect(keys).toContain(policy.personalPluginHistoryKey(original));
    expect(
      await policy.validatePersonalPluginSnapshot(
        [original],
        [],
        "canvas-a",
        new Set(keys),
      ),
    ).toContain(policy.personalPluginHistoryKey(original));
  });
  it("같은 객체여도 과거에 없던 invalid payload는 허용하지 않는다", async () => {
    const policy = await import("../src/personalPlugins"),
      history = new Set([policy.personalPluginHistoryKey(original)]);
    await expect(
      policy.validatePersonalPluginSnapshot(
        [{ ...original, data: { ...original.data, count: "새 invalid 원문" } }],
        [],
        "canvas-a",
        history,
      ),
    ).rejects.toThrow(/PLUGIN_SCHEMA/);
    await expect(
      policy.validatePersonalPluginSnapshot(
        [original],
        [],
        "canvas-a",
        new Set(),
      ),
    ).rejects.toThrow(/PLUGIN_SCHEMA/);
  });
  it("다른 object ID와 kind 전환에는 과거 receipt를 재사용하지 못한다", async () => {
    const policy = await import("../src/personalPlugins"),
      history = new Set([policy.personalPluginHistoryKey(original)]);
    await expect(
      policy.validatePersonalPluginSnapshot(
        [{ ...original, id: "different-object" }],
        [],
        "canvas-a",
        history,
      ),
    ).rejects.toThrow(/PLUGIN_SCHEMA/);
    await expect(
      policy.validatePersonalPluginSnapshot(
        [{ ...original, kind: "sticky" }],
        [original],
        "canvas-a",
        history,
      ),
    ).rejects.toThrow(/PLUGIN_KIND_IMMUTABLE/);
  });
});
