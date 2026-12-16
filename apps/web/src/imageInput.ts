import type { CanvasObject, ObjectData } from "./document";

export const IMAGE_INPUT_MAX_BYTES = 8 * 1024 * 1024;
export const isImageDataUrl = (value: unknown): value is string =>
  typeof value === "string" && /^data:/i.test(value);
const sources = (data: ObjectData) => [
  data.url,
  (data.imageSize as { sourceUrl?: unknown } | undefined)?.sourceUrl,
  (data.imageView as { sourceUrl?: unknown } | undefined)?.sourceUrl,
];
export function needsImageInput(
  object: Pick<CanvasObject, "kind" | "data">,
  before?: Pick<CanvasObject, "kind" | "data">,
) {
  if (object.kind !== "image") return false;
  const old = before?.kind === "image" ? sources(before.data) : [];
  return sources(object.data).some(
    (value, i) => isImageDataUrl(value) && value !== old[i],
  );
}
/** Strict envelope/base64, declared MIME and container signature; browser decoder
 * validates the full image below. This never makes data: a general safe URL. */
export function imageInputBlob(url: string): Blob {
  if (url.length > Math.ceil(IMAGE_INPUT_MAX_BYTES / 3) * 4 + 64)
    throw Error("Base64 이미지는 디코딩 후 최대 8MiB입니다.");
  const comma = url.indexOf(","),
    header = url.slice(0, comma).toLowerCase();
  const mime = (
    {
      "data:image/png;base64": "image/png",
      "data:image/jpeg;base64": "image/jpeg",
      "data:image/webp;base64": "image/webp",
    } as Record<string, string>
  )[header];
  if (!mime)
    throw Error("Base64 이미지는 PNG·JPEG·WebP만 지원합니다 (SVG 제외).");
  const encoded = url.slice(comma + 1);
  let binary: string;
  try {
    binary = atob(encoded);
    if (btoa(binary) !== encoded) throw Error();
  } catch {
    throw Error("손상된 이미지 Base64입니다.");
  }
  if (!binary.length || binary.length > IMAGE_INPUT_MAX_BYTES)
    throw Error("Base64 이미지는 1바이트 이상 8MiB 이하여야 합니다.");
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const signature =
    mime === "image/png"
      ? [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)
      : mime === "image/jpeg"
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : binary.startsWith("RIFF") && binary.slice(8, 12) === "WEBP";
  if (!signature)
    throw Error("이미지 MIME과 실제 파일 형식이 일치하지 않습니다.");
  return new Blob([bytes], { type: mime });
}
async function decodedImage(url: string) {
  const blob = imageInputBlob(url);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw Error("이미지 원문을 디코딩하지 못했습니다.");
  }
  try {
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width > 8192 ||
      bitmap.height > 8192 ||
      bitmap.width * bitmap.height > 16_000_000
    )
      throw Error("이미지는 최대 1,600만 픽셀·가로/세로 8,192입니다.");
    return { blob, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}
export async function decodeImageInput(url: string): Promise<Blob> {
  return (await decodedImage(url)).blob;
}
function replace(value: unknown, mapping: Map<string, string>): unknown {
  if (typeof value === "string") return mapping.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => replace(v, mapping));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, replace(v, mapping)]),
    );
  return value;
}
export async function prepareImageInput(
  object: CanvasObject,
  save: (blob: Blob) => Promise<string>,
  before?: CanvasObject,
  fitIn?: { width: number; height: number },
): Promise<CanvasObject> {
  if (!needsImageInput(object, before)) return object;
  const old = before?.kind === "image" ? sources(before.data) : [],
    mapping = new Map<string, string>();
  // Validate all sources before storing any; failed storage never publishes refs.
  const decoded = new Map<string, Awaited<ReturnType<typeof decodedImage>>>();
  for (const [i, value] of sources(object.data).entries())
    if (isImageDataUrl(value) && value !== old[i] && !decoded.has(value))
      decoded.set(value, await decodedImage(value));
  const primary =
    typeof object.data.url === "string"
      ? decoded.get(object.data.url)
      : undefined;
  if (primary && fitIn) {
    const scale = Math.min(
      1,
      fitIn.width / primary.width,
      fitIn.height / primary.height,
    );
    object = {
      ...object,
      width: Math.max(1, Math.round(primary.width * scale)),
      height: Math.max(1, Math.round(primary.height * scale)),
    };
  }
  for (const [raw, { blob }] of decoded) mapping.set(raw, await save(blob));
  return { ...object, data: replace(object.data, mapping) as ObjectData };
}
