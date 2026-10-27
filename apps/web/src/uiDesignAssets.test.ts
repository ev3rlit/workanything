import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { strFromU8, unzipSync } from "fflate";
import { createUiScreen } from "./progressiveUi";
import {
  UI_DESIGN_CONTEXT_FORMAT,
  uiDesignRuleSha256,
} from "./uiDesignContext";
import {
  UI_DESIGN_ASSETS_FORMAT,
  remapUiDesignRuleAssets,
  uiDesignMarkdownImages,
  uiDesignRuleAssetReferences,
  validateUiDesignRuleAssets,
} from "./uiDesignAssets";
import { portableBundle, readBundle } from "./importExport";
import { insertObject, type DocumentSession } from "./document";
const assets = vi.hoisted(() => new Map<string, Blob>());
vi.mock("./assetSource", () => ({
  readAsset: async (ref: string) => {
    const blob = assets.get(ref);
    if (!blob) throw Error("missing attachment");
    return blob;
  },
}));
vi.mock("./personalStore", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  putPersonalAsset: async (blob: Blob) => {
    const url = "personal-asset:22222222-2222-4222-8222-222222222222";
    assets.set(url, blob);
    return { url };
  },
}));
const data = (text: string) => ({
  designContext: {
    format: UI_DESIGN_CONTEXT_FORMAT,
    rules: {
      deleted: { sourceRevision: null, text, sha256: uiDesignRuleSha256(text) },
    },
  },
});
describe("historical rule attachment locations", () => {
  it("parses image syntax, keeps stale aliases, and never rewrites literal rule bytes", () => {
    const text =
      "![real](/api/assets/original)\n\n![ref][image]\n\n[image]: /api/assets/reference\n\n`![code](/api/assets/secret)`\n\n[link](/api/assets/link)";
    expect([...uiDesignMarkdownImages(text)]).toEqual([
      "/api/assets/original",
      "/api/assets/reference",
    ]);
    const source = {
      ...data(text),
      designRuleAssets: {
        format: UI_DESIGN_ASSETS_FORMAT,
        aliases: {
          "/api/assets/original": "/api/assets/current",
          "/api/assets/old": "/api/assets/retained",
        },
      },
    };
    const mapped = remapUiDesignRuleAssets(source, (ref) =>
      ref.replace("/api/assets/", "/api/snapshots/s/versions/1/assets/"),
    );
    expect(mapped.designContext).toEqual(source.designContext);
    expect([...uiDesignRuleAssetReferences(mapped)]).toEqual([
      "/api/snapshots/s/versions/1/assets/current",
      "/api/snapshots/s/versions/1/assets/retained",
      "/api/snapshots/s/versions/1/assets/reference",
    ]);
    expect(source.designRuleAssets.aliases["/api/assets/original"]).toBe(
      "/api/assets/current",
    );
    const future = {
      format: "workanything.ui-design-rule-assets.v2",
      opaque: ["keep"],
    };
    expect(validateUiDesignRuleAssets(future)).toEqual([]);
    expect(() =>
      remapUiDesignRuleAssets({ designRuleAssets: future }, (ref) => ref),
    ).toThrow("지원하지 않는");
    expect(future.opaque).toEqual(["keep"]);
    expect(
      validateUiDesignRuleAssets({
        format: UI_DESIGN_ASSETS_FORMAT,
        aliases: { "/api/assets/a": "https://private.invalid" },
      }).length,
    ).toBeGreaterThan(0);
  });
  it("bundles a deleted source's bytes and restores via alias while preserving hash, refusing missing bytes", async () => {
    const ref = "personal-asset:11111111-1111-4111-8111-111111111111";
    const screen = createUiScreen("screen");
    screen.data = {
      ...screen.data,
      ...data(`\ufeff# Rule\r\n![old image](${ref})\r\n`),
    };
    assets.set(
      ref,
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
    );
    const doc = new Y.Doc();
    insertObject(doc, screen);
    const session = {
      doc,
      objects: doc.getMap("objects"),
      canvasId: "canvas",
      personal: true,
      auth: { token: "" },
      snapshot: () => ({ objects: [screen], revision: "r", pending: 0 }),
    } as unknown as DocumentSession;
    const context = { session, projectId: "", title: "Historical" };
    const bytes = await portableBundle([screen], context);
    const exported = JSON.parse(strFromU8(unzipSync(bytes)["document.json"]));
    expect(exported.assets).toHaveLength(1);
    expect(exported.objects[0].data.designContext).toEqual(
      screen.data.designContext,
    );
    expect(exported.objects[0].data.designRuleAssets.aliases[ref]).toMatch(
      /^bundle:assets\//,
    );
    const imported = await readBundle(bytes, context);
    expect(imported.objects[0].data.designContext).toEqual(
      screen.data.designContext,
    );
    expect([...uiDesignRuleAssetReferences(imported.objects[0].data)]).toEqual([
      "personal-asset:22222222-2222-4222-8222-222222222222",
    ]);
    assets.delete(ref);
    await expect(portableBundle([screen], context)).rejects.toThrow(
      "원본 첨부를 복원",
    );
    doc.destroy();
  });
});
