import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Pause, Play as Start, RotateCcw } from "lucide-react";
import { commands, HZ, type EngineId } from "./garden";
import {
  Runtime,
  startSnapshot,
  type Source,
  type RuntimeSnapshot,
} from "./runtime";
import "./game.css";

export type Controls = MutableRefObject<Runtime | null>;
export function Stage({
  source,
  engine,
  active,
  interactive,
  direct = false,
  automatic,
  controls,
  snapshot,
  onChange,
  autoplay = true,
  restart,
  compact = false,
}: {
  source: Source;
  engine: EngineId;
  active: boolean;
  interactive: boolean;
  direct?: boolean;
  automatic: boolean;
  controls: Controls;
  snapshot: RuntimeSnapshot;
  onChange: (s: RuntimeSnapshot) => void;
  autoplay?: boolean;
  restart?: () => void;
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null),
    host = useRef<HTMLDivElement>(null);
  const [serial, connect] = useState(0),
    [shown, show] = useState(!document.hidden);
  const prev = useRef(snapshot),
    last = useRef(source),
    initialized = useRef(false),
    callback = useRef(onChange);
  callback.current = onChange;
  prev.current = snapshot;
  useEffect(() => {
    const change = () => show(!document.hidden);
    const blur = () => controls.current?.pause();
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", change);
    return () => {
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", change);
    };
  }, [controls]);
  const poster = useRef(false);
  poster.current = compact && active && shown;
  const allow = useRef(interactive);
  allow.current = interactive;
  useEffect(() => {
    if (!interactive) controls.current?.pause();
  }, [interactive, controls]);
  useEffect(() => {
    if (!shown || !active || compact) {
      if (!poster.current || last.current !== source)
        host.current?.replaceChildren();
      callback.current({
        ...prev.current,
        connected: false,
        running: false,
        waiting: false,
      });
      return;
    }
    const element = host.current!;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    element.replaceChildren(canvas);
    const rt = new Runtime(source, canvas, (s) => {
      callback.current(s);
      if (s.running && !allow.current) rt.pause();
    });
    const fresh = !initialized.current || source !== last.current;
    const first = fresh
      ? { ...startSnapshot(source), focus: "world" as const }
      : prev.current;
    callback.current({
      ...first,
      running: false,
      connected: false,
      waiting: true,
      error: undefined,
    });
    initialized.current = true;
    last.current = source;
    controls.current = rt;
    void rt
      .connect(
        engine,
        first.focus,
        fresh && autoplay && allow.current,
        automatic,
        first.state.tick,
      )
      .then(() => {
        if (controls.current !== rt) return;
        if (fresh && allow.current) box.current?.focus({ preventScroll: true });
      });
    return () => {
      if (poster.current) {
        try {
          const image = rt.poster();
          if (image) element.replaceChildren(image);
        } catch {
          element.replaceChildren();
        }
      }
      rt.dispose();
      if (controls.current === rt) controls.current = null;
      canvas.remove();
    };
  }, [source, engine, active, shown, serial, controls, compact]);
  const { state: s, connected, running, waiting, error, replay } = snapshot;
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const end = s.outcome !== "running" || (replay && s.tick >= snapshot.length);
  function toggle() {
    if (replay && end) controls.current?.seek(0);
    else if (end) {
      restart?.();
      return;
    }
    controls.current?.pause(running);
    box.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className="garden-console"
      data-live={!replay}
      data-connected={connected}
      data-running={running}
      data-engine={engine}
    >
      <div
        className="garden-screen"
        data-ade-inline={
          ((interactive || direct) && connected && !replay) || undefined
        }
        tabIndex={interactive && connected ? 0 : -1}
        data-ade-autofocus=""
        role="application"
        aria-label="달빛 정원 플레이 영역"
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Space P 1 2"
        aria-description="방향키 또는 드래그로 이동, 탭 또는 Space로 파동, 숫자 1과 2로 선택, P로 재생과 일시정지"
        ref={box}
        data-tick={s.tick}
        data-x={s.keeper.x}
        data-z={s.keeper.z}
        data-hp={s.keeper.hp}
        data-outcome={s.outcome}
        data-keys={snapshot.keys}
        data-focus={snapshot.focus}
        onKeyDown={(e) => {
          if (
            !interactive ||
            !connected ||
            e.target !== e.currentTarget ||
            e.nativeEvent.isComposing ||
            e.altKey ||
            e.metaKey ||
            e.ctrlKey
          )
            return;
          // Only a focused, connected scene consumes movement, pulse or pause.
          // Canvas shortcuts remain available outside the interaction.
          if (e.code === "KeyP") {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) toggle();
            return;
          }
          if (controls.current?.key(e.code, true)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onKeyUp={(e) => {
          if (controls.current?.key(e.code, false)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onBlur={() => {
          controls.current?.clear();
          drag.current = null;
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !(interactive || direct) || drag.current)
            return;
          e.stopPropagation();
          box.current?.focus({ preventScroll: true });
          if (replay || !running || snapshot.automatic) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || start.id !== e.pointerId) return;
          const dx = e.clientX - start.x,
            dy = e.clientY - start.y,
            length = Math.hypot(dx, dy);
          if (length < 6) {
            controls.current?.input(start.id, 0);
            return;
          }
          start.moved = true;
          const horizontal =
            Math.abs(dx) / length > 0.38
              ? dx > 0
                ? commands.right
                : commands.left
              : 0;
          const vertical =
            Math.abs(dy) / length > 0.38
              ? dy > 0
                ? commands.down
                : commands.up
              : 0;
          controls.current?.input(start.id, horizontal | vertical);
        }}
        onPointerUp={(e) => {
          if (drag.current?.id !== e.pointerId) return;
          if (!drag.current.moved)
            controls.current?.input(e.pointerId, commands.pulse);
          controls.current?.input(e.pointerId, 0);
          drag.current = null;
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.id === e.pointerId) {
            drag.current = null;
            controls.current?.input(e.pointerId, 0);
          }
        }}
      >
        <div className="garden-render" ref={host} />
      </div>
      {replay ? (
        <div className="ade-row garden-transport">
          {error ? <span role="alert">{error}</span> : null}
          {waiting ? (
            <progress aria-label="렌더러 로딩" />
          ) : !connected ? (
            <button onClick={() => connect((n) => n + 1)}>다시 연결</button>
          ) : (
            <button
              onClick={toggle}
              aria-label={running ? "일시정지" : end ? "다시 시작" : "계속"}
              title="P"
            >
              {running ? (
                <Pause size={15} />
              ) : end ? (
                <RotateCcw size={15} />
              ) : (
                <Start size={15} />
              )}
            </button>
          )}
          <input
            aria-label="재생 시점"
            type="range"
            min={0}
            max={snapshot.length}
            step={1}
            value={s.tick}
            onChange={(e) => controls.current?.seek(Number(e.target.value))}
          />
          <output aria-label="경과 시간">{(s.tick / HZ).toFixed(1)} s</output>
        </div>
      ) : null}
    </div>
  );
}
export function ReplayStage({
  source,
  engine,
  active,
  interactive,
}: {
  source: Source;
  engine: EngineId;
  active: boolean;
  interactive: boolean;
}) {
  const [snapshot, set] = useState(() => startSnapshot(source));
  const controls = useRef<Runtime | null>(null);
  return (
    <div className="garden-replay">
      <Stage
        {...{ source, engine, active, interactive, controls, snapshot }}
        onChange={set}
        automatic={false}
        autoplay={false}
      />
      <div className="ade-row">
        <span>
          {snapshot.state.tick} / {snapshot.length}
        </span>
        <button
          onClick={() =>
            controls.current?.seek(Math.max(0, source.tape.end - HZ * 2))
          }
        >
          종료 2초 전
        </button>
        <button onClick={() => controls.current?.seek(source.tape.end)}>
          마지막 상태
        </button>
        <small>{snapshot.renderer?.renderer}</small>
      </div>
    </div>
  );
}
