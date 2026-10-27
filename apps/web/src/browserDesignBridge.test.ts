import { it, expect } from "vitest";
import * as Y from "yjs";
import {
  bindBrowserDesignSession,
  applyBrowserDesignUpdate,
} from "./browserDesignBridge";
import { createUiDesign } from "./uiDesign";
import { encode, insertObject, type DocumentSession } from "./document";

it("does not apply an empty-canvas command to a different empty canvas", async () => {
  const before = new Y.Doc(),
    target = new Y.Doc(),
    incoming = new Y.Doc();
  before.getMap("objects");
  target.getMap("objects");
  insertObject(incoming, createUiDesign());
  const session = {
    canvasId: "second",
    doc: target,
    editable: true,
  } as unknown as DocumentSession;
  const cleanup = bindBrowserDesignSession(session, "second");
  try {
    const result = await applyBrowserDesignUpdate(session, {
      key: crypto.randomUUID(),
      canvasId: "first",
      before: encode(Y.encodeStateAsUpdate(before)),
      delta: encode(Y.encodeStateAsUpdate(incoming)),
    });
    expect(result.error).toContain("문서 또는 원문이 변경");
    expect(target.getMap("objects").size).toBe(0);
  } finally {
    cleanup();
    before.destroy();
    target.destroy();
    incoming.destroy();
  }
});
it("preserves local edits made after the CLI baseline without merging a stale command", async () => {
  const before = new Y.Doc(),
    target = new Y.Doc(),
    incoming = new Y.Doc();
  before.getMap("objects");
  const local = createUiDesign();
  local.title = "사용자가 방금 만든 시안";
  insertObject(target, local);
  insertObject(incoming, createUiDesign());
  const session = {
    canvasId: "same",
    doc: target,
    editable: true,
  } as unknown as DocumentSession;
  const cleanup = bindBrowserDesignSession(session, "same");
  try {
    const result = await applyBrowserDesignUpdate(session, {
      key: crypto.randomUUID(),
      canvasId: "same",
      before: encode(Y.encodeStateAsUpdate(before)),
      delta: encode(Y.encodeStateAsUpdate(incoming)),
    });
    expect(result.error).toContain("문서 또는 원문이 변경");
    expect(target.getMap("objects").size).toBe(1);
    expect(target.getMap("objects").has(local.id)).toBe(true);
  } finally {
    cleanup();
    before.destroy();
    target.destroy();
    incoming.destroy();
  }
});
