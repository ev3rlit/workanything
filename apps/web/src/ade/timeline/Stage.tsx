import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Film, Pause, Play, Repeat2 } from "lucide-react";
import type { Playback } from "./playback";
import { stamp, type Sound, type Source, type Score } from "./score";
import type { Library } from "./media";

export function mediaOf(source: Source, library?: Library) {
  const item = library?.get(source.id);
  return {
    title: item?.title ?? source.title,
    url: item?.url,
    peaks: item?.peaks ?? source.peaks,
    preview: item?.preview ?? source.preview,
  };
}
export function Wave({
  peaks,
  excerpt,
  duration,
}: {
  peaks?: number[];
  excerpt?: Sound;
  duration?: number;
}) {
  const lines = useMemo(() => {
    if (!peaks?.length) return "";
    let bars = peaks;
    if (excerpt && duration) {
      bars = peaks.slice(
        Math.floor((excerpt.from * peaks.length) / duration),
        Math.ceil((excerpt.to * peaks.length) / duration),
      );
      if (excerpt.reverse) bars.reverse();
    }
    const points = bars.map((val, i) => {
      const at = i / Math.max(1, bars.length - 1);
      const length = excerpt ? excerpt.to - excerpt.from : 0;
      const gain = excerpt
        ? excerpt.volume *
          Math.min(
            1,
            excerpt.fadeIn ? (at * length) / excerpt.fadeIn : 1,
            excerpt.fadeOut ? ((1 - at) * length) / excerpt.fadeOut : 1,
          )
        : 1;
      return [
        Math.round(1000 * at),
        Math.max(1, Math.round(Math.min(1, (val * gain) / 255) * 47)),
      ];
    });
    if (points.length < 2) return "";
    return (
      "M" +
      points.map(([x, y]) => x + "," + (50 - y)).join("L") +
      "L" +
      points
        .reverse()
        .map(([x, y]) => x + "," + (50 + y))
        .join("L") +
      "Z"
    );
  }, [peaks, excerpt, duration]);
  return (
    <svg
      className="ade-wave"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={lines || "M0 49H1000V51H0Z"} fill="currentColor" />
    </svg>
  );
}
function Movie({
  url,
  ms,
  playing,
  title,
  error,
}: {
  url: string;
  ms: number;
  playing: boolean;
  title: string;
  error: (s: string) => void;
}) {
  const target = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = target.current!;
    video.muted = true;
    video.src = url;
    return () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [url]);
  useEffect(() => {
    const video = target.current!;
    const align = () => {
      const time = ms / 1000;
      if (
        video.readyState >= 1 &&
        Math.abs(video.currentTime - time) > (playing ? 0.065 : 0.002)
      )
        video.currentTime = time;
    };
    align();
    video.addEventListener("loadedmetadata", align);
    return () => video.removeEventListener("loadedmetadata", align);
  }, [ms, playing, url]);
  useEffect(() => {
    const video = target.current!;
    if (!playing) {
      video.pause();
      return;
    }
    let live = true;
    void video.play().catch((e) => {
      if (live && e.name !== "AbortError")
        error("영상 재생 실패 · " + e.message);
    });
    return () => {
      live = false;
      video.pause();
    };
  }, [playing, url, error]);
  return <video ref={target} playsInline muted aria-label={title} />;
}
export function Stage({
  player,
  score,
  report,
  empty,
}: {
  player: Playback;
  score: Score;
  report: (s: string) => void;
  empty?: ReactNode;
}) {
  const { frame, playing, time, media } = player;
  const source = score.sources.find(
    (s) =>
      s.id ===
      (frame?.source ??
        (!score.shots.length ? score.sounds[0]?.source : undefined)),
  );
  const data = source && mediaOf(source, media);
  return (
    <div className="ade-film-stage">
      {source?.kind === "video" && data?.url && frame ? (
        <Movie
          key={frame.id}
          title={frame.title}
          url={data.url}
          ms={time - frame.start + frame.from}
          playing={playing}
          error={report}
        />
      ) : source?.kind === "audio" ? (
        <Wave
          peaks={data?.peaks}
          excerpt={score.sounds[0]}
          duration={source.duration}
        />
      ) : data?.preview || data?.url ? (
        <img
          src={data.url ?? data.preview}
          draggable={false}
          alt={frame?.title ?? data.title}
        />
      ) : !player.span ? (
        (empty ?? <Film size={34} strokeWidth={1.25} />)
      ) : null}
    </div>
  );
}
export function Bar({
  player,
  loop,
  change,
}: {
  player: Playback;
  loop: boolean;
  change: (next: boolean) => void;
}) {
  const label = player.playing ? "일시 정지" : "재생";
  return (
    <div className="ade-film-bar">
      <button
        type="button"
        aria-label={label}
        title={label + " (Space)"}
        onClick={() => void player.toggle()}
        disabled={!player.ready}
      >
        {player.playing ? (
          <Pause size={16} fill="currentColor" />
        ) : (
          <Play size={16} fill="currentColor" />
        )}
      </button>
      <output aria-label="현재 위치">{stamp(player.time)}</output>
      <input
        type="range"
        aria-label="재생 위치"
        aria-valuetext={stamp(player.time)}
        min={0}
        max={player.span || 1}
        step={1}
        value={player.time}
        disabled={!player.span}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            player.seek(
              player.time +
                (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1000 : 40),
            );
          }
        }}
        onChange={(e) => player.seek(e.currentTarget.valueAsNumber)}
      />
      <time>{stamp(player.span)}</time>
      <button
        aria-label="구간 반복"
        title="구간 반복"
        aria-pressed={loop}
        disabled={!player.span}
        onClick={() => change(!loop)}
      >
        <Repeat2 size={16} />
      </button>
    </div>
  );
}
