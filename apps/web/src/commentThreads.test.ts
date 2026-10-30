import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addComment, reviewComments } from "./dataObjects";
import {
  insertObject,
  objectFromMap,
  LOCAL_ORIGIN,
  REMOTE_ORIGIN,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import { setSharedPath } from "./design";
import { commentThreads } from "./commentThreads";

const note: CanvasObject = {
  id: "note",
  kind: "sticky",
  title: "메모",
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  z: 1,
  text: "본문",
  color: "#fff1a8",
  data: {},
  contentVersion: 1,
};
function session(userId = "alice", seed = true) {
  const doc = new Y.Doc();
  if (seed) insertObject(doc, note);
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  return {
    doc,
    objects,
    undoManager,
    editable: true,
    auth: { user: { id: userId, name: userId, email: "" } },
    snapshot: () => ({
      revision: "1",
      objects: [...objects.values()].map(objectFromMap),
    }),
    transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
  } as unknown as DocumentSession;
}
describe("댓글 스레드와 기존 문서 계약", () => {
  it("게시 시점의 실제 작업물과 작성자를 사용한다", () => {
    const s = session();
    s.objects.get("note")!.set("title", "새 이름");
    const id = addComment(s, note, "  검토 의견  ", { kind: "object" });
    const object = objectFromMap(s.objects.get("note")!);
    expect(reviewComments(object)[0]).toMatchObject({
      id,
      authorId: "alice",
      text: "검토 의견",
      anchor: { sourceTitle: "새 이름" },
    });
    expect(commentThreads([object])[0]).toMatchObject({
      count: 1,
      open: 1,
      hasRecords: true,
    });
    s.doc.destroy();
  });
  it("권한 회수·대상 삭제·잘못된 본문은 게시 전에 거절한다", () => {
    const s = session();
    Object.defineProperty(s, "editable", { value: false, configurable: true });
    expect(() => addComment(s, note, "초안", { kind: "object" })).toThrow(
      "권한",
    );
    Object.defineProperty(s, "editable", { value: true });
    expect(() => addComment(s, note, " ", { kind: "object" })).toThrow("4,000");
    s.objects.delete("note");
    expect(() => addComment(s, note, "초안", { kind: "object" })).toThrow(
      "삭제",
    );
    expect(s.objects.has("note")).toBe(false);
    s.doc.destroy();
  });
  it("입력 중 바뀐 구형 review를 덮어쓰지 않는다", () => {
    const s = session();
    setSharedPath(s.objects.get("note")!, "data.review", {
      namespace: "external.v1",
      text: "보존",
    });
    expect(() => addComment(s, note, "새 댓글", { kind: "object" })).toThrow(
      "읽기 전용",
    );
    expect(objectFromMap(s.objects.get("note")!).data.review).toEqual({
      namespace: "external.v1",
      text: "보존",
    });
    s.doc.destroy();
  });
  it("동시 댓글을 병합하고 내 undo가 상대의 댓글을 지우지 않는다", () => {
    const a = session("alice"),
      b = session("bob", false);
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), REMOTE_ORIGIN);
    addComment(a, note, "A", { kind: "object" });
    addComment(b, note, "B", { kind: "object" });
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), REMOTE_ORIGIN);
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), REMOTE_ORIGIN);
    expect(reviewComments(objectFromMap(a.objects.get("note")!))).toHaveLength(
      2,
    );
    a.undoManager.undo();
    expect(
      reviewComments(objectFromMap(a.objects.get("note")!)).map(
        (row) => row.text,
      ),
    ).toEqual(["B"]);
    a.doc.destroy();
    b.doc.destroy();
  });
  it("구형 댓글과 가져온 기록도 목록에서 찾을 수 있다", () => {
    const parent = { ...note, data: { comments: ["old"] } };
    const old = {
      ...note,
      id: "legacy",
      kind: "comment",
      data: { objectId: "note", authorName: "미검증" },
      text: "이전 의견",
    };
    const threads = commentThreads([parent, old]);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      count: 1,
      open: 0,
      hasRecords: true,
      preview: "이전 의견",
    });
    expect(threads[0].legacy[0].id).toBe("legacy");
  });
});
