import type { DocumentSession } from "../../document";
import type { CommandContext } from "@workanything/ade-sdk";
import { ade, assertExecution, block, commit } from "../model";
import { beside } from "../channels/geometry";
import { channels } from "../channels/session";
import { cable, type Control, type EditorState } from "../channels/contracts";

export type Transport = {
  bound: boolean;
  state: EditorState["state"];
  automatic: boolean;
  canSave: boolean;
  error: string;
  building: boolean;
};
type Act = (action: Control, ctx?: CommandContext) => Promise<boolean>;
const off: Transport = {
  bound: false,
  state: "waiting",
  automatic: false,
  canSave: false,
  error: "",
  building: false,
};
class PlayerTools {
  private listeners = new Set<() => void>();
  private value = off;
  private act?: Act;
  read = () => this.value;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  update(next: Transport) {
    if (
      (Object.keys(next) as (keyof Transport)[]).every(
        (k) => this.value[k] === next[k],
      )
    )
      return;
    this.value = next;
    for (const fn of this.listeners) fn();
  }
  register(act: Act) {
    this.act = act;
    return () => {
      if (this.act === act) {
        this.act = undefined;
        this.update(off);
      }
    };
  }
  async run(cmd: Control) {
    if (!this.act) throw Error("화면을 먼저 열어 주세요.");
    return this.act(cmd);
  }
}
// Toolbar and stage are two views of a single object. Other objects only have SDK endpoints.
const sessions = new WeakMap<DocumentSession, Map<string, PlayerTools>>();
export function playerTools(session: DocumentSession, id: string) {
  let all = sessions.get(session);
  if (!all) {
    all = new Map();
    sessions.set(session, all);
  }
  let tools = all.get(id);
  if (!tools) {
    tools = new PlayerTools();
    all.set(id, tools);
  }
  return tools;
}
export function linkEditor(
  session: DocumentSession,
  id: string,
  editorId?: string,
) {
  const game = assertExecution(session, id);
  const model = channels(session);
  const items = session.snapshot().objects;
  if (ade(game)?.tool !== "game" || !model.ports(id))
    throw Error("게임 화면을 선택하세요.");
  if (!editorId) {
    const linked = model
      .list()
      .find(
        (w) =>
          w.source === id &&
          w.output === "scene" &&
          ade(items.find((o) => o.id === w.target))?.tool === "gameEditor",
      );
    if (linked) editorId = linked.target;
  }
  const pos = beside(game, items, 368, 516);
  const editor = editorId
    ? assertExecution(session, editorId)
    : block("gameEditor", pos.x, pos.y, pos.z, {}, game.title + " · 편집기");
  if (
    ade(editor)?.tool !== "gameEditor" ||
    (editorId && !model.ports(editor.id))
  )
    throw Error("편집기를 확인하세요.");
  const existing = model.list().filter((w) => w.target === editor.id);
  if (existing.some((w) => w.source !== id || w.input !== w.output))
    throw Error("편집기에 연결된 다른 화면을 먼저 해제하세요.");
  const missing = ["scene", "control"].filter(
    (name) => !existing.some((w) => w.input === name),
  );
  if (missing.length)
    commit(session, [
      ...(editorId ? [] : [editor]),
      ...missing.map((name) => cable(game, editor, name, name)),
    ]);
  return editor;
}
