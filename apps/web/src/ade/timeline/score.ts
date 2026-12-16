import { z } from "zod";
import { canonical } from "../model";
const ms = z.int().min(0).max(300000);
const name = z.string().trim().min(1).max(140);
const id = z.string().min(1).max(180);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const asset = z.strictObject({
  digest: hash,
  bytes: z
    .int()
    .min(1)
    .max(32 * 1024 * 1024),
  name,
  mime: z.string().max(180),
  url: z.string().max(2048),
});
const source = z
  .strictObject({
    id,
    title: name,
    kind: z.enum(["audio", "video", "image"]),
    duration: ms,
    asset: asset.optional(),
    ref: id.optional(),
    version: hash.optional(),
    preview: z
      .string()
      .max(28000)
      .regex(/^data:image\/(jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/)
      .optional(),
    peaks: z.array(z.int().min(0).max(255)).max(600).optional(),
  })
  .refine(
    (v) =>
      v.duration > 0 &&
      ((!!v.ref && !!v.version && !v.asset) ||
        (!v.ref && !v.version && !!v.asset)),
  );
const cut = { id, source: id, from: ms, to: ms };
const shot = z.strictObject({
  ...cut,
  title: z.string().max(140),
  note: z.string().max(1200),
});
const sound = z.strictObject({
  ...cut,
  at: ms,
  volume: z.number().min(0).max(2),
  fadeIn: ms,
  fadeOut: ms,
  reverse: z.boolean(),
});
const change = z.strictObject({
  clip: id,
  volume: z.number().min(0).max(2),
  reverse: z.boolean(),
  repeat: z.int().min(1).max(8),
  muted: z.boolean(),
});
const alternate = z.strictObject({
  id,
  title: name,
  start: ms,
  end: ms,
  active: z.boolean(),
  original: z.array(sound).min(1).max(48),
  edits: z.array(change).max(48),
});
const score = z.strictObject({
  sources: z.array(source).max(48),
  shots: z.array(shot).max(80),
  sounds: z.array(sound).max(48),
  sections: z.array(alternate).max(16),
});
export type Source = z.infer<typeof source>;
export type Shot = z.infer<typeof shot>;
export type Sound = z.infer<typeof sound>;
export type Mix = z.infer<typeof change>;
export type Section = z.infer<typeof alternate>;
export type Score = z.infer<typeof score>;
export type Span = { start: number; end: number };
export type Listen = { id: string; side: "A" | "B" };
export const length = (cut: Shot | Sound) => cut.to - cut.from;
export const overlap = (a: Span, b: Span) => a.start < b.end && a.end > b.start;
export const range = (a: Sound) => ({ start: a.at, end: a.at + length(a) });
export const blank: Score = {
  sources: [],
  sounds: [],
  shots: [],
  sections: [],
};
export const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));
export function stamp(ms: number) {
  const ticks = Math.round(Math.abs(ms) / 10),
    secs = Math.floor(ticks / 100);
  return (
    Math.floor(secs / 60) +
    ":" +
    String(secs % 60).padStart(2, "0") +
    "." +
    String(ticks % 100).padStart(2, "0")
  );
}
export function positions(shots: Shot[]) {
  let at = 0;
  return shots.map((shot) => {
    const start = at;
    at += length(shot);
    return { ...shot, start, end: at };
  });
}
export function duration(data: Score) {
  return Math.max(
    data.shots.reduce((sum, shot) => sum + length(shot), 0),
    ...data.sounds.map((s) => s.at + length(s)),
  );
}
function validSound(clip: Sound, media?: Source) {
  return (
    media?.kind === "audio" &&
    length(clip) >= 20 &&
    clip.to <= media.duration &&
    clip.fadeIn + clip.fadeOut <= length(clip) &&
    clip.at + length(clip) <= 300000
  );
}
const unique = (ids: string[]) => new Set(ids).size === ids.length;
export function sequence(raw: unknown): Score {
  if (raw == null) return blank;
  const result = score.safeParse(raw);
  if (!result.success)
    throw Error("지원하지 않는 타임라인 형식 또는 구간 수입니다.");
  const data = result.data;
  const sources = new Map(data.sources.map((s) => [s.id, s]));
  if (
    !unique(
      [...data.sources, ...data.shots, ...data.sounds, ...data.sections].map(
        (s) => s.id,
      ),
    )
  )
    throw Error("중복된 타임라인 ID입니다.");
  if (duration(data) > 300000)
    throw Error("한 타임라인은 5분까지 편집할 수 있습니다.");
  const audio = data.sources
    .filter((s) => s.kind === "audio")
    .reduce((sum, s) => sum + s.duration, 0);
  if (audio > 600000) throw Error("음원 합계는 10분까지 열 수 있습니다.");
  for (const s of data.sounds)
    if (!validSound(s, sources.get(s.source)))
      throw Error("음원 범위와 페이드를 확인하세요.");
  for (const s of data.shots) {
    const media = sources.get(s.source);
    if (
      !media ||
      media.kind === "audio" ||
      length(s) < 40 ||
      s.to > media.duration
    )
      throw Error("장면 길이를 확인하세요.");
  }
  for (const s of data.sections) {
    if (
      s.end - s.start < 40 ||
      s.end > 300000 ||
      !unique(s.original.map((c) => c.id)) ||
      !unique(s.edits.map((c) => c.clip)) ||
      s.original.some(
        (c) => !validSound(c, sources.get(c.source)) || !overlap(s, range(c)),
      ) ||
      s.edits.some((e) => !s.original.some((c) => c.id === e.clip))
    )
      throw Error("편곡 범위를 확인하세요.");
    if (
      s.active &&
      data.sections.some((t) => t !== s && t.active && overlap(t, s))
    )
      throw Error("겹치는 구간은 한 편곡씩 적용하세요.");
  }
  return data;
}
export function append(data: Score, media: Source, at: number) {
  const id = crypto.randomUUID();
  const next = {
    ...data,
    sources: data.sources.some((o) => o.id === media.id)
      ? data.sources
      : [...data.sources, media],
  };
  if (media.kind === "audio") {
    const sound: Sound = {
      id,
      source: media.id,
      at,
      from: 0,
      to: media.duration,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      reverse: false,
    };
    next.sounds = [...data.sounds, sound];
  } else {
    const shot: Shot = {
      id,
      source: media.id,
      from: 0,
      to: media.kind === "image" ? 2000 : media.duration,
      title: media.title,
      note: "",
    };
    next.shots = [...data.shots, shot];
  }
  return { data: sequence(next), id };
}
export function trim(clip: Sound, start: number, end: number): Sound {
  const from = clip.reverse
    ? clip.to - (end - clip.at)
    : clip.from + start - clip.at;
  const to = from + end - start;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < clip.at ||
    end > range(clip).end ||
    to - from < 20
  )
    throw Error("20ms 이상 선택하세요.");
  const fadeIn = clamp(clip.fadeIn - (start - clip.at), 0, to - from);
  const fadeOut = clamp(
    clip.fadeOut - (range(clip).end - end),
    0,
    to - from - fadeIn,
  );
  return { ...clip, from, to, at: start, fadeIn, fadeOut };
}
export function editRange(
  data: Score,
  id: string,
  op: "trim" | "cut" | "split",
  region: Span,
) {
  const index = data.sounds.findIndex((c) => c.id === id);
  if (index < 0) throw Error("음원 구간을 선택하세요.");
  const clip = data.sounds[index];
  const start = Math.max(clip.at, region.start),
    last = range(clip).end,
    end = Math.min(last, region.end);
  const items: Sound[] = [];
  if (op === "trim") items.push(trim(clip, start, end));
  else if (op === "split") {
    items.push(trim(clip, clip.at, start), {
      ...trim(clip, start, last),
      id: crypto.randomUUID(),
    });
  } else {
    if (end - start < 20) throw Error("잘라낼 범위를 확인하세요.");
    if (start - clip.at >= 20) items.push(trim(clip, clip.at, start));
    if (last - end >= 20)
      items.push({
        ...trim(clip, end, last),
        id: items.length ? crypto.randomUUID() : clip.id,
      });
  }
  return sequence({
    ...data,
    sounds: [
      ...data.sounds.slice(0, index),
      ...items,
      ...data.sounds.slice(index + 1),
    ],
  });
}
export function atTime(data: Score, ms: number) {
  const list = positions(data.shots);
  return (
    list.find((o) => ms >= o.start && ms < o.end) ??
    (list.at(-1)?.end === ms ? list.at(-1) : undefined)
  );
}
export function createSection(data: Score, span: Span, title: string): Section {
  const original = data.sounds.filter((c) => overlap(range(c), span));
  if (
    !original.length ||
    span.start < 0 ||
    span.end > duration(data) ||
    span.end - span.start < 40
  )
    throw Error("음원과 겹치는 구간을 선택하세요.");
  return {
    id: crypto.randomUUID(),
    title,
    ...span,
    active: false,
    original,
    edits: original.map((s) => ({
      clip: s.id,
      volume: s.volume,
      reverse: s.reverse,
      muted: false,
      repeat: 1,
    })),
  };
}
export function stale(data: Score, section: Section) {
  return (
    canonical(section.original) !==
    canonical(data.sounds.filter((c) => overlap(range(c), section)))
  );
}
export function chooseSection(data: Score, id: string, active: boolean) {
  const s = data.sections.find((c) => c.id === id);
  if (!s || (active && stale(data, s)))
    throw Error("원곡이 바뀌었습니다. 현재 구간에서 다시 분기하세요.");
  return sequence({
    ...data,
    sections: data.sections.map((c) =>
      c.id === id
        ? { ...c, active }
        : active && overlap(s, c)
          ? { ...c, active: false }
          : c,
    ),
  });
}

export type Slice = {
  sound: Sound;
  start: number;
  end: number;
  partStart: number;
  partEnd: number;
  repeat: number;
  gain: number;
  reversed: boolean;
};
// Use the exact same partitions for live listening, A/B audition and lossless export.
export function slices(data: Score, listen?: Listen): Slice[] {
  const preview = listen && data.sections.find((s) => s.id === listen.id);
  const applied = data.sections.filter(
    (s) => s.active && !stale(data, s) && (!preview || !overlap(s, preview)),
  );
  const sounds = preview
    ? [
        ...data.sounds.map((c) => ({ ...c, scope: "outside" as const })),
        ...preview.original.map((c) => ({ ...c, scope: "inside" as const })),
      ]
    : data.sounds.map((c) => ({ ...c, scope: "outside" as const }));
  if (preview && listen?.side === "B") applied.push(preview);
  return sounds.flatMap((sound) => {
    const span = range(sound);
    const cuts = [
      ...new Set([
        span.start,
        span.end,
        ...[...applied, ...(preview ? [preview] : [])]
          .flatMap((s) => [s.start, s.end])
          .filter((t) => t > span.start && t < span.end),
      ]),
    ].sort((a, b) => a - b);
    const result: Slice[] = [];
    for (let i = 1; i < cuts.length; i++) {
      const start = cuts[i - 1],
        end = cuts[i];
      const inPreview = preview && start >= preview.start && end <= preview.end;
      if (preview && inPreview !== (sound.scope === "inside")) continue;
      const section = applied.find((s) => s.start <= start && s.end >= end);
      const edit = section?.edits.find((e) => e.clip === sound.id);
      const gain = edit?.muted ? 0 : (edit?.volume ?? sound.volume);
      const repeat = edit?.repeat ?? 1;
      if (!gain) continue;
      for (let j = 0; j < repeat; j++) {
        const from = start + Math.round((j * (end - start)) / repeat);
        const to = start + Math.round(((j + 1) * (end - start)) / repeat);
        if (to <= from) continue;
        const reverse =
          edit?.reverse !== undefined && edit.reverse !== sound.reverse;
        const partStart = reverse ? end - (to - from) : start;
        result.push({
          sound,
          start: from,
          end: to,
          partStart,
          partEnd: partStart + to - from,
          repeat,
          gain,
          reversed: edit?.reverse ?? sound.reverse,
        });
      }
    }
    return result;
  });
}
export function offset(part: Slice, at: number) {
  const { sound, start, partStart, partEnd, reversed } = part;
  const low = sound.reverse
    ? sound.to - (partEnd - sound.at)
    : sound.from + partStart - sound.at;
  return reversed
    ? low + (partEnd - partStart) - (at - start)
    : low + at - start;
}
export function envelope(part: Slice, at: number) {
  const { sound } = part;
  const pos = at - sound.at;
  return (
    part.gain *
    Math.max(
      0,
      Math.min(
        1,
        sound.fadeIn ? pos / sound.fadeIn : 1,
        sound.fadeOut ? (length(sound) - pos) / sound.fadeOut : 1,
      ),
    )
  );
}
