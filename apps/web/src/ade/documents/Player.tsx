import { useRef, useState } from "react";
import { Play } from "../game/replay";
import { Stage } from "../game/Stage";
import { startSnapshot, type Runtime } from "../game/runtime";
import type { Embed } from "./store";

// A saved rules snapshot runs without mounting the source object's port a second time.
export default function Player({
  value,
}: {
  value: Extract<Embed, { type: "play" }>;
}) {
  const controls = useRef<Runtime | null>(null);
  const [source, play] = useState(() => new Play(value.settings));
  const [snapshot, set] = useState(() => startSnapshot(source));
  return (
    <>
      {snapshot.error ? <p role="alert">{snapshot.error}</p> : null}
      <div className="ade-inline-game">
        <Stage
          source={source}
          controls={controls}
          engine={value.engine}
          active
          interactive
          automatic={false}
          snapshot={snapshot}
          onChange={set}
          restart={() => play(new Play(value.settings))}
        />
      </div>
    </>
  );
}
