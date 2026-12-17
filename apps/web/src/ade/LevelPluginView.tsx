import {
  useEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "../preferences";
import { channels } from "./channels/session";
import type { SurfaceProps } from "./types";
import { levelPlugin, type LevelPlugin } from "./levelPlugins";
import "./solstice/level.css";

import { customSource, readSource, levelRun } from "./levels/source";
import { mountLevel } from "./levels/runtime";

export default function LevelPluginView(props: SurfaceProps) {
  const plugin = levelPlugin(props.data);
  return plugin ? (
    <Viewport {...props} plugin={plugin} />
  ) : (
    <span role="status">이 버전의 레벨 플러그인을 열 수 없습니다.</span>
  );
}

function Viewport({
  plugin,
  object,
  data,
  session,
  active,
  editing,
  full,
  compact,
  zoom = 1,
}: SurfaceProps & { plugin: LevelPlugin }) {
  const view = typeof data.view === "string" ? data.view : "overlook";
  const custom = customSource(data);
  const execution = levelRun(session, object.id);
  const run = useSyncExternalStore(execution.watch, execution.read);
  const source = useMemo(() => {
    try {
      return JSON.stringify(readSource(data.levelSource));
    } catch {
      return "";
    }
  }, [data.levelSource]);
  const allowed = !run.stopped && (!custom || source === run.source);
  const mounted = useRef<ReturnType<typeof mountLevel> | undefined>(undefined);
  const graph = channels(session);
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const [covered, setCovered] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    run: typeof run;
    source: string;
  }>();
  const failed =
    failure?.run === run && failure.source === source ? failure.message : "";
  const focus = editing || full;
  const running = active && !compact && !covered;
  const quality = useRef({ focus, width: 960 });
  const preview = object.width * zoom;
  quality.current = {
    focus,
    width: full
      ? window.innerWidth * devicePixelRatio > 1920
        ? 2560
        : 1920
      : editing
        ? 1600
        : preview < 360
          ? 640
          : preview < 650
            ? 960
            : 1280,
  };

  useEffect(() => {
    const update = () => {
      const top =
        document.fullscreenElement ??
        document.querySelector(".ade:popover-open,.ade-sheet:popover-open");
      setCovered(!!top && !top.contains(canvas.current));
    };
    update();
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("toggle", update, true);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("toggle", update, true);
    };
  }, []);
  useEffect(() => {
    const target = canvas.current;
    if (!target || !running || !allowed || !source || failed) return;
    const endpoint = custom
      ? graph.extension(object.id, crypto.randomUUID(), plugin.ports)
      : graph.host.mount(object.id, plugin.ports);
    const level = mountLevel(
      graph,
      custom ? "object:" + object.id : "template:" + plugin.id,
      JSON.parse(source),
      {
        target,
        view,
        reduced,
        quality: quality.current,
        publish: (fps) => endpoint.publish("fps", fps),
        fail: (message) => setFailure({ message, run, source }),
      },
    );
    mounted.current = level;
    const stops = Object.keys(plugin.ports.inputs).map((key) =>
      endpoint.subscribe(key, ({ status, packet }) => {
        level.input(key, {
          status,
          packet: packet && { value: packet.value, stream: packet.stream },
        });
      }),
    );
    return () => {
      mounted.current = undefined;
      stops.forEach((stop) => stop());
      level.dispose();
      endpoint.dispose();
    };
  }, [
    running,
    allowed,
    source,
    custom,
    run,
    failed,
    graph,
    object.id,
    plugin,
    view,
    reduced,
  ]);
  useEffect(
    () => mounted.current?.resize(quality.current),
    [focus, quality.current.width],
  );
  return (
    <div className="solstice-level">
      <img alt="" draggable={false} src={plugin.poster(view)} />
      <canvas
        ref={canvas}
        data-ade-autofocus
        aria-label={object.title}
        aria-description={plugin.instructions}
        tabIndex={focus ? 0 : -1}
        onFocus={() => {
          if (failed) setFailure(undefined);
        }}
      />
      {!source ? (
        <span role="status">레벨 소스 형식을 확인하세요.</span>
      ) : failed ? (
        <span role="status">
          {failed.includes("WebGL")
            ? "정지 화면 · WebGL 2와 그래픽 가속을 확인한 뒤 다시 열어 주세요."
            : failed}
        </span>
      ) : !allowed ? (
        <span role="status">
          {run.stopped
            ? "정지됨"
            : "수정된 소스 · 신뢰하는 경우에만 레벨 실행을 누르세요."}
        </span>
      ) : null}
    </div>
  );
}
