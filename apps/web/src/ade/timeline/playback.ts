import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Change } from "@workanything/ade-sdk";
import type { SurfaceProps } from "../types";
import { errorText } from "../model";
import { reading, usePorts } from "../channels/usePorts";
import { statusLabel } from "../channels/local";
import { timelinePorts } from "../channels/contracts";
import { inputSignature, openLibrary, release, type Library } from "./media";
import { Transport } from "./audio";
import {
  atTime,
  clamp,
  duration,
  type Listen,
  type Score,
  type Span,
} from "./score";

function useLibrary(
  { session, objects, active, editing, compact }: SurfaceProps,
  score: Score,
  watch: boolean,
) {
  const [ready, set] = useState<{
    key: string;
    media?: Library;
    error?: string;
  }>();
  const [revision, retry] = useState(0);
  const available = active && (editing || (watch && !compact));
  const key = useMemo(
    () => (available ? inputSignature(score.sources, objects) : ""),
    [available, score.sources, objects],
  );
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let opened: Library | undefined;
    set(undefined);
    void openLibrary(session, score.sources, controller.signal)
      .then((media) => {
        if (controller.signal.aborted) {
          release(media);
          return;
        }
        opened = media;
        set({ key, media });
      })
      .catch((e) => {
        if (!controller.signal.aborted) set({ key, error: errorText(e) });
      });
    return () => {
      controller.abort();
      if (opened) release(opened);
    };
  }, [session, key, revision]);
  return {
    media: ready?.key === key ? ready.media : undefined,
    issue: ready?.key === key ? ready.error : undefined,
    retry: () => retry((n) => n + 1),
  };
}
function invalid(c: Change<number> | undefined, max: number, label: string) {
  if (!c || c.status === "unlinked") return "";
  const n = reading(c);
  if (n === undefined) return label + " · " + statusLabel[c.status];
  if (n < 0 || n > max) return label + " · 0~" + max;
  return "";
}
export function usePlayback(
  props: SurfaceProps,
  score: Score,
  listen: Listen | undefined,
  loop: Span | undefined,
) {
  const { report, active, editing, session, object, readOnly } = props;
  const [signals, set] = useState<{
    gain?: Change<number>;
    time?: Change<number>;
  }>({});
  const ports = usePorts(props, timelinePorts, (p) => {
    const off = p.subscribe("time", (time) => set((s) => ({ ...s, time })));
    const end = p.subscribe("gain", (gain) => set((s) => ({ ...s, gain })));
    return () => {
      off();
      end();
    };
  });
  const span = duration(score);
  const { media, issue, retry } = useLibrary(
    props,
    score,
    !!signals.time && signals.time.status !== "unlinked",
  );
  const error =
    issue ||
    invalid(signals.gain, 2, "출력 음량") ||
    invalid(signals.time, span / 1000, "탐색 위치 (초)");
  const gain = error ? 0 : (reading(signals.gain) ?? 1);
  const running = useRef<Transport | undefined>(undefined);
  const timer = useRef(0);
  const [playing, play] = useState(false);
  const [cursor, move] = useState(0);
  const time = clamp(cursor, 0, span);
  const first = loop?.start ?? 0;
  const last = Math.min(loop?.end ?? span, span);
  const ready =
    !!media && !error && active && editing && span > 0 && last > first;
  const stop = useCallback(() => {
    cancelAnimationFrame(timer.current);
    running.current?.close();
    running.current = undefined;
    play(false);
  }, []);
  const seek = useCallback(
    (ms: number) => {
      stop();
      move(Math.round(clamp(ms, 0, span)));
    },
    [stop, span],
  );
  useEffect(() => {
    const n = reading(signals.time);
    if (n !== undefined && n >= 0 && n <= span / 1000) seek(n * 1000);
  }, [signals.time, span, seek]);
  useEffect(() => {
    if (!ready) stop();
    return stop;
  }, [ready, session, readOnly, object.id, media, stop]);
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", stop);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("blur", stop);
    };
  }, [stop]);
  useEffect(() => {
    if (running.current) running.current.volume = gain;
  }, [gain]);
  const bounds = useRef({ first, last, score, media, listen, loop });
  bounds.current = { first, last, score, media, listen, loop };
  function cue(start: number) {
    const { first, last, score, media, listen } = bounds.current;
    if (!media || last <= first) return;
    const at = start >= first && start < last ? start : first;
    running.current?.play(score, media, at, last, listen);
    move(at);
  }
  // A/B changes and edits keep their current absolute time.
  useEffect(() => {
    if (running.current) {
      try {
        cue(running.current.position);
      } catch (e) {
        stop();
        report(errorText(e));
      }
    }
  }, [listen?.id, listen?.side, score, first, last]);
  async function toggle() {
    if (running.current) {
      stop();
      return;
    }
    if (!ready) return;
    let player: Transport | undefined;
    try {
      player = new Transport(gain);
      running.current = player;
      await player.resume();
      if (running.current !== player) return;
      cue(time);
      play(true);
      report("");
      let update = -100;
      const tick = (now: number) => {
        if (!player || player !== running.current) return;
        const { first, last, loop } = bounds.current;
        const t = player.position;
        if (t >= last) {
          if (!loop) {
            move(last);
            stop();
            return;
          }
          try {
            cue(first);
          } catch (e) {
            stop();
            report(errorText(e));
            return;
          }
        } else if (now - update >= 25) {
          update = now;
          move(t);
          ports.current?.publish("level", player.level);
        }
        timer.current = requestAnimationFrame(tick);
      };
      timer.current = requestAnimationFrame(tick);
    } catch (e) {
      if (player === running.current) {
        stop();
        report(errorText(e));
      }
    }
  }
  const frame = atTime(score, time);
  const shot = score.shots.findIndex((s) => s.id === frame?.id);
  useEffect(() => {
    const p = ports.current;
    if (!p) return;
    p.publish("duration", span / 1000);
    if (!error && span > 0) p.publish("position", time / 1000);
    else p.clear("position");
    if (!error && shot !== -1) p.publish("shot", shot + 1);
    else p.clear("shot");
    if (!playing || error) p.clear("level");
  }, [active, session, object.id, time, span, shot, error, playing]);
  return {
    time,
    frame,
    playing,
    span,
    media,
    error,
    issue,
    retry,
    seek,
    gain,
    ready,
    stop,
    toggle,
  };
}
export type Playback = ReturnType<typeof usePlayback>;
