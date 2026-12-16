import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { DocumentSession } from "../../document";
import { useCameraDrag } from "../useCameraDrag";
import { canonical, errorText } from "../model";
import {
  moveCamera,
  environmentInput,
  scene,
  prepareRig,
  type Prepared,
  type Viewer,
  type Updates,
} from "./viewer";
import type { Camera } from "./schema";
export type Info = {
  result: Prepared["result"];
  animations: { name: string; duration: number }[];
  mapped: string[];
  missing: string[];
};
type Props = Updates & {
  session: DocumentSession;
  label: string;
  direct?: boolean;
  drive?: (next: Camera) => void;
  pick?: (name: string) => void;
  ready?: (info?: Info) => void;
  clock?: (value: number) => void;
  api?: MutableRefObject<Viewer | null>;
};
export default function Stage(props: Props) {
  const { session, active, label, view, model, pick, drive } = props;
  const interactive = props.interactive || !!props.direct;
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const instance = useRef<Viewer | null>(null);
  const { drag, begin, finish, cancel } = useCameraDrag(
    active && interactive && !!drive,
    drive,
  );
  const [error, report] = useState("");
  const [attempt, retry] = useState(0);
  const content = environmentInput(model);
  const update = canonical([
    model,
    view,
    props.chosen,
    active,
    interactive,
    props.frame,
    props.floating,
    props.compact,
  ]);
  const still = props.compact ? update : "";
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    if (!active || !ref.current) return;
    const canvas = ref.current;
    const ctrl = new AbortController();
    const api = latest.current.api;
    let owned: Viewer | undefined;
    report("");
    delete canvas.dataset.ready;
    canvas.dataset.rendering = "loading";
    void prepareRig(session, latest.current.model, ctrl.signal)
      .then((rig) => {
        if (ctrl.signal.aborted) {
          rig.dispose();
          return;
        }
        try {
          owned = scene(canvas, rig, latest.current, {
            time: (n) => latest.current.clock?.(n),
            report,
            poster: () => {
              if (ctrl.signal.aborted || !owned) return;
              if (instance.current === owned) instance.current = null;
              if (api?.current === owned) api.current = null;
              owned.dispose();
              canvas.dataset.rendering = "poster";
            },
          });
          canvas.dataset.rendering = "live";
        } catch (e) {
          rig.dispose();
          throw e;
        }
        instance.current = owned;
        if (api) api.current = owned;
        latest.current.ready?.({
          result: rig.result,
          animations: rig.clips.map(({ name, duration }) => ({
            name,
            duration,
          })),
          mapped: rig.transfer.mapped,
          missing: rig.transfer.missing,
        });
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
          report(errorText(e));
        }
      });
    return () => {
      ctrl.abort();
      if (api && api.current === owned) api.current = null;
      if (instance.current === owned) instance.current = null;
      owned?.dispose();
      latest.current.ready?.();
      canvas.dataset.rendering = "released";
    };
  }, [session, content, active, attempt, still]);
  useEffect(() => {
    instance.current?.update(latest.current);
  }, [update]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !drive || !interactive) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      e.preventDefault();
      latest.current.drive?.(
        moveCamera(latest.current.view.camera, {
          distance: Math.exp(Math.min(0.4, Math.max(-0.4, e.deltaY * 0.0016))),
        }),
      );
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, [interactive, !!drive]);
  return (
    <div
      className="ade-model-viewport"
      style={{ backgroundColor: model.backdrop }}
    >
      <canvas
        ref={ref}
        data-ade-inline={interactive || undefined}
        role="application"
        tabIndex={interactive ? 0 : -1}
        aria-label={label}
        data-ade-autofocus=""
        aria-description="드래그로 회전, Shift 드래그로 이동, 휠로 확대. 방향키와 +, − 키로 조작합니다."
        onKeyDown={(e) => {
          if (!drive || !interactive || e.metaKey || e.ctrlKey || e.altKey)
            return;
          const actions: Record<string, Parameters<typeof moveCamera>[1]> = {
            ArrowLeft: { yaw: -10 },
            ArrowRight: { yaw: 10 },
            ArrowUp: { pitch: 5 },
            ArrowDown: { pitch: -5 },
            "+": { distance: 0.9 },
            "=": { distance: 0.9 },
            "-": { distance: 1.1 },
          };
          if (!Object.hasOwn(actions, e.key)) return;
          e.preventDefault();
          drive(moveCamera(view.camera, actions[e.key]));
        }}
        onPointerDown={(e) => begin(e, view.camera)}
        onPointerMove={(e) => {
          const p = drag.current;
          if (!p || p.id !== e.pointerId || !drive) return;
          const dx = e.clientX - p.x,
            dy = e.clientY - p.y;
          if (!p.move && Math.hypot(dx, dy) < 3) return;
          p.move = true;
          const h = Math.max(1, e.currentTarget.getBoundingClientRect().height);
          drive(
            moveCamera(
              p.camera,
              p.pan
                ? { x: (-dx / h) * 2, y: (dy / h) * 2 }
                : { yaw: (-dx / h) * 190, pitch: (dy / h) * 150 },
            ),
          );
        }}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        onPointerUp={(e) => {
          const p = finish(e.pointerId);
          if (!p || p.move || !pick) return;
          const box = e.currentTarget.getBoundingClientRect();
          pick(
            instance.current?.hit(
              (e.clientX - box.left) / box.width,
              (e.clientY - box.top) / box.height,
            ) ?? "",
          );
        }}
      />
      {error ? (
        <div role="alert">
          {error.slice(0, 280)}
          {interactive ? (
            <button onClick={() => retry((n) => n + 1)}>다시 열기</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
