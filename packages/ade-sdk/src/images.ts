/** Files are selected in the receiving application. No executable fields,
 * paths, source URLs or embedded file data are part of this exchange. */
export const imageSetVersion = "workanything.ade.images.v1" as const;
export type ImageVariant = Readonly<{
  title: string;
  prompt: string;
  sha256: string;
}>;
export type ImageSet = Readonly<{
  namespace: typeof imageSetVersion;
  title: string;
  variants: readonly ImageVariant[];
}>;
export type ImageInput = Readonly<{
  title: string;
  prompt: string;
  file: Blob;
}>;
export const imageBytes = 32 * 1024 * 1024;
export const imageTotal = 64 * 1024 * 1024;

function row(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}
const title = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length <= 96 &&
  !!v.trim() &&
  !/[\u0000-\u001f\u007f]/.test(v);

export function readImageSet(text: string): ImageSet | undefined {
  if (
    typeof text !== "string" ||
    text.length > 48000 ||
    !text.includes(imageSetVersion)
  )
    return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (
    !row(value, ["title", "namespace", "variants"]) ||
    value.namespace !== imageSetVersion ||
    !title(value.title) ||
    !Array.isArray(value.variants) ||
    !value.variants.length ||
    value.variants.length > 8
  )
    return;
  const variants: ImageVariant[] = [],
    seen = new Set<string>(),
    names = new Set<string>();
  for (const item of value.variants) {
    if (
      !row(item, ["title", "prompt", "sha256"]) ||
      !title(item.title) ||
      typeof item.prompt !== "string" ||
      item.prompt.length > 4096 ||
      typeof item.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(item.sha256) ||
      seen.has(item.sha256) ||
      names.has(item.title.trim())
    )
      return;
    variants.push({
      title: item.title.trim(),
      prompt: item.prompt,
      sha256: item.sha256,
    });
    seen.add(item.sha256);
    names.add(item.title.trim());
  }
  return { namespace: imageSetVersion, title: value.title.trim(), variants };
}

/** Prepare the JSON body for 'wa ade answer'. The caller hands the files to
 * the recipient separately. No project credentials or automatic uploads. */
export async function imageReply(name: string, items: readonly ImageInput[]) {
  if (
    !items.length ||
    items.length > 8 ||
    items.some(
      ({ file }) =>
        !file.size ||
        file.size > imageBytes ||
        !/^image\/(png|jpeg|webp)$/.test(file.type),
    ) ||
    items.reduce((n, x) => n + x.file.size, 0) > imageTotal
  )
    throw Error("Invalid image files");
  const variants: ImageVariant[] = [];
  for (const { file, title, prompt } of items) {
    const bytes = new Uint8Array(
      await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
    );
    const sha256 = Array.from(bytes, (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
    variants.push({ title, prompt, sha256 });
  }
  const result = readImageSet(
    JSON.stringify({ namespace: imageSetVersion, title: name, variants }),
  );
  if (!result) throw Error("Invalid image set");
  return {
    text: JSON.stringify(result),
    status: "complete" as const,
    changes: [],
  };
}
