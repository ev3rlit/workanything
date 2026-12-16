import { useState } from "react";
import type { Device, Render, Simulation } from "./client";
import type { Assignment } from "./plan";
import { partition, plan } from "./plan";
import { errorText } from "../model";
import { statusLabel } from "../channels/local";
import { reading } from "../channels/usePorts";
import type { Change } from "@workanything/ade-sdk";

export type InputSignals = { frame?: Change<number>; gravity?: Change<number> };
function number(
  change: Change<number> | undefined,
  local: number,
  label: string,
) {
  const value = reading(change);
  if (change && change.status !== "unlinked" && value === undefined)
    throw Error(label + " · " + statusLabel[change.status]);
  return value ?? local;
}
export function usePlanner() {
  const [excluded, exclude] = useState<string[]>([]);
  const [sceneId, choose] = useState("");
  const [start, setStart] = useState<number>();
  const [end, setEnd] = useState<number>();
  const [test, edit] = useState({
    gravity: 9.81,
    height: 10,
    variation: 0.2,
    samples: 10000,
    seed: 42,
  });
  const [parts, split] = useState<number>();
  return {
    excluded,
    exclude,
    sceneId,
    choose,
    start,
    setStart,
    end,
    setEnd,
    test,
    edit,
    parts,
    split,
  };
}
export function Planner({
  devices,
  mode,
  draft,
  signals,
  disabled,
  send,
  report,
}: {
  devices: Device[];
  mode: "simulation" | "render";
  draft: ReturnType<typeof usePlanner>;
  signals: InputSignals;
  disabled: boolean;
  send: (plan: Assignment[]) => Promise<void>;
  report: (message: string) => void;
}) {
  const render = mode === "render";
  const {
    excluded,
    exclude,
    sceneId,
    choose,
    start,
    setStart,
    end,
    setEnd,
    test,
    edit,
    parts,
    split,
  } = draft;
  const [busy, working] = useState(false);
  const choices = devices
    .map((d) => d.info)
    .filter((c) => (render ? c.render?.scenes.length : c.simulation));
  const selected = choices.filter((c) => !excluded.includes(c.device));
  const scenes = Array.from(
    new Map(
      choices.flatMap((c) =>
        (c.render?.scenes ?? []).map((s) => {
          const engine = c.render!.engine;
          const key = JSON.stringify([s.name, s.revision, engine]);
          return [key, { ...s, key, engine }] as const;
        }),
      ),
    ).values(),
  );
  const scene = scenes.find((s) => s.key === sceneId) ?? scenes[0];
  const single = !!signals.frame && signals.frame.status !== "unlinked";
  const controlled = !!signals.gravity && signals.gravity.status !== "unlinked";
  const first = single ? reading(signals.frame) : (start ?? scene?.first);
  const last = single ? first : (end ?? first);
  const n = parts ?? Math.max(1, selected.length);
  let assignments: Assignment[] = [];
  let issue = "";
  try {
    if (selected.length === 0) throw Error("작업을 허용할 기기를 선택하세요.");
    if (render) {
      if (!scene) throw Error("등록된 장면이 없습니다.");
      const frame = number(signals.frame, first ?? 1, "프레임");
      if (
        !Number.isInteger(frame) ||
        last === undefined ||
        !Number.isInteger(last) ||
        last < frame ||
        last - frame >= 24
      )
        throw Error("연속된 정수 프레임 1~24개를 선택하세요.");
      const { engine, name, revision } = scene;
      assignments = plan(
        Array.from({ length: last - frame + 1 }, (_, i): Render => ({
          kind: "render",
          scene: name,
          revision,
          frame: frame + i,
          engine,
        })),
        selected,
      );
    } else {
      const input: Omit<Simulation, "offset"> = {
        kind: "simulation",
        ...test,
        gravity: number(signals.gravity, test.gravity, "중력"),
      };
      if (input.gravity < 0.1 || input.gravity > 40)
        throw Error("중력 범위 0.1 ~ 40 m/s²");
      assignments = plan(partition(input, n), selected);
    }
  } catch (e) {
    issue = errorText(e);
  }
  if (!choices.length)
    return (
      <div className="ade-device-empty">
        <span>{render ? "렌더 가능한 장면 없음" : "실험 기기 없음"}</span>
      </div>
    );
  const submit = async () => {
    if (disabled || busy || !assignments.length) return;
    working(true);
    report("");
    try {
      await send(assignments);
    } catch (e) {
      report(errorText(e));
    } finally {
      working(false);
    }
  };
  return (
    <form
      className="ade-body ade-machine-plan"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={disabled || busy}>
        {render && scene ? (
          <>
            <label className="ade-spanning">
              장면
              <select
                aria-label="장면"
                value={scene.key}
                onChange={(e) => {
                  choose(e.target.value);
                  setStart(undefined);
                  setEnd(undefined);
                }}
              >
                {scenes.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name} · {s.engine.replace("BLENDER_", "")} ·{" "}
                    {s.revision.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            {single ? (
              <label>
                연결된 프레임
                <output aria-label="연결된 프레임">{first ?? "—"}</output>
              </label>
            ) : (
              <>
                <label>
                  시작 프레임
                  <input
                    aria-label="시작 프레임"
                    type="number"
                    required
                    min={1}
                    value={Number.isFinite(first) ? first : ""}
                    onChange={(e) => setStart(e.target.valueAsNumber)}
                  />
                </label>
                <label>
                  끝 프레임
                  <input
                    aria-label="끝 프레임"
                    type="number"
                    required
                    min={Number.isFinite(first) ? first : 1}
                    value={Number.isFinite(last) ? last : ""}
                    onChange={(e) => setEnd(e.target.valueAsNumber)}
                  />
                </label>
              </>
            )}
          </>
        ) : (
          <>
            {(
              [
                ["height", "높이 (m)", 1, 5000],
                ["gravity", "중력 (m/s²)", 0.1, 40],
                ["variation", "높이 편차", 0, 0.75],
                ["seed", "시드", 0, 4294967295],
                ["samples", "표본 수", 1, 1e9],
              ] as const
            ).map(([key, label, min, max]) =>
              key === "gravity" && controlled ? (
                <label key={key}>
                  {label}
                  <output aria-label="연결된 중력">
                    {reading(signals.gravity) ?? "—"}
                  </output>
                </label>
              ) : (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    required
                    aria-label={label}
                    min={min}
                    max={max}
                    step={key === "samples" || key === "seed" ? 1 : "any"}
                    value={Number.isFinite(test[key]) ? test[key] : ""}
                    onChange={(e) =>
                      edit({ ...test, [key]: e.target.valueAsNumber })
                    }
                  />
                </label>
              ),
            )}
            <label>
              분할 수
              <input
                type="number"
                required
                aria-label="분할 수"
                min={1}
                max={64}
                step={1}
                value={Number.isFinite(n) ? n : ""}
                onChange={(e) => split(e.target.valueAsNumber)}
              />
            </label>
          </>
        )}
      </fieldset>
      <div className="ade-machine-options">
        {choices.map((c) => {
          const part = assignments.filter((a) => a.device === c.device);
          const range = c.render?.scenes.find(
            (s) =>
              s.name === scene?.name &&
              s.revision === scene.revision &&
              c.render?.engine === scene.engine,
          );
          return (
            <label key={c.device}>
              <input
                type="checkbox"
                aria-label={c.name + " 배정"}
                checked={selected.includes(c)}
                disabled={disabled || busy}
                onChange={(e) =>
                  exclude(
                    e.target.checked
                      ? excluded.filter((i) => i !== c.device)
                      : [...excluded, c.device],
                  )
                }
              />
              <span>{c.name}</span>
              <small>
                {render
                  ? range
                    ? range.first + "–" + range.last + " f"
                    : "장면 불일치"
                  : c.simulation!.maxSamples.toLocaleString() + "개 이내"}
              </small>
              <output aria-label={c.name + " 작업 수"}>{part.length}</output>
            </label>
          );
        })}
      </div>
      <footer>
        {issue ? <small role="alert">{issue}</small> : null}
        <button
          type="submit"
          className="ade-primary"
          disabled={busy || disabled || !assignments.length}
        >
          {render ? "렌더링" : "실험 실행"}
        </button>
      </footer>
    </form>
  );
}
