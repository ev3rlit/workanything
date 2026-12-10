import type { CanvasObject } from "./document";
export type InkPoint = { x: number; y: number };
export const MAX_INK_POINTS = 2048;
/** Native pointer samples become ordinary editable path points; no fitting algorithm is substituted. */
export function inkObject(
  input: InkPoint[],
  color: string,
  width: number,
  z: number,
): CanvasObject {
  const points = input
    .slice(0, MAX_INK_POINTS)
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (!points.length) throw Error("획 입력이 없습니다");
  if (points.length === 1) points.push({ ...points[0] });
  const padding = Math.max(2, width / 2 + 1),
    left = Math.min(...points.map((p) => p.x)) - padding,
    top = Math.min(...points.map((p) => p.y)) - padding;
  return {
    id: crypto.randomUUID(),
    kind: "path",
    title: "직접 그린 획",
    x: left,
    y: top,
    width: Math.max(1, Math.max(...points.map((p) => p.x)) - left) + padding,
    height: Math.max(1, Math.max(...points.map((p) => p.y)) - top) + padding,
    z,
    color,
    text: "",
    contentVersion: 1,
    data: {
      freehand: {
        namespace: "workanything.freehand.v1",
        sampleCount: points.length,
        sampleSource: "native-pointer-events",
      },
      design: {
        path: {
          closed: false,
          points: Object.fromEntries(
            points.map((point, index) => [
              `p${index}`,
              {
                id: `p${index}`,
                order: index,
                x: point.x - left,
                y: point.y - top,
              },
            ]),
          ),
        },
        stroke: { color, width, align: "center" },
      },
    },
  };
}
export function connectorGeometry(
  object: CanvasObject,
  objects: Pick<ReadonlyMap<string, CanvasObject>, "get">,
) {
  const from =
      typeof object.data.fromId === "string"
        ? objects.get(object.data.fromId)
        : undefined,
    to =
      typeof object.data.toId === "string"
        ? objects.get(object.data.toId)
        : undefined;
  const start = from
    ? { x: from.x + from.width, y: from.y + from.height / 2 }
    : { x: object.x, y: object.y };
  const end = to
    ? { x: to.x, y: to.y + to.height / 2 }
    : { x: object.x + object.width, y: object.y + object.height };
  const middle = (start.x + end.x) / 2;
  return {
    start,
    end,
    label: { x: middle, y: (start.y + end.y) / 2 - 10 },
    d: `M${start.x} ${start.y} C${middle} ${start.y},${middle} ${end.y},${end.x} ${end.y}`,
  };
}
function isCanvasNode(value: unknown): value is CanvasObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const node = value as Record<string, unknown>;
  return (
    ["id", "kind", "title", "text", "color"].every(
      (key) => typeof node[key] === "string",
    ) &&
    ["x", "y", "width", "height", "z"].every(
      (key) => typeof node[key] === "number" && Number.isFinite(node[key]),
    ) &&
    Number.isInteger(node.contentVersion) &&
    Number(node.contentVersion) > 0 &&
    !!node.data &&
    typeof node.data === "object" &&
    !Array.isArray(node.data)
  );
}
/** Only renderer-created child nodes may enter scene traversal; plugin payloads stay opaque. */
export function resolvedConnectorChildren(node: CanvasObject): CanvasObject[] {
  if (node.kind.startsWith("plugin:")) return [];
  const children = Array.isArray(node.children)
    ? node.children
    : node.data.__resolvedChildren;
  return Array.isArray(children) ? children.filter(isCanvasNode) : [];
}
export function indexConnectorScene(objects: CanvasObject[]) {
  const result = new Map<string, CanvasObject>(),
    pending = [...objects].reverse();
  while (pending.length) {
    const object = pending.pop()!;
    if (result.has(object.id)) continue;
    result.set(object.id, object);
    const children = resolvedConnectorChildren(object);
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
  return result;
}
