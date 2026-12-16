import {
  imageBytes,
  imageTotal,
  readImageSet,
  type ImageSet,
} from "@workanything/ade-sdk/images";
import type { CanvasObject } from "../../document";
import { allowedAsset, digestFile, reference } from "../assets";
import { imageUrl, dimensionsOf } from "../art/pixels";
import { conceptHashes } from "../game/concepts";
import { ade, block, commit, link, nextPosition, record } from "../model";
import { prepare } from "../operation";
import type { SurfaceProps } from "../types";
import { referenceIndex, versions } from "../versions";
import { approvedResult } from "./output";

export function collection(
  objects: CanvasObject[],
  owner: CanvasObject,
  set: ImageSet,
) {
  const index = referenceIndex(objects);
  const outputs = [...index.values()].filter(
    (o) => ade(o)?.sourceId === owner.id,
  );
  const photos = outputs.filter(
    (o) => ade(o)?.tool === "art" && ade(o)?.kind === "agent-image",
  );
  const items = set.variants.map((v) =>
    photos.find(
      (o) => (ade(o)?.asset as { digest?: string })?.digest === v.sha256,
    ),
  );
  const missing = set.variants.filter((_, i) => !items[i]);
  const choices = outputs
    .filter((o) => ade(o)?.tool === "record" && ade(o)?.kind === "image-choice")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const picked = items.find((o) => o && o.id === ade(choices[0])?.selectedId);
  return { items, missing, picked };
}
async function examine(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = (seq: number[], start = 0) =>
    seq.every((v, i) => bytes[i + start] === v);
  if (file.type === "image/png" && signature([137, 80, 78, 71, 13, 10, 26, 10]))
    return "png";
  if (file.type === "image/jpeg" && signature([255, 216, 255])) return "jpg";
  if (
    file.type === "image/webp" &&
    signature([82, 73, 70, 70]) &&
    signature([87, 69, 66, 80], 8)
  )
    return "webp";
  throw Error("원본 PNG, JPEG, WebP 파일을 확인하세요.");
}
export async function matchFiles(
  files: File[],
  missing: ImageSet["variants"],
  signal: AbortSignal,
) {
  if (!missing.length || files.length !== missing.length)
    throw Error("남은 이미지 " + missing.length + "장을 함께 선택하세요.");
  if (
    files.some((f) => f.size > imageBytes) ||
    files.reduce((n, f) => n + f.size, 0) > imageTotal
  )
    throw Error("개별 파일은 최대 32 MiB, 전체는 64 MiB입니다.");
  const byHash = new Map<string, { file: File; ext: string }>();
  for (const file of files) {
    signal.throwIfAborted();
    const ext = await examine(file),
      hash = await digestFile(file);
    if (byHash.has(hash) || !missing.some((v) => v.sha256 === hash))
      throw Error(
        "응답의 이미지와 파일이 일치하지 않습니다. 원본을 다시 선택하세요.",
      );
    byHash.set(hash, { file, ext });
  }
  return missing.map((variant) => ({
    ...byHash.get(variant.sha256)!,
    variant,
  }));
}
export async function importSet(
  props: SurfaceProps,
  files: File[],
  signal: AbortSignal,
) {
  const { session, object, projectId } = props;
  const set = readImageSet(object.text);
  if (!set) throw Error("이미지 응답을 확인하세요.");
  const { check } = prepare(props);
  const approved = await approvedResult(session, object, false);
  const { missing } = collection(check().all, object, set);
  const entries = await matchFiles(files, missing, signal);
  const dimensions: { width: number; height: number }[] = [];
  // Validate the complete set before storing any files. Decode sequentially.
  for (const { file } of entries) {
    const { width, height } = await dimensionsOf(file, signal);
    dimensions.push({ width, height });
  }
  const sourceVersions = await versions([object]);
  const staged: Awaited<ReturnType<typeof reference>>[] = [];
  for (const { file, variant, ext } of entries) {
    signal.throwIfAborted();
    check();
    approved.check();
    const asset = await reference(
      session,
      object.id,
      projectId,
      file,
      "image-" + variant.sha256.slice(0, 16) + "." + ext,
      true,
    );
    if (asset.digest !== variant.sha256)
      throw Error("저장 전 파일이 변경되었습니다.");
    staged.push(asset);
  }
  signal.throwIfAborted();
  approved.check();
  const { all, owner } = check();
  const current = collection(all, owner, set);
  if (
    missing.length !== current.missing.length ||
    missing.some((v, i) => current.missing[i].sha256 !== v.sha256)
  )
    throw Error("연결된 이미지가 변경되었습니다. 남은 파일을 확인하세요.");
  const columns = Math.min(4, entries.length);
  const p = nextPosition(
    owner,
    all,
    columns * 342,
    Math.ceil(entries.length / columns) * 360,
  );
  const images = entries.map(({ variant }, i) => {
    const concept = conceptHashes.indexOf(variant.sha256);
    const result = block(
      "art",
      p.x + (i % columns) * 342,
      p.y + Math.floor(i / columns) * 360,
      p.z + i,
      {
        kind: "agent-image",
        sourceId: owner.id,
        sourceVersions,
        at: Date.now(),
        prompt: variant.prompt,
        asset: staged[i],
        ...dimensions[i],
        ...(concept < 0 ? {} : { concept }),
      },
      variant.title,
    );
    result.width = 310;
    result.height = 328;
    return result;
  });
  commit(session, [
    ...images,
    ...images.map((image) => link(owner, image, "output")),
  ]);
}
export async function selectImage(
  props: SurfaceProps,
  selected: CanvasObject,
  reason: string,
  signal: AbortSignal,
) {
  const { session, object } = props;
  const set = readImageSet(object.text);
  if (!set || reason.length > 1200)
    throw Error("이미지 응답과 선택 이유를 확인하세요.");
  const { check, captured } = prepare(props, [selected]);
  const approved = await approvedResult(session, object);
  const hash = await digestFile(
    await allowedAsset(session, imageUrl(selected), signal),
  );
  const sourceVersions = await versions(captured);
  signal.throwIfAborted();
  approved.check();
  const { all, owner } = check();
  const { items, picked } = collection(all, owner, set);
  const index = items.findIndex((item) => item?.id === selected.id);
  if (
    index < 0 ||
    picked?.id === selected.id ||
    set.variants[index].sha256 !== hash
  )
    throw Error("원본 이미지와 현재 선택을 다시 확인하세요.");
  const changes = record(
    session,
    owner,
    "선택 · " + selected.title,
    reason.trim() || selected.title,
    {
      kind: "image-choice",
      selectedId: selected.id,
      digest: hash,
      sourceVersions,
      actor: session.auth.user.id,
      receipt: approved.receipt,
    },
    [selected],
  );
  commit(session, changes);
}
