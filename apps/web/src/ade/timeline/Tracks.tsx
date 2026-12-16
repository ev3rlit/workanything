import { useRef, type PointerEvent } from "react";
import type { Playback } from "./playback";
import {
  clamp,
  length,
  positions,
  range,
  stamp,
  type Sound,
  type Score,
  type Span,
} from "./score";
import { mediaOf, Wave } from "./Stage";
type Props = {
  score: Score;
  player: Playback;
  selected: string;
  select: (s: string) => void;
  region?: Span;
  mark: (span?: Span) => void;
};
const pct = (n: number, total: number) => (n * 100) / total + "%";
export function Tracks({
  score,
  player,
  selected,
  select,
  region,
  mark,
}: Props) {
  const { time, media, span, frame, seek } = player;
  const drag = useRef<
    { id: number; from: number; left: number; width: number } | undefined
  >(undefined);
  if (!span) return null;
  const sources = new Map(score.sources.map((s) => [s.id, s]));
  function move(e: PointerEvent, sound: Sound, end = false) {
    const active = drag.current;
    if (!active || active.id !== e.pointerId) return;
    const at =
      sound.at +
      Math.round(
        clamp((e.clientX - active.left) / active.width, 0, 1) * length(sound),
      );
    const diff = Math.abs(active.from - at);
    if (diff >= 20) {
      mark({
        start: Math.min(at, active.from),
        end: Math.max(at, active.from),
      });
      seek(end ? Math.min(at, active.from) : at);
    } else if (end) {
      mark(undefined);
      seek(at);
    }
    if (end) drag.current = undefined;
  }
  return (
    <div className="ade-timeline-scroll">
      <div className="ade-timeline-track">
        <div className="ade-time-rule" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((n) => (
            <span key={n}>{stamp((span * n) / 4)}</span>
          ))}
        </div>
        {score.shots.length ? (
          <div className="ade-visual-lane">
            {positions(score.shots).map((shot) => {
              const m = mediaOf(sources.get(shot.source)!, media);
              return (
                <button
                  key={shot.id}
                  aria-label={shot.title + " 장면"}
                  title={shot.title + " · " + stamp(length(shot))}
                  aria-current={shot.id === frame?.id}
                  aria-pressed={selected === shot.id}
                  style={{ width: pct(length(shot), span) }}
                  onClick={() => {
                    select(shot.id);
                    seek(shot.start);
                  }}
                >
                  {m.preview ? (
                    <img src={m.preview} alt="" draggable={false} />
                  ) : null}
                  <span>{shot.title}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        {score.sounds.map((sound) => {
          const source = sources.get(sound.source)!;
          const info = mediaOf(source, media);
          return (
            <div className="ade-wave-lane" key={sound.id}>
              <button
                aria-label={info.title + " 파형"}
                title={
                  info.title +
                  " · " +
                  stamp(sound.at) +
                  " – " +
                  stamp(range(sound).end)
                }
                aria-pressed={selected === sound.id}
                style={{
                  marginLeft: pct(sound.at, span),
                  width: pct(length(sound), span),
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.focus({ preventScroll: true });
                  const { left, width } =
                    e.currentTarget.getBoundingClientRect();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const from =
                    sound.at +
                    Math.round(
                      clamp((e.clientX - left) / width, 0, 1) * length(sound),
                    );
                  drag.current = { id: e.pointerId, from, left, width };
                  select(sound.id);
                  mark(undefined);
                  seek(from);
                }}
                onPointerMove={(e) => move(e, sound)}
                onPointerUp={(e) => move(e, sound, true)}
                onPointerCancel={() => {
                  drag.current = undefined;
                  mark(undefined);
                }}
                onLostPointerCapture={() => {
                  drag.current = undefined;
                }}
                onClick={(e) => {
                  if (e.detail === 0) {
                    select(sound.id);
                    mark(range(sound));
                    seek(sound.at);
                  }
                }}
              >
                <Wave
                  peaks={info.peaks}
                  excerpt={sound}
                  duration={source.duration}
                />
              </button>
            </div>
          );
        })}
        {region ? (
          <i
            className="ade-wave-region"
            style={{
              left: pct(region.start, span),
              width: pct(region.end - region.start, span),
            }}
          />
        ) : null}
        <i className="ade-time-playhead" style={{ left: pct(time, span) }} />
      </div>
    </div>
  );
}
