import { describe, it, expect } from "vitest";
import { categories } from "@workanything/ade-sdk/catalog";
import { block } from "../model";
import { make, parseEdition, publish, readPublication } from "./catalog";

const identity = {
  namespace: "workanything.ade.pack.v1",
  id: "sim.telemetry",
  version: "2.1.0",
  title: "관측",
};
describe("distribution units", () => {
  it.each(categories)(
    "%s survives a canonical round trip but modifying its component invalidates the digest",
    async (kind) => {
      const p = await publish({ ...identity, component: make(kind, "관측") });
      expect(await readPublication(JSON.parse(JSON.stringify(p)))).toEqual(p);
      await expect(
        readPublication({
          ...p,
          edition: { ...p.edition, title: "다른 이름" },
        }),
      ).rejects.toThrow("해시");
    },
  );
  it("captures only shareable instructions and does not carry agent history or approvals", () => {
    const source = block("agent", 0, 0, 1, {
      memory: "PRIVATE",
      budget: 120,
      instructions: "분석",
      runs: { anything: "PRIVATE" },
    });
    const value = make("agent", "분석가", source);
    expect(JSON.stringify(value)).not.toMatch(/PRIVATE|budget|runs/);
    expect(value).toMatchObject({ instructions: "분석" });
    expect(() =>
      parseEdition({ ...identity, component: { ...value, memory: "PRIVATE" } }),
    ).toThrow();
  });
  it("refuses hidden references, incompatible versions, invalid intervals and nested packs", () => {
    for (const patch of [
      { id: "local" },
      { version: "1" },
      { version: "1.0.00" },
      { version: "0.1.0-." },
      { version: "0.2.0", extra: true },
      { component: { kind: "inspector", min: 12, max: 8, step: 1 } },
      {
        component: {
          kind: "integration",
          scale: 2,
          offset: 1,
          url: "file:///hidden",
        },
      },
      {
        component: {
          kind: "domain",
          items: [{ title: "nest", component: make("domain", "x") }],
        },
      },
    ])
      expect(() =>
        parseEdition({
          ...identity,
          component: make("renderer", "r"),
          ...patch,
        }),
      ).toThrow();
  });
});

it("does not mistake an unrelated plugin claiming the same edition for a shelf renderer", async () => {
  const { matchesFactory, packageManifest } = await import("./store");
  const { sha256 } = await import("../model");
  const edition = parseEdition({
    ...identity,
    component: make("renderer", "r"),
  });
  const raw = packageManifest(edition);
  const assets = await Promise.all(
    raw.assets.map(async ({ text, path, mime }) => ({
      path,
      mime,
      sha256: await sha256(text),
      bytes: new TextEncoder().encode(text).byteLength,
    })),
  );
  const manifest = { ...raw, assets };
  expect(await matchesFactory({ ...manifest }, edition)).toBe(true);
  for (const patch of [
    { assets: [{ ...manifest.assets[0], sha256: "0".repeat(64) }] },
    { permissions: ["document.read", "document.write"] },
    { channels: {} },
    { defaults: { spec: { kind: "other" } } },
    { renderer: undefined },
    { migrations: [{}] },
  ])
    expect(await matchesFactory({ ...manifest, ...patch }, edition)).toBe(
      false,
    );
});
