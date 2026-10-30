import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  insertObject,
  LOCAL_ORIGIN,
  REMOTE_ORIGIN,
  type CanvasObject,
} from "./document";
import { recolorSelection } from "./selectionTools";

function fixture() {
  const doc = new Y.Doc();
  for (const id of ["a", "b", "other"])
    insertObject(doc, {
      id,
      kind: "sticky",
      title: id,
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      z: 1,
      text: "",
      color: "#fff1a8",
      data: {},
      contentVersion: 1,
    } satisfies CanvasObject);
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  return {
    doc,
    objects,
    undoManager,
    editable: true,
    transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
  };
}

describe("선택 색상 변경", () => {
  it("여러 선택을 한 번에 되돌리고 선택 밖·원격 변경은 보존한다", () => {
    const session = fixture();
    expect(recolorSelection(session, ["a", "b"], "#bfdbfe")).toBe(true);
    expect(session.objects.get("a")!.get("color")).toBe("#bfdbfe");
    expect(session.objects.get("b")!.get("color")).toBe("#bfdbfe");
    expect(session.objects.get("other")!.get("color")).toBe("#fff1a8");
    session.doc.transact(
      () => session.objects.get("a")!.set("x", 80),
      REMOTE_ORIGIN,
    );
    session.undoManager.undo();
    expect(session.objects.get("a")!.get("color")).toBe("#fff1a8");
    expect(session.objects.get("b")!.get("color")).toBe("#fff1a8");
    expect(session.objects.get("a")!.get("x")).toBe(80);
    expect(session.undoManager.undoStack).toHaveLength(0);
    session.doc.destroy();
  });
  it("권한 회수·잠금·삭제·지원하지 않는 종류를 작업 시점에 다시 확인한다", () => {
    const session = fixture();
    session.editable = false;
    expect(recolorSelection(session, ["a"], "#bfdbfe")).toBe(false);
    session.editable = true;
    (session.objects.get("b")!.get("data") as Y.Map<unknown>).set(
      "locked",
      true,
    );
    expect(recolorSelection(session, ["a", "b"], "#bfdbfe")).toBe(false);
    expect(recolorSelection(session, ["a", "missing"], "#bfdbfe")).toBe(false);
    session.objects.get("b")!.set("kind", "image");
    (session.objects.get("b")!.get("data") as Y.Map<unknown>).delete("locked");
    expect(recolorSelection(session, ["a", "b"], "#bfdbfe")).toBe(false);
    expect(session.objects.get("a")!.get("color")).toBe("#fff1a8");
    expect(session.undoManager.undoStack).toHaveLength(0);
    session.doc.destroy();
  });
  it("같은 색이나 잘못된 색으로는 undo를 늘리지 않는다", () => {
    const session = fixture();
    expect(recolorSelection(session, ["a"], "#fff1a8")).toBe(false);
    expect(recolorSelection(session, ["a"], "red")).toBe(false);
    expect(recolorSelection(session, [], "#bfdbfe")).toBe(false);
    expect(session.undoManager.undoStack).toHaveLength(0);
    session.doc.destroy();
  });
});
