import { expect, it } from "vitest";
import type { CanvasObject } from "../src/document";
import {
  effectFingerprint,
  legacyEffectFingerprint,
  effectSnapshotState,
} from "../src/effectSnapshot";
const node = (): CanvasObject => ({
  id: "shader",
  kind: "shader",
  title: "Shader",
  x: 0,
  y: 0,
  width: 120,
  height: 80,
  z: 0,
  color: "#ffffff",
  text: "void mainImage(out vec4 c,in vec2 p){c=vec4(1.0);}",
  data: { shader: { namespace: "workanything.shader.v1", uniforms: {} } },
  contentVersion: 1,
});
it("normalizes absent/null parent fields without collapsing arbitrary plugin data", async () => {
  const a = node(),
    b = { ...node(), parentId: null } as unknown as CanvasObject;
  expect(await effectFingerprint(a, [a])).toBe(await effectFingerprint(b, [b]));
  a.data.custom = { parentId: null };
  expect(await effectFingerprint(a, [a])).not.toBe(
    await effectFingerprint(b, [b]),
  );
});
it("keeps old exact fingerprints fresh without rewriting their metadata or asset", async () => {
  const a = { ...node(), parentId: null } as unknown as CanvasObject;
  const old = await legacyEffectFingerprint(a, [a]);
  expect(old).not.toBe(await effectFingerprint(a, [a]));
  a.data.effectSnapshot = {
    namespace: "workanything.effect-snapshot.v1",
    url: "/api/assets/original",
    assetId: "original",
    fingerprint: old,
  };
  const before = JSON.stringify(a.data.effectSnapshot);
  expect(await effectSnapshotState(a, [a])).toBe("fresh");
  expect(JSON.stringify(a.data.effectSnapshot)).toBe(before);
  a.text += "// source changed";
  expect(await effectSnapshotState(a, [a])).toBe("stale");
});
it("version two snapshots use normalized fingerprints and become stale after source edits", async () => {
  const a = node();
  const fingerprint = await effectFingerprint(a, [a]);
  a.data.effectSnapshot = {
    namespace: "workanything.effect-snapshot.v1",
    fingerprintVersion: 2,
    fingerprint,
    url: "/api/assets/native",
  };
  expect(await effectSnapshotState(a, [a])).toBe("fresh");
  a.text += "// changed";
  expect(await effectSnapshotState(a, [a])).toBe("stale");
});
