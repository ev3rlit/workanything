import { z } from "zod";

// Endpoints are integer decimetres. Adjacent rooms share the same wall
// centreline and an edit never needs a floating-point gap tolerance.
export const minimum = 15;
const dm = z.number().int().min(0).max(400);
const room = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/),
  name: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[^\u0000-\u001f\u007f]+$/),
  x0: dm,
  z0: dm,
  x1: dm,
  z1: dm,
});
export type Room = z.infer<typeof room>;
const shape = z.strictObject({
  widthDm: dm.min(30),
  depthDm: dm.min(30),
  heightM: z.number().min(2.2).max(6),
  rooms: z.array(room).min(1).max(16),
});
export type Plan = z.infer<typeof shape>;
export type Axis = "x" | "z";
export type Segment = {
  axis: Axis;
  at: number;
  from: number;
  to: number;
  owner: string;
  adjacent?: string;
};
export type Wall = Segment & { opening?: "door" | "window"; span: number };
export const sample: Plan = {
  widthDm: 90,
  depthDm: 64,
  heightM: 2.7,
  rooms: [
    { id: "studio", name: "작업실", x0: 0, z0: 0, x1: 55, z1: 64 },
    { id: "meeting", name: "회의실", x0: 55, z0: 0, x1: 90, z1: 36 },
    { id: "lounge", name: "라운지", x0: 55, z0: 36, x1: 90, z1: 64 },
  ],
};
const edge = (r: Room, axis: Axis, end: 0 | 1) => r[`${axis}${end}`];
const other = (axis: Axis) => (axis === "x" ? "z" : "x");
export const extent = (p: Plan, axis: Axis) =>
  axis === "x" ? p.widthDm : p.depthDm;
export function area(r: Room) {
  return ((r.x1 - r.x0) * (r.z1 - r.z0)) / 100;
}
export function measures(p: Plan) {
  const area = (p.widthDm * p.depthDm) / 100;
  return {
    area,
    volume: Number((area * p.heightM).toFixed(5)),
    count: p.rooms.length,
  };
}
function segments(p: Plan) {
  const out: Segment[] = [];
  for (const a of p.rooms)
    for (const axis of ["x", "z"] as const) {
      const cross = other(axis);
      const start = edge(a, cross, 0),
        end = edge(a, cross, 1);
      for (const side of [0, 1] as const) {
        const at = edge(a, axis, side);
        if (at === (side ? extent(p, axis) : 0))
          out.push({ axis, at, from: start, to: end, owner: a.id });
        // Count each interior wall only from its west or north room.
        else if (side)
          for (const b of p.rooms) {
            if (edge(b, axis, 0) !== at) continue;
            const from = Math.max(start, edge(b, cross, 0)),
              to = Math.min(end, edge(b, cross, 1));
            if (to > from)
              out.push({ axis, at, from, to, owner: a.id, adjacent: b.id });
          }
      }
    }
  return out;
}
// One front entrance and the widest interior passages that join every room.
// The plan, cutaway and model export all consume this same opening layout.
export function walls(p: Plan): Wall[] {
  const parts = segments(p);
  const available = parts
    .filter((s) => s.to - s.from >= 12)
    .sort((a, b) => b.to - b.from - (a.to - a.from));
  const entrance = available.find((s) => s.axis === "z" && s.at === p.depthDm);
  if (!entrance) throw Error("출입구를 둘 외벽을 확인하세요.");
  const doors = new Set([entrance]),
    inside = new Set([entrance.owner]);
  for (let i = 1; i < p.rooms.length; i++) {
    const door = available.find(
      (s) => s.adjacent && inside.has(s.owner) !== inside.has(s.adjacent),
    );
    if (!door?.adjacent)
      throw Error(
        "모든 방으로 통하는 출입구가 필요합니다. 벽 위치를 조절하세요.",
      );
    // A passage may be entered from either side. Mark both ends visited.
    doors.add(door);
    inside.add(door.owner);
    inside.add(door.adjacent);
  }
  return parts.map((s) => {
    if (doors.has(s)) return { ...s, opening: "door", span: 9 };
    if (!s.adjacent && s.to - s.from >= 20)
      return {
        ...s,
        opening: "window",
        span: Math.min(30, Math.floor((s.to - s.from) * 0.56)),
      };
    return { ...s, span: 0 };
  });
}
export const planSchema = shape.superRefine((p, ctx) => {
  function reject(message: string) {
    ctx.addIssue({ code: "custom", message });
  }
  if (new Set(p.rooms.map((r) => r.id)).size !== p.rooms.length)
    return reject("방 식별자가 중복됩니다.");
  let total = 0;
  for (const [i, a] of p.rooms.entries()) {
    if (
      a.x1 > p.widthDm ||
      a.z1 > p.depthDm ||
      a.x1 - a.x0 < minimum ||
      a.z1 - a.z0 < minimum
    )
      return reject("각 방의 너비와 깊이는 1.5 m 이상이어야 합니다.");
    if (
      p.rooms
        .slice(0, i)
        .some((b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0)
    )
      return reject("겹치는 방이 있습니다.");
    total += (a.x1 - a.x0) * (a.z1 - a.z0);
  }
  if (total !== p.widthDm * p.depthDm)
    return reject("방으로 채워지지 않은 면적이 있습니다.");
  try {
    walls(p);
  } catch (error) {
    reject(error instanceof Error ? error.message : "출입구를 확인하세요.");
  }
});
export function floor(value: unknown) {
  const result = planSchema.safeParse(value === undefined ? sample : value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw Error(
      issue?.code === "custom"
        ? issue.message
        : "도면 치수와 방 이름을 확인하세요. 가로·세로 3~40 m, 층고 2.2~6 m입니다.",
    );
  }
  return result.data;
}
export type Partition = Pick<Segment, "axis" | "at" | "from" | "to"> & {
  min: number;
  max: number;
};
function touches(r: Room, a: Partition) {
  const cross = other(a.axis);
  return edge(r, cross, 0) < a.to && edge(r, cross, 1) > a.from;
}
export function partitions(p: Plan) {
  const raw = segments(p)
    .filter((s) => s.adjacent)
    .sort(
      (a, b) => a.axis.localeCompare(b.axis) || a.at - b.at || a.from - b.from,
    );
  const list: Partition[] = [];
  for (const { axis, at, from, to } of raw) {
    const last = list.at(-1);
    if (last && last.axis === axis && last.at === at && last.to === from)
      last.to = to;
    else
      list.push({
        axis,
        at,
        from,
        to,
        min: minimum,
        max: extent(p, axis) - minimum,
      });
  }
  for (const part of list) {
    for (const r of p.rooms.filter((r) => touches(r, part))) {
      const a = edge(r, part.axis, 0),
        b = edge(r, part.axis, 1);
      if (a === part.at) part.max = Math.min(part.max, b - minimum);
      if (b === part.at) part.min = Math.max(part.min, a + minimum);
    }
  }
  return list;
}
export function shift(p: Plan, part: Partition, value: number) {
  const { axis, at, min, max } = part;
  const n = Math.min(max, Math.max(min, Math.round(value)));
  const rooms = p.rooms.map((r) => {
    if (!touches(r, part)) return r;
    if (edge(r, axis, 0) === at) return { ...r, [axis + "0"]: n };
    if (edge(r, axis, 1) === at) return { ...r, [axis + "1"]: n };
    return r;
  });
  const end =
    extent(p, axis) === at ? { [axis === "x" ? "widthDm" : "depthDm"]: n } : {};
  return floor({ ...p, ...end, rooms });
}
export function resize(p: Plan, axis: Axis, meters: number) {
  const value = Math.round(meters * 10);
  if (
    !Number.isFinite(meters) ||
    Math.abs(value - meters * 10) > 1e-8 ||
    value < 30 ||
    value > 400
  )
    throw Error("3~40 m 사이에서 0.1 m 단위로 입력하세요.");
  return shift(
    p,
    {
      axis,
      at: extent(p, axis),
      from: 0,
      to: extent(p, other(axis)),
      min: 30,
      max: 400,
    },
    value,
  );
}
export function divide(p: Plan, id: string, axis: Axis, newId: string) {
  const a = p.rooms.find((r) => r.id === id);
  if (!a || p.rooms.length >= 16)
    throw Error("한 층에 방을 16개까지 만들 수 있습니다.");
  const mid = Math.round((edge(a, axis, 0) + edge(a, axis, 1)) / 2);
  const b = {
    ...a,
    [axis + "0"]: mid,
    id: newId,
    name: "방 " + (p.rooms.length + 1),
  };
  return floor({
    ...p,
    rooms: [
      ...p.rooms.map((r) => (r === a ? { ...r, [axis + "1"]: mid } : r)),
      b,
    ],
  });
}
export function neighbors(p: Plan, a: Room) {
  return p.rooms.filter(
    (b) =>
      b !== a &&
      ((a.x0 === b.x0 && a.x1 === b.x1 && (a.z0 === b.z1 || a.z1 === b.z0)) ||
        (a.z0 === b.z0 && a.z1 === b.z1 && (a.x0 === b.x1 || a.x1 === b.x0))),
  );
}
export function merge(p: Plan, id: string, remove: string) {
  const a = p.rooms.find((r) => r.id === id),
    b = a && neighbors(p, a).find((r) => r.id === remove);
  if (!a || !b) throw Error("같은 길이의 벽을 공유하는 방을 선택하세요.");
  const combined = {
    ...a,
    x0: Math.min(a.x0, b.x0),
    z0: Math.min(a.z0, b.z0),
    x1: Math.max(a.x1, b.x1),
    z1: Math.max(a.z1, b.z1),
  };
  return floor({
    ...p,
    rooms: p.rooms.filter((r) => r !== b).map((r) => (r === a ? combined : r)),
  });
}
export function differences(a: Plan, b: Plan) {
  const ids = new Set([...a.rooms, ...b.rooms].map((r) => r.id));
  return [...ids]
    .map((id) => {
      const before = a.rooms.find((r) => r.id === id),
        after = b.rooms.find((r) => r.id === id);
      const delta = Number(
        ((after ? area(after) : 0) - (before ? area(before) : 0)).toFixed(2),
      );
      return { id, before, after, delta };
    })
    .filter(
      ({ before: a, after: b }) =>
        !a ||
        !b ||
        a.x0 !== b.x0 ||
        a.x1 !== b.x1 ||
        a.z0 !== b.z0 ||
        a.z1 !== b.z1 ||
        a.name !== b.name,
    );
}
