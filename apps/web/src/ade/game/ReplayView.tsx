import { useMemo, useState } from "react";
import { Select } from "../widgets";
import { errorText } from "../model";
import { engineNames, type EngineId } from "./garden";
import { playback } from "./replay";
import { ReplayStage } from "./Stage";
export default function ReplayView({
  raw,
  initial,
  active,
  editing,
}: {
  raw: unknown;
  initial: unknown;
  active: boolean;
  editing: boolean;
}) {
  const [engine, set] = useState<EngineId>(
    typeof initial === "string" && Object.hasOwn(engineNames, initial)
      ? (initial as EngineId)
      : "three",
  );
  const key = JSON.stringify(raw);
  const result = useMemo(() => {
    try {
      return { source: playback(raw) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [key]);
  if (!result.source) return <p role="alert">{result.error}</p>;
  const { source } = result;
  return (
    <>
      <div className="ade-row">
        <Select
          name="재생 엔진"
          value={engine}
          choices={engineNames}
          change={set}
        />
        <small>
          {source.tape.version} · {source.tape.samples.length}개 시점 일치
        </small>
      </div>
      {editing ? (
        <ReplayStage
          source={source}
          engine={engine}
          active={active}
          interactive={editing}
        />
      ) : null}
    </>
  );
}
