import {
  ChannelError,
  validPortName,
  validContract,
  type Link,
} from "./index.js";
import { pair } from "./values.js";
export const wireKey = (l: Link) =>
  JSON.stringify([
    l.id,
    l.source,
    l.output,
    l.target,
    l.input,
    l.mode,
    l.contract,
  ]);
export function isId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    !/[\u0000-\u001f]/.test(value)
  );
}
export function validateLinks(links: readonly Link[]) {
  if (links.length > 4096) throw new ChannelError("LIMIT");
  const ids = new Set<string>(),
    targets = new Set<string>(),
    conflicts = new Set<string>();
  const valid = links.map((l) => {
    if (
      !l ||
      !isId(l.id) ||
      ids.has(l.id) ||
      !isId(l.source) ||
      !isId(l.target) ||
      !validPortName(l.output) ||
      !validPortName(l.input) ||
      !validContract(l.contract) ||
      !["state", "event", "command"].includes(l.mode)
    )
      throw new ChannelError("BAD_CONTRACT");
    ids.add(l.id);
    const port = pair(l.target, l.input);
    if (targets.has(port)) conflicts.add(port);
    targets.add(port);
    const { id, source, target, input, output, contract, mode } = l;
    return Object.freeze({ id, source, target, input, output, contract, mode });
  });
  // SCCs isolate the disputed cycle, leaving independent branches available.
  // Use explicit stacks so a long document never consumes the JS call stack.
  const forward = new Map<string, string[]>(),
    back = new Map<string, string[]>();
  for (const { source, target } of valid) {
    if (!forward.has(source)) forward.set(source, []);
    if (!back.has(target)) back.set(target, []);
    forward.get(source)!.push(target);
    back.get(target)!.push(source);
  }
  const seen = new Set<string>(),
    finished: string[] = [];
  for (const start of forward.keys()) {
    if (seen.has(start)) continue;
    const queue: [string, boolean][] = [[start, false]];
    while (queue.length) {
      const [id, done] = queue.pop()!;
      if (done) {
        finished.push(id);
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push([id, true]);
      for (const to of forward.get(id) ?? [])
        if (!seen.has(to)) queue.push([to, false]);
    }
  }
  const group = new Map<string, string>();
  for (const start of finished.reverse()) {
    if (group.has(start)) continue;
    const stack = [start];
    while (stack.length) {
      const id = stack.pop()!;
      if (group.has(id)) continue;
      group.set(id, start);
      for (const from of back.get(id) ?? []) stack.push(from);
    }
  }
  const cycles = new Set(
    valid
      .filter((l) => group.get(l.source) === group.get(l.target))
      .map((l) => l.id),
  );
  return { valid, conflicts, cycles };
}
