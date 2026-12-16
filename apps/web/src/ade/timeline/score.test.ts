import { describe, it, expect } from "vitest";
import {
  append,
  atTime,
  blank,
  chooseSection,
  createSection,
  duration,
  editRange,
  envelope,
  offset,
  sequence,
  slices,
  stale,
  trim,
  type Source,
} from "./score";

const audio: Source = {
  id: "bell",
  kind: "audio",
  title: "bell",
  duration: 3000,
  ref: "file",
  version: "0".repeat(64),
};
const video: Source = { ...audio, id: "short", kind: "video", duration: 500 };
const data = append(blank, audio, 250).data;
const clip = data.sounds[0];
const span = { start: 1250, end: 2250 };
function branch() {
  const cut = createSection(data, span, "coda");
  cut.edits[0] = { ...cut.edits[0], volume: 0.5, repeat: 2, reverse: true };
  return sequence({ ...data, sections: [cut] });
}
describe("non-destructive timeline", () => {
  it("uses half-open shot spans and retains a still at the final boundary", () => {
    const a = append(blank, video, 0);
    const b = append(a.data, video, 0);
    expect(b.data.sources).toHaveLength(1);
    expect(duration(b.data)).toBe(1000);
    expect([499, 500, 1000, 1001].map((at) => atTime(b.data, at)?.id)).toEqual([
      a.id,
      b.id,
      b.id,
      undefined,
    ]);
  });
  it("maps reversed trims back to the original samples and refuses out-of-clip edits", () => {
    const original = { ...clip, fadeIn: 500, fadeOut: 250, reverse: true };
    const part = trim(original, 500, 1500);
    expect(part).toMatchObject({
      at: 500,
      from: 1750,
      to: 2750,
      fadeIn: 250,
      fadeOut: 0,
    });
    expect(original.from).toBe(0);
    expect(() => trim(clip, 200, 2500)).toThrow();
    expect(() => trim(clip, 900, 905)).toThrow();
  });
  it("cuts a gap, splits with new IDs, and checks fades and project bounds", () => {
    const cut = editRange(data, clip.id, "cut", span);
    expect(cut.sounds.map((s) => [s.at, s.from, s.to])).toEqual([
      [250, 0, 1000],
      [2250, 2000, 3000],
    ]);
    const split = editRange(data, clip.id, "split", span);
    expect(split.sounds[1].id).not.toBe(split.sounds[0].id);
    expect(duration(split)).toBe(duration(data));
    expect(() =>
      sequence({ ...data, sounds: [{ ...clip, fadeOut: 2000, fadeIn: 1001 }] }),
    ).toThrow();
    expect(() => append(data, audio, 299000)).toThrow();
    expect(() => sequence({ ...data, sources: [audio, audio] })).toThrow();
    expect(() =>
      sequence({ ...data, sources: [{ ...audio, version: "" }] }),
    ).toThrow();
  });
  it("uses the same position, loop, reversal and gain function in both mixers", () => {
    const score = branch();
    const { id } = score.sections[0];
    const a = slices(score, { id, side: "A" }),
      b = slices(score, { id, side: "B" });
    expect(a.map((p) => [p.start, p.end])).toEqual([
      [250, 1250],
      [2250, 3250],
      [1250, 2250],
    ]);
    const edits = b.filter((p) => p.reversed);
    expect(
      edits.map((p) => [p.start, p.end, offset(p, p.start), offset(p, p.end)]),
    ).toEqual([
      [1250, 1750, 2000, 1500],
      [1750, 2250, 2000, 1500],
    ]);
    expect(envelope(edits[0], 1480)).toBe(0.5);
    expect(
      slices(chooseSection(score, id, true)).filter((s) => s.reversed),
    ).toHaveLength(2);
    expect(slices(chooseSection(score, id, false))).toHaveLength(1);
    const faded = slices({
      ...data,
      sounds: [{ ...clip, fadeIn: 400, fadeOut: 600 }],
    })[0];
    expect([250, 450, 1700, 2950, 3250].map((t) => envelope(faded, t))).toEqual(
      [0, 0.5, 1, 0.5, 0],
    );
  });
  it("keeps A/B snapshots when the original changes and blocks stale adoption", () => {
    const score = branch(),
      id = score.sections[0].id;
    const changed = {
      ...chooseSection(score, id, true),
      sounds: [{ ...clip, volume: 0.3 }],
    };
    expect(stale(changed, changed.sections[0])).toBe(true);
    expect(slices(changed).map((p) => p.gain)).toEqual([0.3]);
    expect(slices(changed, { id, side: "B" }).map((p) => p.gain)).toEqual([
      0.3, 0.3, 0.5, 0.5,
    ]);
    expect(() => chooseSection(changed, id, true)).toThrow("원곡");
    expect(chooseSection(changed, id, false).sections[0].active).toBe(false);
  });
  it("deactivates overlapping branches without discarding either version", () => {
    const score = branch();
    const other = createSection(data, { start: 1000, end: 1500 }, "second");
    const complete = sequence({
      ...score,
      sections: [...score.sections, other],
    });
    expect(
      chooseSection(
        chooseSection(complete, score.sections[0].id, true),
        other.id,
        true,
      ).sections.map((s) => s.active),
    ).toEqual([false, true]);
    expect(() =>
      sequence({
        ...complete,
        sections: complete.sections.map((s) => ({ ...s, active: true })),
      }),
    ).toThrow("겹치는");
  });
});
