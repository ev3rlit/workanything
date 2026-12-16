import type { CanvasObject, DocumentSession } from "../../document";
import { isStoredAsset } from "../../assetSource";
import { allowedAsset, digestFile, reference } from "../assets";
import { canonical, commit, configure, link } from "../model";
import { version, fingerprint, referenceIndex } from "../versions";
import {
  imageUrl,
  pixelsOf,
  readPixels,
  drawPixels,
  asBlob,
  surface,
} from "../art/pixels";
import { prepare } from "../operation";
import type { SurfaceProps } from "../types";
import { append, sequence, type Source, type Score } from "./score";

export type Media = {
  url?: string;
  audio?: AudioBuffer;
  title: string;
  preview?: string;
  peaks?: number[];
};
export type Library = Map<string, Media>;
export function release(library: Library) {
  for (const { url } of library.values()) if (url) URL.revokeObjectURL(url);
  library.clear();
}
export const mediaUrl = (o: CanvasObject) =>
  imageUrl(o) ||
  ((o.kind === "audio" || o.kind === "video") &&
  isStoredAsset(String(o.data.url))
    ? String(o.data.url)
    : "");
export function inputs(props: SurfaceProps) {
  return [...referenceIndex(props.objects).values()].filter(
    (o) => o.id !== props.object.id && mediaUrl(o),
  );
}
export function inputSignature(sources: Source[], objects: CanvasObject[]) {
  const refs = referenceIndex(objects);
  return canonical(
    sources.map((s) => {
      const ref = s.ref && refs.get(s.ref);
      return [s, ref ? fingerprint(ref) : null];
    }),
  );
}
function inspect(file: Blob) {
  if (!file.size || file.size > 32 * 1024 * 1024)
    throw Error("파일 크기는 1 Byte~32 MiB입니다.");
}
async function fromCanvas(
  session: DocumentSession,
  o: CanvasObject,
  signal: AbortSignal,
) {
  if (imageUrl(o))
    return asBlob(drawPixels((await readPixels(session, o, signal)).pixels));
  return allowedAsset(session, mediaUrl(o), signal);
}
async function load(
  session: DocumentSession,
  media: Source,
  signal: AbortSignal,
) {
  let file: Blob;
  let title = media.title;
  if (media.asset) {
    if (!isStoredAsset(media.asset.url))
      throw Error("프로젝트에 저장한 파일만 열 수 있습니다.");
    file = await allowedAsset(session, media.asset.url, signal);
    inspect(file);
    if (
      file.size !== media.asset.bytes ||
      (await digestFile(file)) !== media.asset.digest
    )
      throw Error(title + " · 원본 해시 불일치");
    if (media.asset.mime !== file.type)
      file = file.slice(0, file.size, media.asset.mime);
  } else {
    const o = referenceIndex(session.snapshot().objects).get(media.ref!);
    if (!o || !mediaUrl(o) || media.version !== (await version(o)).hash)
      throw Error(
        "참조 자료가 바뀌었거나 접근이 제한되었습니다. 해당 구간을 제거하고 다시 연결하세요.",
      );
    file = await fromCanvas(session, o, signal);
    title = o.title;
  }
  signal.throwIfAborted();
  inspect(file);
  return { file, title };
}
function peaks(buffer: AudioBuffer) {
  const n = Math.min(520, buffer.length);
  const bars = new Array<number>(n).fill(0);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const j = Math.floor((i * n) / data.length);
      bars[j] = Math.max(
        bars[j],
        Math.min(255, Math.round(255 * Math.abs(data[i]))),
      );
    }
  }
  return bars;
}
function poster(image: CanvasImageSource, width: number, height: number) {
  const ratio = Math.min(240 / width, 144 / height, 1);
  const ctx = surface(
    Math.max(1, Math.round(width * ratio)),
    Math.max(1, Math.round(height * ratio)),
  );
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  const v = ctx.canvas.toDataURL("image/webp", 0.68);
  if (v.length <= 28000) return v;
  return ctx.canvas.toDataURL("image/jpeg", 0.38);
}
function validateDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < 20 || ms > 300000)
    throw Error("20ms 이상, 5분 이내의 미디어를 선택하세요.");
  return Math.round(ms);
}
async function movie(file: Blob, signal: AbortSignal) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => end(Error("영상을 읽는 시간이 초과되었습니다.")),
        16000,
      );
      function end(error?: Error) {
        clearTimeout(timeout);
        video.onloadeddata = video.onerror = null;
        signal.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve();
      }
      function cancel() {
        end(Error("읽기 취소"));
      }
      video.onloadeddata = () => end();
      video.onerror = () =>
        end(Error("이 환경에서 재생할 수 없는 영상입니다."));
      signal.addEventListener("abort", cancel, { once: true });
      video.src = url;
    });
    const duration = validateDuration(video.duration * 1000);
    if (
      !video.videoWidth ||
      !video.videoHeight ||
      video.videoWidth * video.videoHeight > 16_777_216
    )
      throw Error("영상 해상도를 확인하세요.");
    return {
      duration,
      preview: poster(video, video.videoWidth, video.videoHeight),
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
async function analyse(
  kind: Source["kind"],
  file: Blob,
  signal: AbortSignal,
): Promise<{
  duration: number;
  preview?: string;
  audio?: AudioBuffer;
  peaks?: number[];
}> {
  signal.throwIfAborted();
  inspect(file);
  if (kind === "audio") {
    const decoder = new OfflineAudioContext(2, 1, 44100);
    const bytes = await file.arrayBuffer();
    signal.throwIfAborted();
    const audio = await decoder.decodeAudioData(bytes).catch(() => {
      throw Error("읽을 수 있는 음성 트랙이 없습니다.");
    });
    signal.throwIfAborted();
    const duration = validateDuration(audio.duration * 1000);
    if (audio.numberOfChannels > 2)
      throw Error("모노 또는 스테레오 음원을 선택하세요.");
    return { duration, audio, peaks: peaks(audio) };
  }
  if (kind === "video") return movie(file, signal);
  const image = drawPixels(await pixelsOf(file, signal));
  return {
    duration: 300000,
    preview: poster(image, image.width, image.height),
  };
}
export async function openLibrary(
  session: DocumentSession,
  sources: Source[],
  signal: AbortSignal,
) {
  const library: Library = new Map();
  let bytes = 0;
  try {
    for (const source of sources) {
      const { file, title } = await load(session, source, signal);
      bytes += file.size;
      if (bytes > 128 * 1024 * 1024)
        throw Error("한 번에 128 MiB까지 편집할 수 있습니다.");
      const meta = await analyse(source.kind, file, signal);
      signal.throwIfAborted();
      if (Math.abs(source.duration - meta.duration) > 20)
        throw Error(title + " · 원본 길이가 바뀌었습니다.");
      library.set(source.id, {
        title,
        preview: meta.preview,
        peaks: meta.peaks,
        audio: meta.audio,
        url: source.kind === "audio" ? undefined : URL.createObjectURL(file),
      });
    }
    return library;
  } catch (e) {
    release(library);
    throw e;
  }
}
function kindOf(file: File | CanvasObject): Source["kind"] {
  const kind =
    file instanceof File
      ? file.type.split("/")[0]
      : imageUrl(file)
        ? "image"
        : file.kind;
  if (kind === "audio" || kind === "video" || kind === "image") return kind;
  throw Error("오디오, 영상, 이미지 파일을 선택하세요.");
}
export function retain(data: Score) {
  const used = new Set(
    [
      ...data.sounds,
      ...data.shots,
      ...data.sections.flatMap((s) => s.original),
    ].map((s) => s.source),
  );
  return sequence({
    ...data,
    sources: data.sources.filter((s) => used.has(s.id)),
  });
}
export function save(props: SurfaceProps, data: Score, extra?: CanvasObject) {
  const { session } = props;
  const { all, owner } = prepare(props, extra ? [extra] : []).check();
  const score = retain(data);
  const wires = all.filter(
    (o) =>
      o.kind === "connector" &&
      o.data.timeline === owner.id &&
      o.data.toId === owner.id,
  );
  const removed = wires.filter(
    (w) => !score.sources.some((s) => s.ref === w.data.fromId),
  );
  if (removed.some((w) => w.data.locked))
    throw Error("참조 연결이 잠겨 있습니다.");
  const added = [];
  if (extra && !wires.some((w) => w.data.fromId === extra.id)) {
    const wire = link(extra, owner, "reference");
    wire.data.timeline = owner.id;
    added.push(wire);
  }
  commit(session, added, () => {
    configure(session, owner.id, {
      score,
      sourceVersions: score.sources.flatMap((s) =>
        s.ref ? [{ objectId: s.ref, hash: s.version }] : [],
      ),
    });
    removed.forEach((w) => session.objects.delete(w.id));
  });
  props.report("");
}
export async function insert(
  props: SurfaceProps,
  data: Score,
  input: File | CanvasObject | Source,
  at: number,
  signal: AbortSignal,
  extract = false,
) {
  const { session, object, projectId } = props;
  const file = input instanceof File;
  const supplied = !file && "duration" in input ? (input as Source) : undefined;
  const ref = !file && !supplied ? (input as CanvasObject) : undefined;
  const { check } = prepare(props, ref ? [ref] : []);
  const kind = extract
    ? "audio"
    : (supplied?.kind ?? kindOf(input as File | CanvasObject));
  if (supplied && !extract) {
    const next = append(data, supplied, at);
    save(props, next.data);
    return next.id;
  }
  const sourceFile = file
    ? input
    : ref
      ? await fromCanvas(session, ref, signal)
      : (await load(session, supplied!, signal)).file;
  const { duration, preview, peaks } = await analyse(kind, sourceFile, signal);
  check();
  signal.throwIfAborted();
  const digest = file ? await digestFile(input) : supplied?.asset?.digest;
  const hash = ref ? (await version(ref)).hash : supplied?.version;
  const prior = data.sources.find(
    (s) =>
      s.kind === kind &&
      (digest
        ? s.asset?.digest === digest
        : s.version === hash && s.ref === (ref?.id ?? supplied?.ref)),
  );
  const title = file
    ? input.name.slice(0, 120).trim() || "미디어"
    : (supplied?.title ?? (kind === "audio" ? "연결 음원" : "연결 장면"));
  const id = crypto.randomUUID();
  const existing =
    supplied?.asset ??
    data.sources.find((s) => s.asset && s.asset.digest === digest)?.asset;
  const asset = file
    ? (existing ??
      (await reference(
        session,
        object.id,
        projectId,
        input,
        title,
        kind === "image",
      )))
    : supplied?.asset;
  check();
  signal.throwIfAborted();
  const media: Source = prior ?? {
    id,
    kind,
    title,
    duration,
    ...(asset
      ? { asset, ...(preview ? { preview } : {}), ...(peaks ? { peaks } : {}) }
      : { ref: ref?.id ?? supplied?.ref, version: hash }),
  };
  const next = append(data, media, at);
  save(props, next.data, ref);
  return next.id;
}
