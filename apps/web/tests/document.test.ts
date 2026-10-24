import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { insertObject, LOCAL_ORIGIN, REMOTE_ORIGIN } from "../src/document";

function synchronize(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
}

describe("공동 편집 문서 계약", () => {
  it("동일 본문 동시 삽입과 서로 다른 속성을 손실 없이 병합하고 개인 undo만 실행한다", () => {
    const a = new Y.Doc(),
      b = new Y.Doc();
    a.transact(
      () =>
        insertObject(a, {
          id: "note",
          kind: "sticky",
          title: "함께",
          x: 0,
          y: 0,
          width: 200,
          height: 200,
          z: 1,
          color: "#fff1a8",
          text: "시작",
          data: {},
          contentVersion: 1,
        }),
      LOCAL_ORIGIN,
    );
    synchronize(a, b);
    const undoA = new Y.UndoManager(a.getMap("objects"), {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
    const ma = a.getMap<Y.Map<unknown>>("objects").get("note")!,
      mb = b.getMap<Y.Map<unknown>>("objects").get("note")!;
    a.transact(() => {
      (ma.get("text") as Y.Text).insert(2, " A");
      ma.set("x", 24);
    }, LOCAL_ORIGIN);
    b.transact(() => {
      (mb.get("text") as Y.Text).insert(2, " B");
      mb.set("color", "#ffe0ee");
    }, LOCAL_ORIGIN);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), REMOTE_ORIGIN);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    expect(ma.toJSON()).toEqual(mb.toJSON());
    expect((ma.get("text") as Y.Text).toString()).toContain(" A");
    expect((ma.get("text") as Y.Text).toString()).toContain(" B");
    undoA.undo();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    expect(ma.get("x")).toBe(0);
    expect(ma.get("color")).toBe("#ffe0ee");
    expect((ma.get("text") as Y.Text).toString()).toBe("시작 B");
    expect(ma.toJSON()).toEqual(mb.toJSON());
    a.destroy();
    b.destroy();
  });

  it("미설치 확장 payload와 Y.Text가 binary 복원 후 그대로 남는다", () => {
    const source = new Y.Doc();
    source.transact(
      () =>
        insertObject(source, {
          id: "custom",
          kind: "plugin:team.vote",
          title: "투표",
          x: 10,
          y: 12,
          width: 220,
          height: 180,
          z: 1,
          color: "#ffffff",
          text: "의견",
          data: {
            pluginId: "team.vote",
            schemaVersion: 9,
            nested: { count: 12, tags: ["한글"] },
          },
          contentVersion: 1,
        }),
      LOCAL_ORIGIN,
    );
    const restored = new Y.Doc();
    Y.applyUpdate(restored, Y.encodeStateAsUpdate(source), REMOTE_ORIGIN);
    expect(restored.getMap("objects").toJSON()).toEqual(
      source.getMap("objects").toJSON(),
    );
    expect(
      restored.getMap<Y.Map<unknown>>("objects").get("custom")!.get("text"),
    ).toBeInstanceOf(Y.Text);
    source.destroy();
    restored.destroy();
  });
});
