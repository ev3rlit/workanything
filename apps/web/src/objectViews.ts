import type { CanvasObject } from "./document";

export const IMAGE_VIEW = "workanything.image-view.v1";
export const CODE_REFERENCE = "workanything.code-reference.v1";
export type Crop = { x: number; y: number; width: number; height: number };
export type ImageView = {
  namespace: typeof IMAGE_VIEW;
  sourceUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  crop: Crop;
};
export const FULL_CROP: Crop = { x: 0, y: 0, width: 1, height: 1 };
export function validCrop(crop: Crop) {
  return (
    Object.values(crop).every(Number.isFinite) &&
    crop.x >= 0 &&
    crop.y >= 0 &&
    crop.width >= 0.001 &&
    crop.height >= 0.001 &&
    crop.x + crop.width <= 1.000000001 &&
    crop.y + crop.height <= 1.000000001
  );
}
export function imageView(object: CanvasObject): ImageView | null {
  const candidate = object.data.imageView as Partial<ImageView> | undefined;
  if (
    candidate?.namespace !== IMAGE_VIEW ||
    candidate.sourceUrl !== object.data.url ||
    !candidate.crop ||
    !validCrop(candidate.crop) ||
    !Number.isFinite(candidate.sourceWidth) ||
    !Number.isFinite(candidate.sourceHeight) ||
    !(Number(candidate.sourceWidth) >= 1) ||
    !(Number(candidate.sourceHeight) >= 1)
  )
    return null;
  return candidate as ImageView;
}
export function imageViewBox(view: ImageView) {
  return [
    view.crop.x * view.sourceWidth,
    view.crop.y * view.sourceHeight,
    view.crop.width * view.sourceWidth,
    view.crop.height * view.sourceHeight,
  ].join(" ");
}
export type ImageDimensions = { width: number; height: number };
export function imageSourceRef(object: CanvasObject) {
  return String(
    object.data.url ??
      (object.data.localFileId ? `local-file:${object.data.localFileId}` : ""),
  );
}
export function imageAspectRatio(
  object: CanvasObject,
  natural?: ImageDimensions,
) {
  if (object.kind !== "image") return null;
  const view = imageView(object);
  const stored = object.data.imageSize as
    (ImageDimensions & { sourceUrl: string }) | undefined;
  const size =
    natural ??
    (view
      ? { width: view.sourceWidth, height: view.sourceHeight }
      : stored?.sourceUrl === imageSourceRef(object)
        ? stored
        : undefined);
  if (
    !size ||
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  )
    return null;
  const crop = view?.crop ?? FULL_CROP;
  return (size.width * crop.width) / (size.height * crop.height);
}
/** Width is the stable size; the visible original/crop determines the height. */
export function fitImageObject(
  object: CanvasObject,
  natural?: ImageDimensions,
): CanvasObject {
  const ratio = imageAspectRatio(object, natural);
  return ratio ? { ...object, height: object.width / ratio } : object;
}
export function imageResize(object: CanvasObject, dx: number, dy: number) {
  const ratio = imageAspectRatio(object) ?? object.width / object.height;
  const delta = Math.abs(dx) >= Math.abs(dy * ratio) ? dx : dy * ratio;
  const width = Math.max(48, 40 * ratio, object.width + delta);
  return { width, height: width / ratio };
}
export function pointInImage(
  client: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  natural: { width: number; height: number },
  crop: Crop = FULL_CROP,
): { x: number; y: number } | null {
  const scale = Math.min(
    rect.width / (natural.width * crop.width),
    rect.height / (natural.height * crop.height),
  );
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const width = natural.width * crop.width * scale,
    height = natural.height * crop.height * scale;
  const x = client.x - rect.left - (rect.width - width) / 2,
    y = client.y - rect.top - (rect.height - height) / 2;
  if (x < 0 || y < 0 || x > width || y > height) return null;
  return {
    x: Math.min(1, Math.max(0, crop.x + x / (natural.width * scale))),
    y: Math.min(1, Math.max(0, crop.y + y / (natural.height * scale))),
  };
}
export const CODE_LANGUAGES = [
  "plain",
  "javascript",
  "typescript",
  "json",
  "python",
  "rust",
  "php",
  "sql",
  "html",
  "css",
  "bash",
  "csharp",
] as const;
export type CodeReference = {
  namespace: typeof CODE_REFERENCE;
  language: string;
  repository: string;
  file: string;
  startLine: number;
  endLine: number;
};
export function validCodeReference(value: CodeReference) {
  if (
    typeof value.language !== "string" ||
    typeof value.repository !== "string" ||
    typeof value.file !== "string"
  )
    return false;
  if (
    !CODE_LANGUAGES.includes(
      value.language as (typeof CODE_LANGUAGES)[number],
    ) ||
    value.repository.length > 300 ||
    value.file.length > 500 ||
    !Number.isInteger(value.startLine) ||
    !Number.isInteger(value.endLine) ||
    value.startLine < 1 ||
    value.endLine < value.startLine ||
    value.endLine > 1_000_000
  )
    return false;
  if (
    value.file &&
    (value.file.startsWith("/") ||
      value.file.startsWith("~") ||
      value.file.includes("\\") ||
      value.file.includes(":") ||
      value.file
        .split("/")
        .some((part) => part === ".." || part === "." || !part))
  )
    return false;
  if (
    /[\r\n\u0000]/.test(value.repository + value.file) ||
    value.repository.startsWith("/") ||
    value.repository.startsWith("~") ||
    value.repository.includes("\\")
  )
    return false;
  if (value.repository.includes("://")) {
    try {
      const url = new URL(value.repository);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return false;
    } catch {
      return false;
    }
  } else if (value.repository.includes(":")) return false;
  return true;
}
export function codeReference(object: CanvasObject): CodeReference {
  const value = object.data.codeReference as Partial<CodeReference> | undefined;
  const fallback: CodeReference = {
    namespace: CODE_REFERENCE,
    language: "javascript",
    repository: "",
    file: "",
    startLine: 1,
    endLine: 1,
  };
  return value?.namespace === CODE_REFERENCE &&
    validCodeReference(value as CodeReference)
    ? (value as CodeReference)
    : fallback;
}
