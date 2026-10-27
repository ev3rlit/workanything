import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { strFromU8, unzipSync } from "fflate";
import { createUiScreen, readScreen } from "./progressiveUi";
import {
  DocumentSession,
  insertObject,
  objectFromMap,
  LOCAL_ORIGIN,
  type CanvasObject,
} from "./document";
import {
  dependencyClosure,
  remapObjects,
  portableBundle,
  validateImport,
} from "./importExport";
import {
  UI_DESIGN_CONTEXT_FORMAT,
  UI_DESIGN_RULE_LIMITS,
  uiDesignRuleSha256,
  validateUiDesignContext,
  validateObjectUiDesignContext,
  readUiDesignContext,
  isSupportedUiDesignContext,
  requireSupportedUiDesignContext,
  type UiDesignContextV1,
} from "./uiDesignContext";

const context = (
  text = "# 문화센터\r\n원문을 유지합니다.\r\n",
): UiDesignContextV1 => ({
  format: UI_DESIGN_CONTEXT_FORMAT,
  rules: {
    "문서-id": {
      sourceRevision: null,
      sha256: createHash("sha256").update(text, "utf8").digest("hex"),
      text,
    },
  },
});
function localSession(object: CanvasObject): DocumentSession {
  const doc = new Y.Doc();
  insertObject(doc, object);
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const session = Object.create(DocumentSession.prototype);
  Object.assign(session, {
    doc,
    objects,
    personal: true,
    localViewOnly: false,
    state: { role: "admin" },
    undoManager: new Y.UndoManager(objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    }),
  });
  return session;
}
describe("shared design rule metadata validation", () => {
  it("preserves exact UTF-8 including BOM/CRLF and checks against an independent SHA implementation", () => {
    for (const text of [
      "\ufeff# 한글 규칙\r\n공백 유지  \r\n",
      "",
      "🌱 수업",
      "e\u0301",
    ]) {
      const value = context(text);
      expect(validateUiDesignContext(value)).toEqual([]);
      expect(uiDesignRuleSha256(text)).toBe(
        createHash("sha256").update(text, "utf8").digest("hex"),
      );
      const read = readUiDesignContext(value);
      expect(read.status).toBe("supported");
      if (read.status === "supported") {
        expect(read.context).toEqual(value);
        expect(read.context).not.toBe(value);
      }
    }
    const bad = context();
    bad.rules["문서-id"].text = "\ud800";
    expect(validateUiDesignContext(bad).join()).toContain("UTF-8");
    expect(() => uiDesignRuleSha256("\ud800")).toThrow("UTF-8");
  });
  it("distinguishes absent, explicit null, supported, unknown version and malformed known version", () => {
    expect(readUiDesignContext(undefined)).toEqual({ status: "absent" });
    expect(requireSupportedUiDesignContext(undefined)).toBeUndefined();
    expect(validateUiDesignContext(null).length).toBeGreaterThan(0);
    const future = {
      format: "workanything.ui-design-context.v2",
      rules: { future: { objectId: "literal", bytes: [1, 2, 3] } },
      extra: "preserve",
    };
    expect(validateUiDesignContext(future)).toEqual([]);
    expect(isSupportedUiDesignContext(future)).toBe(false);
    expect(readUiDesignContext(future)).toEqual({
      status: "unsupported",
      format: future.format,
      raw: future,
    });
    expect(() => requireSupportedUiDesignContext(future)).toThrow(
      "지원하지 않는",
    );
    const malformed = context();
    malformed.rules["문서-id"].sha256 = "0".repeat(64);
    expect(readUiDesignContext(malformed).status).toBe("invalid");
    expect(() => requireSupportedUiDesignContext(malformed)).toThrow("SHA-256");
    expect(malformed.rules["문서-id"].sha256).toBe("0".repeat(64));
  });
  it("rejects unknown fields, malformed IDs/revisions and missing required fields", () => {
    const bad: unknown[] = [
      { ...context(), extra: true },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: { rule: { ...context().rules["문서-id"], extra: "private" } },
      },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: { constructor: context().rules["문서-id"] },
      },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: { ["가".repeat(43)]: context().rules["문서-id"] },
      },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: { rule: { ...context().rules["문서-id"], sourceRevision: "" } },
      },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: {
          rule: {
            ...context().rules["문서-id"],
            sourceRevision: "가".repeat(342),
          },
        },
      },
      {
        format: UI_DESIGN_CONTEXT_FORMAT,
        rules: { rule: { sha256: "0".repeat(64), text: "missing revision" } },
      },
      { format: UI_DESIGN_CONTEXT_FORMAT, rules: [] },
    ];
    for (const value of bad)
      expect(validateUiDesignContext(value).length).toBeGreaterThan(0);
    const valid = context();
    valid.rules["문서-id"].sourceRevision = "가".repeat(341) + "a";
    expect(validateUiDesignContext(valid)).toEqual([]);
  });
  it("checks exact count/per-rule/total UTF-8 boundaries without normalizing source", () => {
    const text = "가".repeat(21_845) + "a";
    const rule = context(text).rules["문서-id"];
    const four = {
      format: UI_DESIGN_CONTEXT_FORMAT,
      rules: Object.fromEntries(
        Array.from({ length: 4 }, (_, i) => [`r${i}`, rule]),
      ),
    };
    expect(new TextEncoder().encode(text).length).toBe(
      UI_DESIGN_RULE_LIMITS.bytes,
    );
    expect(validateUiDesignContext(four)).toEqual([]);
    expect(validateUiDesignContext(context(text + "a")).join()).toContain(
      "65536",
    );
    const five = { ...four, rules: { ...four.rules, r4: rule } };
    expect(validateUiDesignContext(five).join()).toContain("262144");
    const nine = {
      ...four,
      rules: Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [
          `r${i}`,
          context("").rules["문서-id"],
        ]),
      ),
    };
    expect(validateUiDesignContext(nine).join()).toContain("8개");
  });
  it("validates the combined object data budget and leaves foreign object metadata alone", () => {
    const object = createUiScreen("screen");
    object.data.designContext = context();
    object.data.extra = "x".repeat(1_000_000);
    expect(validateObjectUiDesignContext(object).join()).toContain("1000000");
    expect(
      validateObjectUiDesignContext({
        kind: "plugin:foreign",
        data: { designContext: null },
      }),
    ).toEqual([]);
  });
  it("uses real local mutation entry points before changing Yjs state, with sparse undefined clearing", () => {
    const object = createUiScreen("screen");
    object.data.designContext = context();
    const session = localSession(object);
    const original = objectFromMap(session.objects.get(object.id)!);
    const bad = context();
    bad.rules["문서-id"].sha256 = "bad";
    expect(() =>
      session.update(object.id, { data: { designContext: bad } }),
    ).toThrow("SHA-256");
    expect(objectFromMap(session.objects.get(object.id)!)).toEqual(original);
    expect(() =>
      session.replaceData(object.id, { ...original.data, designContext: null }),
    ).toThrow("format");
    expect(() =>
      session.add({
        ...object,
        id: "bad",
        data: { ...object.data, designContext: bad },
      }),
    ).toThrow("SHA-256");
    expect(session.objects.has("bad")).toBe(false);
    session.update(object.id, { data: { designContext: undefined } });
    expect(
      objectFromMap(session.objects.get(object.id)!).data,
    ).not.toHaveProperty("designContext");
    expect(readScreen(objectFromMap(session.objects.get(object.id)!))).toEqual(
      readScreen(object),
    );
    session.doc.destroy();
  });
  it("preserves opaque metadata during position edits and blocks its use as generation rules", () => {
    const object = createUiScreen("screen"),
      opaque = {
        format: "workanything.ui-design-context.v2",
        future: { objectId: "literal", text: "unchanged" },
      };
    object.data.designContext = opaque;
    const session = localSession(object);
    session.update(object.id, { x: 100 });
    const final = objectFromMap(session.objects.get(object.id)!);
    expect(final.x).toBe(100);
    expect(final.data.designContext).toEqual(opaque);
    expect(() =>
      requireSupportedUiDesignContext(final.data.designContext),
    ).toThrow("지원하지 않는");
    session.doc.destroy();
  });
});

describe("design rule reference portability", () => {
  it("closes existing Markdown sources, remaps rule keys and preserves version/hash/text", () => {
    const screen = createUiScreen("screen"),
      rule: CanvasObject = {
        ...createUiScreen("문서-id"),
        kind: "markdown",
        title: "규칙 원본",
        text: "# 현재 원문",
        data: {},
      };
    screen.data.designContext = context();
    const closure = dependencyClosure([screen, rule], [screen]);
    expect(closure.dependencyIds).toContain(rule.id);
    const mapping = new Map([
      [screen.id, "copied-screen"],
      [rule.id, "copied-rule"],
    ]);
    const copied = remapObjects(closure.objects, 0, mapping);
    const copiedScreen = copied.find(
      (object) => object.id === "copied-screen",
    )!;
    expect(
      (copiedScreen.data.designContext as UiDesignContextV1).rules,
    ).toEqual({ "copied-rule": context().rules[rule.id] });
    expect(copied.find((object) => object.id === "copied-rule")!.text).toBe(
      rule.text,
    );
    expect(validateImport(copied)).toEqual(copied);
  });
  it("keeps missing/retyped historical source snapshots and unknown-version IDs literal", () => {
    const screen = createUiScreen("screen");
    screen.data.designContext = context();
    const retyped = {
      ...createUiScreen("문서-id"),
      kind: "code",
      text: "unrelated private code",
    };
    expect(dependencyClosure([screen, retyped], [screen]).objects).toEqual([
      screen,
    ]);
    const missing = remapObjects(
      [screen],
      0,
      new Map([[screen.id, "new-screen"]]),
    )[0];
    expect(missing.data.designContext).toEqual(context());
    const opaque = {
      format: "workanything.ui-design-context.v2",
      rules: { "문서-id": { objectId: "문서-id" } },
    };
    screen.data.designContext = opaque;
    const copied = remapObjects(
      [screen, retyped],
      0,
      new Map([
        [screen.id, "new-screen"],
        [retyped.id, "new-rule"],
      ]),
    )[0];
    expect(copied.data.designContext).toEqual(opaque);
    expect(validateImport([copied])).toEqual([copied]);
    screen.data.designContext = context();
    (screen.data.designContext as UiDesignContextV1).rules["문서-id"].sha256 =
      "bad";
    expect(() => validateImport([screen])).toThrow("SHA-256");
  });
  it("bundles rule and UI literals without fetching/replacing asset-shaped content, including unknown catalogs", async () => {
    const screen = createUiScreen("screen"),
      unknown = createUiScreen("future");
    const literal = "personal-asset:11111111-1111-4111-8111-111111111111";
    screen.data.designContext = context(literal);
    (screen.data.progressiveUi as any).ui.elements.title.props.text = literal;
    (screen.data.progressiveUi as any).ui.elements.button.props.label =
      "/api/assets/asset-id";
    (unknown.data.progressiveUi as any).catalog.version = "future-version";
    (unknown.data.progressiveUi as any).opaqueAsset = literal;
    const objects = [screen, unknown];
    const doc = new Y.Doc();
    objects.forEach((object) => insertObject(doc, object));
    const session = {
      doc,
      objects: doc.getMap("objects"),
      canvasId: "canvas",
      snapshot: () => ({ objects, revision: "rev", pending: 0 }),
    } as unknown as DocumentSession;
    const result = unzipSync(
      await portableBundle(objects, {
        session,
        projectId: "project",
        title: "고정 규칙",
      }),
    );
    const json = JSON.parse(strFromU8(result["document.json"]));
    expect(json.objects[0].data.designContext).toEqual(
      screen.data.designContext,
    );
    expect(json.assets).toEqual([]);
    expect(
      json.objects.map((object: CanvasObject) => object.data.progressiveUi),
    ).toEqual(objects.map((object) => object.data.progressiveUi));
    expect(validateUiDesignContext(json.objects[0].data.designContext)).toEqual(
      [],
    );
    doc.destroy();
  });
});
