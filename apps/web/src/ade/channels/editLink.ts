import { Map as SharedMap } from "yjs";
import { wireKey } from "@workanything/ade-sdk/host";
import type { Link } from "@workanything/ade-sdk";
import {
  sharedJson,
  type CanvasObject,
  type DocumentSession,
} from "../../document";
import { ade, checkSize, commit, writable } from "../model";
import { channel, pairs, type Pair } from "./contracts";
import type { CanvasChannels } from "./session";
import { socket } from "./curve";

export type Option = Pair & { source: CanvasObject; target: CanvasObject };
export type Point = { x: number; y: number };
export type View = { origin: Point; zoom: number };
export function portPosition(
  o: CanvasObject,
  inlet: boolean,
  { origin, zoom }: View,
  toward?: CanvasObject,
) {
  const pin = socket(o, inlet, toward);
  return {
    x: pin.x * zoom + origin.x,
    y: pin.y * zoom + origin.y,
  };
}

export function hitObject(
  objects: CanvasObject[],
  skip: string,
  p: Point,
  reverse: boolean,
  view: View,
) {
  const { origin, zoom } = view;
  const fixed = objects.find((o) => o.id === skip);
  let found: CanvasObject | undefined;
  for (const o of objects) {
    if (
      o.kind === "connector" ||
      o.id === skip ||
      o.data.hidden ||
      (found && o.z < found.z)
    )
      continue;
    const anchor = portPosition(o, !reverse, view, fixed);
    if (
      (Math.abs(anchor.x - p.x) < 26 && Math.abs(anchor.y - p.y) < 26) ||
      (p.x >= origin.x + o.x * zoom &&
        p.x <= origin.x + (o.x + o.width) * zoom &&
        p.y >= origin.y + o.y * zoom &&
        p.y <= origin.y + (o.y + o.height) * zoom)
    )
      found = o;
  }
  return found;
}

// Look upstream for a new output and downstream for a new input. Traverse
// once per drag/menu change, including peers outside the current viewport.
// ChannelHost still validates the final graph after concurrent document edits.
function cyclePeers(
  links: readonly Link[],
  fixed: string,
  reverse: boolean,
  replace?: Link,
) {
  const neighbors = new Map<string, string[]>();
  for (const w of links) {
    if (w.id === replace?.id) continue;
    const from = reverse ? w.source : w.target;
    const to = reverse ? w.target : w.source;
    const list = neighbors.get(from);
    if (list) list.push(to);
    else neighbors.set(from, [to]);
  }
  const blocked = new Set([fixed]);
  for (const id of blocked)
    for (const next of neighbors.get(id) ?? []) blocked.add(next);
  return blocked;
}

type PortGraph = Pick<CanvasChannels, "ports" | "list">;

export function options(
  model: PortGraph,
  fixed: CanvasObject,
  objects: CanvasObject[],
  reverse: boolean,
  replace?: Link,
) {
  return connectionChoices(model, fixed, objects, reverse, replace).choices;
}

// For a pointer drop examine the actual pair before describing the problem.
// An upstream publisher with no compatible inlet cannot form a cycle here.
export function connectionChoices(
  model: PortGraph,
  fixed: CanvasObject,
  objects: CanvasObject[],
  reverse: boolean,
  replace?: Link,
) {
  const choices: Option[] = [];
  const incompatible = "호환되는 빈 입력이 없습니다.";
  const only = objects.length === 1 ? objects[0] : undefined;
  if (fixed.data.locked || only?.data.locked)
    return { choices, issue: "잠긴 오브젝트의 연결은 바꿀 수 없습니다." };
  if (fixed.data.hidden) return { choices, issue: incompatible };
  const links = model.list();
  const blocked = cyclePeers(links, fixed.id, reverse, replace);
  const busy = new Map<string, Set<string>>();
  for (const w of links) {
    if (w.id === replace?.id) continue;
    const inputs = busy.get(w.target) ?? new Set<string>();
    inputs.add(w.input);
    busy.set(w.target, inputs);
  }
  let issue = incompatible;
  const ports = model.ports(fixed.id);
  if (!ports) return { choices, issue };
  for (const other of objects) {
    if (
      (!only && blocked.has(other.id)) ||
      other.data.locked ||
      other.kind === "connector" ||
      other.data.hidden
    )
      continue;
    const [source, target] = reverse ? [other, fixed] : [fixed, other];
    const used = busy.get(target.id);
    if (used && ade(target)?.tool === "metric") continue;
    const peer = model.ports(other.id);
    for (const p of reverse ? pairs(peer, ports) : pairs(ports, peer)) {
      if (used?.has(p.input)) continue;
      if (replace) {
        if (reverse ? replace.input !== p.input : replace.output !== p.output)
          continue;
        if (
          replace.source === source.id &&
          replace.output === p.output &&
          replace.target === target.id &&
          replace.input === p.input
        )
          continue;
      }
      if (blocked.has(other.id)) {
        issue = "순환 연결입니다. 다른 경로를 선택하세요.";
        break;
      }
      choices.push({ ...p, source, target });
    }
  }
  const distance = (o: Option) =>
    Math.hypot(o.source.x - o.target.x, o.source.y - o.target.y);
  choices.sort((a, b) => distance(a) - distance(b));
  return { choices, issue: choices.length ? "" : issue };
}

/** Write the complete routing choice, including unchanged endpoints. Concurrent
 * swaps must converge on one author's route, never a combination of both.
 * Leave sibling Yjs review, lock, style and extension fields alone. */
export function updateRoute(
  data: SharedMap<unknown>,
  patch: Record<string, unknown>,
) {
  for (const key of ["fromId", "toId", "channel"])
    data.set(key, sharedJson(patch[key]));
}
export function replaceLink(
  session: DocumentSession,
  expected: Link,
  wire: CanvasObject,
) {
  const current = writable(session, expected.id);
  const old = channel(current),
    next = channel(wire);
  if (!old || !next || wireKey(old) !== wireKey(expected))
    throw Error("연결이 바뀌었습니다. 다시 선택하세요.");
  if (
    (old.source !== next.source && old.target !== next.target) ||
    (old.source !== next.source && old.input !== next.input) ||
    (old.target !== next.target && old.output !== next.output)
  )
    throw Error("연결 한쪽만 옮길 수 있습니다.");
  if (wireKey(old) === wireKey(next)) return;
  const existing = session.objects.get(expected.id)!;
  const data = existing.get("data");
  const patch = {
    fromId: next.source,
    toId: next.target,
    channel: {
      ...(current.data.channel as object),
      ...(wire.data.channel as object),
    },
  };
  checkSize({ ...current.data, ...patch });
  commit(session, [], () => {
    if (data instanceof SharedMap) updateRoute(data, patch);
    else existing.set("data", sharedJson({ ...current.data, ...patch }));
    const { x, y, width, height, title } = wire;
    session.update(expected.id, { x, y, width, height, title });
  });
}
