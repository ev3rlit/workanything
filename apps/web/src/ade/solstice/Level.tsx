import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "../../preferences";
import { solsticePorts } from "../channels/contracts";
import { channels } from "../channels/session";
import type { SurfaceProps } from "../types";
import { HarborCamera, openingView, type HarborView } from "./camera";
import overlook from "./solstice.jpg";
import bridgeView from "./bridge.jpg";
import bay from "./bay.jpg";
import orrery from "./orrery.jpg";
import aerial from "./aerial.jpg";
import lighthouse from "./lighthouse.jpg";
import overlookDusk from "./overlook-dusk.jpg";
import bridgeDusk from "./bridge-dusk.jpg";
import "./level.css";

const posters: Record<HarborView, string> = {
  overlook,
  bridge: bridgeView,
  bay,
  orrery,
  aerial,
  lighthouse,
};

declare global {
  interface Window {
    workanythingSolstice?: {
      draw(
        id: string,
        width: number,
        camera: number[],
      ): Promise<{ gpuMs: number; eye: number[] } | null>;
      dispose(id: string): void;
    };
  }
}

export default function Level({
  object,
  data,
  session,
  active,
  editing,
  full,
  compact,
  zoom = 1,
  report,
}: SurfaceProps) {
  const [id] = useState(() => crypto.randomUUID());
  const view = openingView(data.view);
  const camera = useMemo(() => new HarborCamera(view), [view]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(
    undefined,
  );
  const reduced = useReducedMotion();
  const graph = channels(session);
  const bridge = window.workanythingSolstice;
  const exploring = editing || full;
  const [covered, setCovered] = useState(false);
  const running = active && !compact && !covered;
  useEffect(() => {
    const update = () => {
      const focused =
        document.fullscreenElement ??
        document.querySelector(".ade:popover-open,.ade-sheet:popover-open");
      setCovered(!!focused && !focused.contains(canvas.current));
    };
    update();
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("toggle", update, true);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("toggle", update, true);
    };
  }, []);
  // On clients without Metal, compare two renders taken from the same
  // camera. Never publish frame timings or synthesize a live 3D session.
  const plate =
    view === "overlook"
      ? overlookDusk
      : view === "bridge"
        ? bridgeDusk
        : undefined;
  const [mix, setMix] = useState<number>();
  useEffect(() => {
    if (bridge || !plate || !running) return;
    const endpoint = graph.host.mount(object.id, solsticePorts);
    endpoint.subscribe("dusk", (change) => {
      const light = change.packet?.value;
      setMix(
        change.status === "connected" && typeof light === "number"
          ? Math.max(0, Math.min(1, light))
          : undefined,
      );
    });
    return () => endpoint.dispose();
  }, [bridge, graph, object.id, plate, running]);

  const quality = useRef(1280);
  const failed = useRef(false);
  const preview = object.width * zoom < 640 ? 768 : 1280;
  quality.current = full ? 0 : editing ? 1920 : preview;

  useEffect(() => {
    const el = canvas.current;
    if (!el || !exploring || !running || !bridge) return;
    const clear = () => {
      camera.release();
      drag.current = undefined;
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      e.preventDefault();
      camera.zoom(
        e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", clear);
    return () => {
      clear();
      window.removeEventListener("blur", clear);
      el.removeEventListener("wheel", wheel);
    };
  }, [bridge, camera, exploring, running]);

  useEffect(() => {
    if (!bridge || !running || !canvas.current) return;
    const el = canvas.current;
    const device = bridge;
    const endpoint = graph.host.mount(object.id, solsticePorts);
    endpoint.subscribe("dusk", (change) => {
      camera.light =
        change.status === "connected" ? change.packet?.value : undefined;
    });

    let disposed = false,
      ticket = 0,
      last = -Infinity,
      due = -Infinity,
      started = 0,
      count = 0,
      cost = 0,
      busy = false;
    let retry: number | undefined;
    let failures = 0;
    let previous: number[] | undefined;
    function reset() {
      camera.release();
      last = due = -Infinity;
      count = cost = started = 0;
      previous = undefined;
    }
    function schedule() {
      if (
        !disposed &&
        !document.hidden &&
        !busy &&
        retry === undefined &&
        failures < 2
      )
        ticket = requestAnimationFrame(frame);
    }
    function resume() {
      if (failures < 2) return;
      failures = 0;
      reset();
      schedule();
    }
    function visibility() {
      cancelAnimationFrame(ticket);
      reset();
      failures = 0;
      schedule();
    }
    async function frame(now: number) {
      if (disposed || document.hidden) return;
      const pixels = window.innerWidth * window.devicePixelRatio;
      const width =
        quality.current ||
        (pixels >= 3200 ? 3840 : pixels > 2160 ? 2560 : 1920);
      const interval = 1000 / (width >= 1920 ? 60 : 30);
      const elapsed = now - last;
      if (now < due - 1) {
        schedule();
        return;
      }
      // Preserve the cadence through small rAF variations. Do not issue a
      // burst of catch-up frames after a stall or a hidden window.
      due = Math.max(
        now + interval * 0.75,
        (Number.isFinite(due) ? due : now) + interval,
      );
      last = now;
      const view = camera.frame(
        Number.isFinite(elapsed) ? elapsed / 1000 : 0,
        reduced,
      );
      const lastView = previous;
      if (
        reduced &&
        el.width === width &&
        lastView &&
        view.every((n, i) => n === lastView[i])
      ) {
        schedule();
        return;
      }
      try {
        busy = true;
        const result = await device.draw(id, width, view);
        if (disposed) return;
        camera.accept(view, result?.eye);
        if (result !== null) {
          failures = 0;
          if (failed.current) {
            failed.current = false;
            report("");
          }
          if (!previous) el.dataset.live = "true";
          previous = view;
          const time = performance.now();
          if (!started) started = time;
          else {
            cost += result.gpuMs;
            count++;
            if (time - started >= 500) {
              endpoint.publish("gpu", cost / count);
              endpoint.publish("fps", (1000 * count) / (time - started));
              started = time;
              count = cost = 0;
            }
          }
        }
      } catch {
        if (!disposed) {
          device.dispose(id);
          delete el.dataset.live;
          reset();
          // Retry a transient device interruption once. A persistent GPU
          // failure keeps the poster visible until the next explicit visit.
          if (++failures === 1) {
            retry = window.setTimeout(() => {
              retry = undefined;
              schedule();
            }, 650);
          } else {
            failed.current = true;
            report(
              "천문항 렌더링이 중단됐습니다. Mac의 Metal 지원을 확인하고 오브젝트를 다시 열어 주세요.",
            );
          }
        }
        return;
      } finally {
        busy = false;
      }
      schedule();
    }
    document.addEventListener("visibilitychange", visibility);
    el.addEventListener("focus", resume);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(ticket);
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", visibility);
      el.removeEventListener("focus", resume);
      endpoint.dispose();
      delete el.dataset.live;
      bridge.dispose(id);
    };
  }, [bridge, camera, graph, id, object.id, reduced, report, running]);

  return (
    <div className="solstice-level">
      <img alt="" src={posters[view]} draggable={false} />
      {!bridge && plate && mix !== undefined && (
        <img
          alt=""
          src={plate}
          data-dusk={mix}
          draggable={false}
          style={{ opacity: mix }}
        />
      )}
      <canvas
        ref={canvas}
        data-solstice={id}
        data-ade-autofocus
        aria-label={object.title}
        aria-description="드래그로 시선 이동, 휠로 확대, WASD 이동, Q와 E 하강·상승, 1~6 시점, N 낮과 밤, P 자동 비행, R 처음으로"
        tabIndex={exploring ? 0 : -1}
        onBlur={() => camera.release()}
        onKeyDown={(e) => {
          if (!bridge || !exploring || e.ctrlKey || e.metaKey || e.altKey)
            return;
          if (camera.key(e.code, true, e.repeat)) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
        onKeyUp={(e) => {
          if (camera.key(e.code, false)) e.stopPropagation();
        }}
        onPointerDown={(e) => {
          if (
            !bridge ||
            !exploring ||
            !e.isPrimary ||
            e.button !== 0 ||
            e.ctrlKey ||
            e.metaKey
          )
            return;
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          const scale =
            1.75 /
            Math.max(120, e.currentTarget.getBoundingClientRect().height);
          camera.look((e.clientX - d.x) * scale, (d.y - e.clientY) * scale);
          d.x = e.clientX;
          d.y = e.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      />
      {!bridge && exploring ? (
        <span role="status">
          {plate && mix !== undefined ? "낮과 황혼의 정지 화면 비교 · " : ""}
          macOS 데스크톱에서 실시간으로 탐색할 수 있습니다.
        </span>
      ) : null}
    </div>
  );
}
