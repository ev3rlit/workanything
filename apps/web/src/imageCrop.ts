import { type Crop } from "./objectViews";
import type { CanvasObject } from "./document";

export type CropHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export type CropGesture = CropHandle | "move" | "new";
export type CropPoint = { x: number; y: number };
export function cropFrame(
  object: CanvasObject,
  crop: Crop,
  natural?: { width: number; height: number },
) {
  const width = object.width / crop.width;
  const height =
    natural?.width && natural.height
      ? (width * natural.height) / natural.width
      : object.height / crop.height;
  return { left: -crop.x * width, top: -crop.y * height, width, height };
}
/** Keep the chosen original pixels at their canvas position, including rotation. */
export function croppedGeometry(
  object: CanvasObject,
  previous: Crop,
  crop: Crop,
  natural: { width: number; height: number },
) {
  const frame = cropFrame(object, previous, natural);
  const width = frame.width * crop.width,
    height = frame.height * crop.height;
  const dx = frame.left + crop.x * frame.width + width / 2 - object.width / 2;
  const dy = frame.top + crop.y * frame.height + height / 2 - object.height / 2;
  const angle = (Number(object.data.rotation ?? 0) * Math.PI) / 180;
  return {
    x:
      object.x +
      object.width / 2 +
      dx * Math.cos(angle) -
      dy * Math.sin(angle) -
      width / 2,
    y:
      object.y +
      object.height / 2 +
      dx * Math.sin(angle) +
      dy * Math.cos(angle) -
      height / 2,
    width,
    height,
  };
}
export function cropPoint(
  client: CropPoint,
  rect: { left: number; top: number; width: number; height: number },
  frame: { width: number; height: number },
  zoom: number,
  rotation: number,
): CropPoint {
  const x = (client.x - rect.left - rect.width / 2) / zoom;
  const y = (client.y - rect.top - rect.height / 2) / zoom;
  const angle = (rotation * Math.PI) / 180;
  return {
    x: (x * Math.cos(angle) + y * Math.sin(angle)) / frame.width + 0.5,
    y: (-x * Math.sin(angle) + y * Math.cos(angle)) / frame.height + 0.5,
  };
}
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Coordinates and the resulting crop always refer to the unchanged original. */
export function dragImageCrop(
  crop: Crop,
  mode: CropGesture,
  start: CropPoint,
  end: CropPoint,
  minimum = { width: 0.001, height: 0.001 },
): Crop {
  const dx = end.x - start.x,
    dy = end.y - start.y;
  if (mode === "move")
    return {
      ...crop,
      x: clamp(crop.x + dx, 0, 1 - crop.width),
      y: clamp(crop.y + dy, 0, 1 - crop.height),
    };
  const minWidth = clamp(minimum.width, 0.001, 1),
    minHeight = clamp(minimum.height, 0.001, 1);
  if (mode === "new") {
    const from = { x: clamp(start.x, 0, 1), y: clamp(start.y, 0, 1) };
    const to = { x: clamp(end.x, 0, 1), y: clamp(end.y, 0, 1) };
    const width = Math.max(minWidth, Math.abs(to.x - from.x)),
      height = Math.max(minHeight, Math.abs(to.y - from.y));
    return {
      x: Math.min(Math.min(from.x, to.x), 1 - width),
      y: Math.min(Math.min(from.y, to.y), 1 - height),
      width,
      height,
    };
  }
  let left = crop.x,
    top = crop.y,
    right = crop.x + crop.width,
    bottom = crop.y + crop.height;
  if (mode.includes("w"))
    left = clamp(left + dx, 0, right - Math.min(minWidth, crop.width));
  if (mode.includes("e"))
    right = clamp(right + dx, left + Math.min(minWidth, crop.width), 1);
  if (mode.includes("n"))
    top = clamp(top + dy, 0, bottom - Math.min(minHeight, crop.height));
  if (mode.includes("s"))
    bottom = clamp(bottom + dy, top + Math.min(minHeight, crop.height), 1);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const CROP_HANDLES: {
  mode: CropHandle;
  x: number;
  y: number;
  label: string;
}[] = [
  { mode: "nw", x: 0, y: 0, label: "왼쪽 위" },
  { mode: "n", x: 0.5, y: 0, label: "위쪽" },
  { mode: "ne", x: 1, y: 0, label: "오른쪽 위" },
  { mode: "e", x: 1, y: 0.5, label: "오른쪽" },
  { mode: "se", x: 1, y: 1, label: "오른쪽 아래" },
  { mode: "s", x: 0.5, y: 1, label: "아래쪽" },
  { mode: "sw", x: 0, y: 1, label: "왼쪽 아래" },
  { mode: "w", x: 0, y: 0.5, label: "왼쪽" },
];

export function requestImageCrop(id: string) {
  window.dispatchEvent(
    new CustomEvent("workanything-image-crop", { detail: { id } }),
  );
}
