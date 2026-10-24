import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  insertObject,
  objectFromMap,
  reconcileShared,
  LOCAL_ORIGIN,
} from "./document";
import {
  dependencyClosure,
  portableBundle,
  readBundle,
  remapObjects,
} from "./importExport";
import {
  createPlayer,
  createUiScreen,
  demoUiScreens,
  readScreen,
  prepareUiCatalogMigration,
  screenData,
  stepPlayer,
  validateScreen,
  type UiAction,
  type UiScreen,
} from "./progressiveUi";
import type { DocumentSession } from "./document";

const getScreen = () => readScreen(createUiScreen())!;
describe("Progressive UI document boundary", () => {
  it("prepares an explicit catalog diff without changing UI, links, theme, IDs or the original", () => {
    const original = readScreen(demoUiScreens()[0])!;
    original.catalog.version = "0.9.0";
    original.theme = "dark";
    const before = structuredClone(original);
    const plan = prepareUiCatalogMigration(original);
    expect(plan.diff).toEqual({
      path: "/catalog/version",
      before: "0.9.0",
      after: "1.1.0",
    });
    expect(plan.baseCanonical).toBe(JSON.stringify(before));
    expect(plan.candidate).toEqual({
      ...before,
      catalog: { id: "wa.shadcn.mockup", version: "1.1.0" },
    });
    expect(plan.original).toEqual(before);
    expect(original).toEqual(before);
    expect(validateScreen(plan.candidate)).toEqual([]);
  });
  it("blocks incompatible catalog adoption before producing a preview", () => {
    const screen = getScreen();
    expect(() => prepareUiCatalogMigration(screen)).toThrow("다른 버전");
    screen.catalog = { id: "unknown", version: "0.9.0" };
    expect(() => prepareUiCatalogMigration(screen)).toThrow("같은 카탈로그");
    screen.catalog = { id: "wa.shadcn.mockup", version: "0.9.0" };
    screen.ui.elements.button.props.onClick = "arbitrary-code";
    expect(() => prepareUiCatalogMigration(screen)).toThrow("허용되지 않은");
    expect(screen.catalog.version).toBe("0.9.0");
  });
  it("roundtrips normalized edge maps and preserves unavailable catalogs for recovery", () => {
    const screen = getScreen();
    const object = createUiScreen();
    object.data = screenData(screen);
    expect(readScreen(object)).toEqual(screen);
    expect(validateScreen(screen)).toEqual([]);
    screen.catalog.version = "missing-version";
    object.data = screenData(screen);
    expect(readScreen(object)?.catalog.version).toBe("missing-version");
    expect(validateScreen(readScreen(object))).toContainEqual(
      expect.stringContaining("카탈로그"),
    );
  });
  it("rejects code props, unknown actions, malformed IDs, cycles and missing references", () => {
    const mutations: ((s: UiScreen) => void)[] = [
      (s) => {
        s.ui.elements.button.props.onClick = "fetch('/secret')";
      },
      (s) => {
        s.ui.elements.button.props.style = { color: "red" };
      },
      (s) => {
        s.ui.elements.button.type = "script";
      },
      (s) => {
        s.ui.elements.layout.children.push("layout");
      },
      (s) => {
        s.ui.elements.layout.children.push("missing");
      },
      (s) => {
        s.ui.elements.layout.children.push("button");
      },
      (s) => {
        s.ui.elements.duplicateParent = {
          type: "Stack",
          props: {},
          children: ["button"],
        };
      },
      (s) => {
        Object.defineProperty(s.ui.elements, "constructor", {
          value: s.ui.elements.layout,
          enumerable: true,
        });
      },
      (s) => {
        s.interactions.go = {
          id: "go",
          elementId: "button",
          event: "press",
          action: { type: "shell" } as unknown as UiAction,
        };
      },
    ];
    for (const mutate of mutations) {
      const s = getScreen();
      mutate(s);
      expect(validateScreen(s).length).toBeGreaterThan(0);
    }
    const screen = getScreen();
    delete screen.ui.elements.button;
    expect(validateScreen(screen, { partial: true })).toEqual([]);
    expect(validateScreen(screen).length).toBeGreaterThan(0);
  });
  it("finds deep references even if a subtree was visited first", () => {
    const screen = getScreen();
    screen.ui.elements = {};
    for (let n = 50; n >= 0; n--)
      screen.ui.elements[`n${n}`] = {
        type: "Stack",
        props: {},
        children: n < 50 ? [`n${n + 1}`] : [],
      };
    screen.ui.root = "n0";
    expect(validateScreen(screen).some((e) => e.includes("깊이"))).toBe(true);
  });
  it("converges independent props, links and child insertions; undo keeps the peer edits", () => {
    const source = createUiScreen();
    const seed = new Y.Doc();
    insertObject(seed, source);
    const a = new Y.Doc(),
      b = new Y.Doc();
    Y.applyUpdate(a, Y.encodeStateAsUpdate(seed));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(seed));
    const roots = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>("objects");
    const data = (doc: Y.Doc) =>
      roots(doc).get(source.id)!.get("data") as Y.Map<unknown>;
    const undo = new Y.UndoManager(roots(a), {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
    a.transact(
      () =>
        reconcileShared(data(a), {
          progressiveUi: {
            ui: {
              elements: {
                title: { props: { text: "내 제목" } },
                local: {
                  type: "Text",
                  props: { text: "내 항목" },
                  childOrder: {},
                },
                layout: { childOrder: { local: 4 } },
              },
            },
          },
        }),
      LOCAL_ORIGIN,
    );
    b.transact(() =>
      reconcileShared(data(b), {
        progressiveUi: {
          ui: {
            elements: {
              description: { props: { text: "상대 설명" } },
              remote: {
                type: "Text",
                props: { text: "상대 항목" },
                childOrder: {},
              },
              layout: { childOrder: { remote: 4 } },
            },
          },
          interactions: {
            peer: {
              id: "peer",
              elementId: "button",
              event: "press",
              action: { type: "back" },
            },
          },
        },
      }),
    );
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(roots(a).toJSON()).toEqual(roots(b).toJSON());
    const screen = readScreen(objectFromMap(roots(a).get(source.id)!))!;
    expect(screen.ui.elements.layout.children).toContain("local");
    expect(screen.ui.elements.layout.children).toContain("remote");
    expect(validateScreen(screen)).toEqual([]);
    undo.undo();
    const reverted = readScreen(objectFromMap(roots(a).get(source.id)!))!;
    expect(reverted.ui.elements.title.props.text).toBe("새 UI 화면");
    expect(reverted.ui.elements.description.props.text).toBe("상대 설명");
    expect(reverted.ui.elements.layout.children).toContain("remote");
    expect(reverted.interactions.peer.action.type).toBe("back");
    undo.destroy();
    seed.destroy();
    a.destroy();
    b.destroy();
  });
  it("replays navigation, modal, back, input and reset without changing authored data", () => {
    const screens = demoUiScreens().map((o) => readScreen(o)!);
    const before = JSON.stringify(screens);
    let player = createPlayer(screens);
    player = stepPlayer(player, screens[0].interactions.detail.action);
    expect(player.current).toBe(screens[1].screenId);
    player = stepPlayer(player, {
      type: "setMockState",
      key: "note",
      value: "검토 완료",
    });
    player = stepPlayer(player, screens[1].interactions.complete.action);
    expect(player.overlays).toEqual([screens[3].screenId]);
    player = stepPlayer(player, screens[3].interactions.cancel.action);
    expect(player.overlays).toEqual([]);
    player = stepPlayer(player, screens[1].interactions.complete.action);
    player = stepPlayer(player, screens[3].interactions.confirm.action);
    expect(player.current).toBe(screens[2].screenId);
    player = stepPlayer(player, { type: "back" });
    expect(player.current).toBe(screens[1].screenId);
    player = stepPlayer(player, { type: "resetFlow" });
    expect(player.current).toBe(screens[0].screenId);
    expect(player.mockState).toEqual({});
    expect(JSON.stringify(screens)).toBe(before);
    const other = createPlayer(screens);
    expect(other.mockState).toEqual({});
    expect(other.current).toBe(screens[0].screenId);
  });
  it("includes the connected flow in selected exports and remaps screen links on import", () => {
    const objects = demoUiScreens();
    const closure = dependencyClosure(objects, [objects[0]]);
    expect(closure.objects).toHaveLength(4);
    const copies = remapObjects(closure.objects);
    const screenIds = copies.map((o) => readScreen(o)!.screenId);
    expect(screenIds).toEqual(copies.map((o) => o.id));
    expect(readScreen(copies[0])!.interactions.detail.action).toEqual({
      type: "navigate",
      screenId: copies[1].id,
    });
    expect(readScreen(copies[1])!.interactions.complete.action).toEqual({
      type: "openOverlay",
      screenId: copies[3].id,
    });
  });
  it("preserves specs, catalog, flow and CRDT through a real portable bundle", async () => {
    const objects = demoUiScreens();
    const doc = new Y.Doc();
    objects.forEach((object) => insertObject(doc, object));
    const session = {
      doc,
      objects: doc.getMap("objects"),
      snapshot: () => ({ objects, revision: "fixed" }),
      canvasId: "test",
      personal: true,
      auth: { token: "" },
    } as unknown as DocumentSession;
    const context = { session, projectId: "test", title: "시연" };
    const bytes = await portableBundle([objects[0]], context);
    const restored = await readBundle(bytes, context);
    expect(restored.objects.map((o) => readScreen(o))).toEqual(
      objects.map((o) => readScreen(o)),
    );
    doc.destroy();
  });
});
