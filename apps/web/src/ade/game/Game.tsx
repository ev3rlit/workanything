import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CommandContext, Endpoint } from "@workanything/ade-sdk";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  errorText,
  record,
  sha256,
} from "../model";
import { controls as incoming } from "../channels/controls";
import { tune, type GameInput, type Signals } from "./inputs";
import { channels } from "../channels/session";
import {
  gamePorts,
  type Control,
  type EditorState,
} from "../channels/contracts";
import { referenceIndex, versions } from "../versions";
import type { SurfaceProps } from "../types";
import { engineNames, rulesSchema, type EngineId } from "./garden";
import {
  buildGame,
  sourceFor,
  versionOf,
  type Build,
  type Source,
} from "./binding";
import { Play, playback, outcomeText } from "./replay";
import { Runtime, startSnapshot, type RuntimeSnapshot } from "./runtime";
import { Stage } from "./Stage";
import { Idle } from "./Idle";
import { playerTools } from "./transport";
import "./game.css";

const observations = [
  "hp",
  "enemies",
  "dps",
  "ms",
  "cpu",
  "gpu",
  "memory",
] as const;
const applied = ["currentSpeed", "currentSpawnRate", "currentGravity"] as const;
const measurements = [...observations, ...applied] as const;
type Session = {
  input: Source;
  build: Build;
  play: Play;
  engine: EngineId;
  started: number;
};
function dependencies(input: Source) {
  return canonical([
    input.entry?.id,
    input.source,
    input.design,
    input.seed,
    input.table.id,
  ]);
}
export function engineId(value: unknown): EngineId {
  return typeof value === "string" && Object.hasOwn(engineNames, value)
    ? (value as EngineId)
    : "three";
}
export default function Game(props: SurfaceProps) {
  const { data, objects, object, session, readOnly, editing, active, report } =
    props;

  const transport = playerTools(session, object.id),
    graph = channels(session);
  const publisher = useRef<Endpoint<typeof gamePorts> | null>(null);
  const [stopped, stopping] = useState(false);
  const [show, setShow] = useState(!document.hidden);
  useEffect(() => {
    const changed = () => setShow(!document.hidden);
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const [runtime, setRuntime] = useState<Session>(),
    [snapshot, setSnapshot] = useState<RuntimeSnapshot>();
  const [building, setBuilding] = useState(false),
    [failure, fail] = useState("");
  const compiling = useRef<AbortController | null>(null);
  const controls = useRef<Runtime | null>(null);
  const id = object.id,
    engine = engineId(data.engine);
  const input = useMemo(() => {
    try {
      return {
        source: sourceFor([...referenceIndex(objects).values()], object),
      };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [object, objects]);
  const { source } = input;
  const [signals, setSignals] = useState<Signals>({});
  const tuning = useMemo(() => incoming(gamePorts.inputs, signals), [signals]);
  const latestInputs = useRef(tuning);
  latestInputs.current = tuning;
  const connected =
    session.personal || session.snapshot().connection === "online";
  const writable = !readOnly && connected;
  const stale =
    !!runtime &&
    (!source ||
      dependencies(source) !== dependencies(runtime.input) ||
      runtime.engine !== engine);
  const signature = source ? versionOf(source) : "";
  const enabled = writable && !building && !stale && !tuning.error;

  const related = graph
    .list()
    .some((link) =>
      props.selectedIds?.some(
        (n) =>
          (link.source === id && (n === link.target || n === link.id)) ||
          (link.target === id && (n === link.source || n === link.id)),
      ),
    );
  const interact =
    enabled &&
    !props.compact &&
    (editing || related || !!props.selectedIds?.includes(id));
  useEffect(
    () => () => {
      compiling.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!active || !writable) {
      compiling.current?.abort();
      controls.current?.pause();
    }
  }, [active, writable]);
  useEffect(() => {
    if (!runtime || !source || stale || tuning.error || !writable) {
      controls.current?.pause();
      return;
    }
    const p = runtime.play;
    if (p.state.outcome !== "running") return;
    try {
      const { rules, balance } = tune(
        source.binding.balance,
        rulesSchema.parse({ ...runtime.build.rules, ...source.overrides }),
        tuning.values,
      );
      if (
        canonical([rules, balance]) !==
        canonical([p.settings.rules, p.settings.balance])
      ) {
        p.change({ rules, balance });
        controls.current?.reconfigure();
      }
    } catch (e) {
      controls.current?.pause();
      report(errorText(e));
    }
  }, [runtime, signature, stale, tuning, writable]);
  function stop() {
    compiling.current?.abort();
    controls.current?.dispose();
    setRuntime(undefined);
    setSnapshot(undefined);
    stopping(true);
    fail("");
  }

  async function start(bot: boolean, ctx?: CommandContext) {
    if (tuning.error) throw Error(tuning.error);
    if (
      !source ||
      building ||
      compiling.current ||
      !active ||
      !show ||
      !writable
    )
      throw Error(input.error ?? "실행 화면과 입력을 확인하세요.");
    report("");
    fail("");
    setBuilding(true);
    controls.current?.pause();
    const abort = new AbortController();
    compiling.current = abort;
    const cancel = () => abort.abort();
    ctx?.signal.addEventListener("abort", cancel, { once: true });
    const before = performance.now();
    try {
      ctx?.assertCurrent();
      assertExecution(session, id);
      const build = await buildGame(source, abort.signal);
      if (abort.signal.aborted) return false;
      ctx?.assertCurrent();
      const game = assertExecution(session, id);
      const fresh = sourceFor(
        [...referenceIndex(session.snapshot().objects).values()],
        game,
      );
      if (
        versionOf(fresh) !== signature ||
        engineId(ade(game)?.engine) !== engine
      )
        throw Error("빌드 도중 입력이 바뀌었습니다. 다시 빌드하세요.");
      const live = latestInputs.current;
      if (live.error) throw Error(live.error);
      const play = new Play({
        ...build.settings,
        ...tune(build.settings.balance, build.settings.rules, live.values),
      });
      setRuntime({ input: source, build, engine, play, started: Date.now() });
      setSnapshot({ ...startSnapshot(play), automatic: bot, focus: "world" });
      stopping(false);
      return true;
    } catch (e) {
      if (!abort.signal.aborted) {
        const message = errorText(e);
        fail(message);
        try {
          const hash = await sha256(source.source);
          const sourceVersions = await versions(
            source.entry ? [source.entry] : [],
          );
          ctx?.assertCurrent();
          if (abort.signal.aborted) return false;
          const game = assertExecution(session, id);
          commit(
            session,
            record(
              session,
              game,
              "TS 빌드 실패",
              message.slice(0, 2000),
              {
                status: "failed",
                kind: "build",
                engine,
                sourceVersions,
                source: source.source.slice(0, 65536),
                ms: performance.now() - before,
                hash,
              },
              source.entry ? [source.entry] : [],
            ),
          );
        } catch {
          /* Removed objects or revoked permissions cannot accept a new record. */
        }
      }
      return false;
    } finally {
      ctx?.signal.removeEventListener("abort", cancel);
      if (compiling.current === abort) {
        compiling.current = null;
        setBuilding(false);
      }
    }
  }
  async function save(ctx?: CommandContext) {
    if (!runtime || !snapshot?.state.tick)
      throw Error("기록할 입력이 없습니다.");
    const tape = runtime.play.save();
    playback(tape);
    const entries = [
      runtime.input.table,
      ...(runtime.input.entry ? [runtime.input.entry] : []),
    ].filter((o) => session.objects.has(o.id));
    const sourceVersions = await versions([
      runtime.input.table,
      ...(runtime.input.entry ? [runtime.input.entry] : []),
    ]);
    ctx?.assertCurrent();
    const game = assertExecution(session, id);
    const fields = {
      kind: "replay",
      sourceVersions,
      tape,
      engine: runtime.engine,
      status: tape.outcome,
      artifact: runtime.build.artifact,
      started: runtime.started,
      source: runtime.input.source,
      actor: session.auth.user.id,
      profile: snapshot.profile,
      renderer: snapshot.renderer?.renderer,
    };
    const items = record(
      session,
      game,
      "플레이 · " + outcomeText(tape.outcome),
      tape.end + " ticks · seed " + tape.settings.seed,
      fields,
      entries,
    );
    items[0].width = 626;
    items[0].height = 582;
    commit(session, items);
  }

  const action = useRef<
    (cmd: Control, ctx?: CommandContext) => Promise<boolean>
  >(async () => false);
  action.current = async (cmd, ctx) => {
    ctx?.assertCurrent();
    if (cmd.op === "stop") {
      stop();
      return true;
    }
    if (cmd.op === "pause") {
      controls.current?.pause();
      return true;
    }
    assertExecution(session, id);
    if (cmd.op === "save") {
      await save(ctx);
      return true;
    }
    if (
      cmd.op === "restart" ||
      cmd.op === "start" ||
      (cmd.op === "auto" && !runtime)
    )
      return start(
        cmd.op === "auto" || (cmd.op === "restart" && !!snapshot?.automatic),
        ctx,
      );
    const rt = controls.current;
    if (!rt || !active || !snapshot?.connected || !enabled)
      throw Error("실행 화면과 입력을 확인하세요.");
    switch (cmd.op) {
      case "choose": {
        if (!rt.choose(cmd.choice))
          throw Error("선택 전의 수동 플레이에서만 바꿀 수 있습니다.");
        break;
      }
      case "select":
        rt.select(cmd.focus);
        break;
      case "resume":
        rt.pause(false);
        break;
      case "manual":
      case "auto":
        rt.bot(cmd.op === "auto");
        break;
      default:
        return false;
    }
    return true;
  };
  useLayoutEffect(() => {
    const endpoint = graph.host.mount(id, gamePorts);
    publisher.current = endpoint;
    const unregister = transport.register((cmd, ctx) =>
      action.current(cmd, ctx),
    );
    endpoint.handle("control", (cmd, ctx) => action.current(cmd, ctx));
    for (const key of Object.keys(gamePorts.inputs) as GameInput[]) {
      endpoint.subscribe(key, (value) =>
        setSignals((old) => ({ ...old, [key]: value })),
      );
    }
    return () => {
      unregister();
      publisher.current = null;
      endpoint.dispose();
    };
  }, [id, graph, transport]);
  const error = (
    tuning.error ||
    failure ||
    snapshot?.error ||
    (data.sourceId || data.entryId ? input.error : "") ||
    (!connected ? "연결 끊김" : "")
  ).slice(0, 1400);
  const s = snapshot?.state;
  const status: EditorState["state"] = error
    ? "error"
    : stale
      ? "stale"
      : !runtime
        ? stopped
          ? "stopped"
          : "waiting"
        : !snapshot?.connected
          ? "waiting"
          : s?.outcome !== "running"
            ? "ended"
            : snapshot.running
              ? "playing"
              : "paused";
  const sent = useRef<{
    play?: Play;
    snapshot?: RuntimeSnapshot;
    finished?: boolean;
  }>({});
  useLayoutEffect(() => {
    const endpoint = publisher.current;
    if (!endpoint) return;
    transport.update({
      bound: !!source,
      state: status,
      error,
      automatic: !!snapshot?.automatic,
      canSave: !!s?.tick && writable,
      building,
    });
    const position = (v: NonNullable<typeof s>["keeper"]) => ({
      x: v.x,
      z: v.z,
      hp: v.hp,
    });
    const r = snapshot?.renderer,
      a = runtime?.build.artifact;
    const scene: EditorState = {
      inputs: tuning.values,
      state: status,
      engine,
      tick: s?.tick ?? 0,
      focus: snapshot?.focus ?? "world",
      automatic: !!snapshot?.automatic,
      revision: a?.sourceHash ?? "",
      version: a?.version ?? "",
      error,
      items: r?.items ?? [],
      animation: s?.animation ?? "",
      behavior: s?.behavior ?? "",
      quest: s?.quest ?? "",
      choice: s?.choice ?? 0,
      outcome: s?.outcome ?? "",
      renderer: r?.renderer ?? "",
      artifact: a ? JSON.stringify(a, null, 2).slice(0, 3000) : "",
      ...(r?.draws !== undefined ? { draws: r.draws } : {}),
      ...(r?.triangles !== undefined ? { triangles: r.triangles } : {}),
      ...(s && snapshot
        ? {
            rules: snapshot.settings.rules,
            collected: s.collected,
            observations: s.observations,
            keeper: position(s.keeper),
            echo: position(s.echo),
          }
        : {}),
    };
    endpoint.publish("scene", scene);
    const old = sent.current;
    if (
      !runtime ||
      !snapshot ||
      !s ||
      !active ||
      !show ||
      !snapshot.connected ||
      stale ||
      !!error
    ) {
      if (old.snapshot) {
        for (const name of measurements) endpoint.clear(name);
        endpoint.clear("profile");
      }
      sent.current = {};
      return;
    }
    if (old.snapshot === snapshot && old.play === runtime.play) return;
    const latest = snapshot.profile.at(-1);
    const changedPlay = old.play !== runtime.play;
    if (
      snapshot.frames &&
      (changedPlay || old.snapshot?.frames !== snapshot.frames)
    )
      endpoint.publish("profile", snapshot.frames);
    else if (changedPlay || (!snapshot.frames && old.snapshot?.frames))
      endpoint.clear("profile");
    const current = {
      currentGravity: snapshot.settings.rules.gravity,
      currentSpeed: snapshot.settings.balance.keeper.speed,
      currentSpawnRate: snapshot.settings.rules.spawnRate,
    };
    if (changedPlay || old.snapshot?.settings !== snapshot.settings)
      for (const name of applied) endpoint.publish(name, current[name]);
    const sample = { ...latest, hp: s.keeper.hp, enemies: Number(!!s.echo.hp) };
    for (const name of observations) {
      const v = sample[name];
      if (v !== undefined) {
        if (
          changedPlay ||
          latest !== old.snapshot?.profile.at(-1) ||
          (name === "hp" && s.keeper.hp !== old.snapshot?.state.keeper.hp)
        )
          endpoint.publish(name, v);
      } else if (
        changedPlay ||
        old.snapshot?.profile.at(-1)?.[name] !== undefined
      )
        endpoint.clear(name);
    }
    const finished = s.outcome !== "running";
    if (finished && (changedPlay || !old.finished))
      endpoint.publish("finished", s.outcome);
    sent.current = { play: runtime.play, snapshot, finished };
  }, [
    status,
    error,
    engine,
    runtime,
    snapshot,
    active,
    show,
    building,
    writable,
    transport,
    stale,
    s,
    signature,
    tuning,
  ]);
  return runtime && snapshot ? (
    <Stage
      compact={props.compact}
      {...{ controls, snapshot, active }}
      onChange={setSnapshot}
      interactive={interact}
      direct={active && enabled && !props.compact}
      source={runtime.play}
      automatic={snapshot.automatic}
      engine={runtime.engine}
      restart={() => void start(snapshot.automatic)}
    />
  ) : (
    <Idle
      source={source}
      active={active}
      animated={!stopped && !props.compact}
    />
  );
}
