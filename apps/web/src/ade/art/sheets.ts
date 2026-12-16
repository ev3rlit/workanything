import { z } from "zod";
import type { CanvasObject, DocumentSession } from "../../document";
import { readPixels, drawPixels, surface } from "./pixels";
import { referenceIndex } from "../access";

const id = z.string().min(1).max(180);
const cell = z.strictObject({
  source: id,
  caption: z.string().max(60),
  flip: z.boolean(),
  offset: z.number().min(-1).max(1),
  turn: z.number().min(-180).max(180),
});
export const sheetSchema = z.strictObject({
  kind: z.enum(["sprite", "character"]),
  cells: z.array(cell).min(1).max(24),
  size: z.number().int().min(16).max(512),
  columns: z.number().int().min(1).max(12),
  fps: z.number().int().min(1).max(30),
});
export type Sheet = z.infer<typeof sheetSchema>;
export function frame(o: CanvasObject) {
  return {
    source: o.id,
    caption: o.title.slice(0, 60),
    flip: false,
    offset: 0,
    turn: 0,
  };
}
export function geometry(input: Sheet) {
  const sheet = sheetSchema.parse(input),
    { kind, size, cells } = sheet;
  const columns = Math.min(cells.length, sheet.columns);
  const step = kind === "sprite" ? size : size + Math.round(size * 0.18);
  const positions = cells.map((_, i) => ({
    x: (i % columns) * size,
    y: Math.floor(i / columns) * step,
  }));
  return {
    width: columns * size,
    height: Math.ceil(cells.length / columns) * step,
    positions,
  };
}
export async function renderSheet(
  session: DocumentSession,
  objects: CanvasObject[],
  spec: Sheet,
  signal: AbortSignal,
) {
  const sheet = sheetSchema.parse(spec);
  const index = referenceIndex(objects),
    { width, height, positions } = geometry(sheet);
  const { size, kind, cells } = sheet;
  const ctx = surface(width, height);
  if (kind === "character") {
    ctx.fillStyle = "#f6f7f9";
    ctx.fillRect(0, 0, width, height);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#202631";
    ctx.font = "500 " + Math.round(size * 0.065) + "px system-ui, sans-serif";
  } else ctx.imageSmoothingEnabled = false;
  const sources: CanvasObject[] = [];
  for (const id of new Set(cells.map((c) => c.source))) {
    signal.throwIfAborted();
    const item = index.get(id);
    if (!item) throw Error("시트 원본이 없거나 접근할 수 없습니다.");
    sources.push(item);
    const { pixels } = await readPixels(session, item, signal);
    signal.throwIfAborted();
    const pic = drawPixels(pixels);
    const factor =
      ((kind === "character" ? 0.9 : 1) * size) /
      Math.max(pic.width, pic.height);
    for (const [i, c] of cells.entries()) {
      if (c.source !== id) continue;
      const { x, y } = positions[i];
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, size, size);
      ctx.clip();
      ctx.translate(x + size / 2, y + size * (0.5 + c.offset));
      ctx.rotate((Math.PI * c.turn) / 180);
      ctx.scale(c.flip ? -factor : factor, factor);
      ctx.drawImage(pic, -pic.width / 2, -pic.height / 2);
      ctx.restore();
      if (kind === "character")
        ctx.fillText(c.caption, x + size / 2, y + size * 1.04, size * 0.94);
    }
    pic.width = 1;
    pic.height = 1;
  }
  return { canvas: ctx.canvas, sources };
}
