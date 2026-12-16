import type { CanvasObject, DocumentSession } from "../../document";
import { allowedAsset, digestFile } from "../assets";
import { ade } from "../model";
import { concepts } from "../game/concepts";

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export function imageUrl(o: CanvasObject) {
  if (o.kind === "image") return String(o.data.url ?? "");
  const data = ade(o);
  if (data?.tool === "art")
    return String(
      (data.asset as { url?: string })?.url ??
        concepts[Number(data.concept)]?.src ??
        "",
    );
  return "";
}
export function rasterSize(width: number, height: number, limit?: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > 8192 ||
    width * height > 16_777_216
  )
    throw Error("이미지 크기는 한 변 8192px, 16메가픽셀 이내여야 합니다.");
  if (limit === undefined) return { width, height };
  if (!Number.isInteger(limit) || limit < 1)
    throw Error("미리보기 크기를 확인하세요.");
  const scale = Math.min(1, limit / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
export function surface(width: number, height: number) {
  rasterSize(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("2D 캔버스를 사용할 수 없습니다.");
  return ctx;
}
export function asBlob(
  canvas: HTMLCanvasElement,
  mime = "image/png",
  quality?: number,
) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (file) => (file ? resolve(file) : reject(Error("이미지 저장 실패"))),
      mime,
      quality,
    ),
  );
}
async function decode<T>(
  blob: Blob,
  signal: AbortSignal | undefined,
  read: (bitmap: ImageBitmap) => T,
) {
  if (
    !/^image\/(png|webp|jpeg|gif|bmp|avif)$/i.test(blob.type) ||
    blob.size > 32 * 1024 * 1024
  )
    throw Error("지원하지 않는 이미지 형식 또는 용량입니다.");
  signal?.throwIfAborted();
  const bitmap = await createImageBitmap(blob);
  try {
    signal?.throwIfAborted();
    return read(bitmap);
  } finally {
    bitmap.close();
  }
}
export function dimensionsOf(blob: Blob, signal?: AbortSignal) {
  return decode(blob, signal, (image) => rasterSize(image.width, image.height));
}
export function pixelsOf(blob: Blob, signal?: AbortSignal, limit?: number) {
  return decode(blob, signal, (image) => {
    // Validate the original before reducing it. Never hold the full pixel
    // buffer just to render a contact sheet or an unconnected preview.
    const { width, height } = rasterSize(image.width, image.height, limit);
    const ctx = surface(width, height);
    try {
      if (limit) ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height);
    } finally {
      ctx.canvas.width = ctx.canvas.height = 1;
    }
  });
}
export function drawPixels(pixels: Pixels) {
  const ctx = surface(pixels.width, pixels.height);
  const image = ctx.createImageData(pixels.width, pixels.height);
  image.data.set(pixels.data);
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}
export async function readPixels(
  session: DocumentSession,
  object: CanvasObject,
  signal?: AbortSignal,
  limit?: number,
) {
  const draft = ade(object)?.drawing;
  const base = await original(
    session,
    object,
    signal,
    draft ? undefined : limit,
  );
  if (!draft) return base;
  const { paint, drawing } = await import("./paint");
  signal?.throwIfAborted();
  const ctx = paint(drawPixels(base.pixels), drawing(draft));
  return {
    digest: base.digest,
    pixels: ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height),
  };
}
export async function original(
  session: DocumentSession,
  object: CanvasObject,
  signal?: AbortSignal,
  limit?: number,
) {
  const file = await allowedAsset(session, imageUrl(object), signal);
  const digest = await digestFile(file);
  const expected = (ade(object)?.asset as { digest?: string } | undefined)
    ?.digest;
  if (expected && expected !== digest)
    throw Error("원본 이미지 해시가 일치하지 않습니다.");
  const pixels = await pixelsOf(file, signal, limit);
  return { digest, pixels };
}
export function describeImage({ data, width, height }: Pixels, limit = 8) {
  if (width * height * 4 !== data.length || !data.length)
    throw Error("잘못된 픽셀 버퍼");
  let transparent = 0,
    alpha = 0;
  const bins = new Map<number, number[]>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2],
      a = data[i + 3];
    if (a < 255) alpha++;
    if (a === 0) {
      transparent++;
      continue;
    }
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    let bin = bins.get(key);
    if (!bin) {
      bin = [0, 0, 0, 0];
      bins.set(key, bin);
    }
    bin[0] += a;
    bin[1] += r * a;
    bin[2] += g * a;
    bin[3] += b * a;
  }
  // Ignore isolated noise. Presence depends on visible area, not on how many
  // other background shades happen to be more frequent than an accent.
  const mass = [...bins.values()].reduce(
    (total, [weight]) => total + weight,
    0,
  );
  const palette = Array.from(bins.values())
    .filter(([weight]) => weight >= mass * 0.001)
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map(
      ([n, ...rgb]) =>
        "#" +
        rgb
          .map((v) =>
            Math.round(v / n)
              .toString(16)
              .padStart(2, "0"),
          )
          .join(""),
    );
  return { width, height, transparent, alpha, palette };
}
export function difference(a: Pixels, b: Pixels) {
  if (a.width !== b.width || a.height !== b.height)
    throw Error("동일 해상도에서 비교하세요.");
  if (a.data.length !== b.data.length || !a.data.length)
    throw Error("픽셀 배열이 다릅니다.");
  let changed = 0,
    max = 0,
    total = 0,
    squared = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let delta = 0;
    for (let k = 0; k < 4; k++) {
      const d = Math.abs(a.data[i + k] - b.data[i + k]);
      delta = Math.max(delta, d);
      total += d;
      squared += d * d;
    }
    if (delta) changed++;
    max = Math.max(max, delta);
  }
  return {
    changed,
    ratio: changed / (a.width * a.height),
    max,
    mae: total / a.data.length,
    rmse: Math.sqrt(squared / a.data.length),
  };
}
