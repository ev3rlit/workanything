import * as T from "three";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { acquire, relinquish } from "../modeling/gpu";
import { useCameraDrag } from "../useCameraDrag";
import { canonical, errorText } from "../model";
import { solid } from "./solid";
import type { Plan } from "./plan";

export type Orbit = { yaw: number; pitch: number; scale: number };
export const home: Orbit = { yaw: -32, pitch: 43, scale: 1 };
export function move(orbit: Orbit, delta: Partial<Orbit>): Orbit {
  return {
    yaw: (orbit.yaw + (delta.yaw ?? 0)) % 360,
    pitch: Math.min(84, Math.max(12, orbit.pitch + (delta.pitch ?? 0))),
    scale: Math.min(2.8, Math.max(0.6, orbit.scale * (delta.scale ?? 1))),
  };
}

type Props = {
  plan: Plan;
  basis: Plan;
  camera: Orbit;
  change: (o: Orbit) => void;
  active: boolean;
  editable: boolean;
  compact: boolean;
  label: string;
};
function render(canvas: HTMLCanvasElement, initial: Props) {
  const drawingContext = canvas.getContext("2d");
  if (!drawingContext) throw Error("3D 보기를 열 수 없습니다.");
  const context = drawingContext;
  const renderer = acquire();
  const scene = new T.Scene();
  const light = new T.HemisphereLight("#fffdf6", "#8293aa", 1.55);
  const sun = new T.DirectionalLight("#fff7e8", 2.22);
  sun.position.set(-4, 8, 5);
  const rim = new T.DirectionalLight("#e6f3ff", 0.74);
  rim.position.set(4, 5, -5);
  scene.add(light, sun, rim);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 400);
  let current = initial,
    drawing = 0,
    disposed = false,
    lastKey = "";
  let model: ReturnType<typeof solid> | undefined;
  function draw() {
    drawing = 0;
    if (disposed) return;
    const { plan: p, basis, compact } = current;
    const W = canvas.clientWidth,
      H = canvas.clientHeight;
    if (!W || !H) return;
    const density = Math.min(
      devicePixelRatio,
      2,
      (compact ? 360 : 1920) / Math.max(W, H),
    );
    const width = Math.max(1, Math.round(W * density)),
      height = Math.max(1, Math.round(H * density));
    const { yaw, pitch, scale } = current.camera;
    const angle = T.MathUtils.degToRad(yaw),
      up = T.MathUtils.degToRad(pitch);
    const key = canonical(p);
    if (!model || key !== lastKey) {
      if (model) {
        scene.remove(model.root);
        model.dispose();
      }
      model = solid(p);
      scene.add(model.root);
      lastKey = key;
    }
    model.cutaway(angle);
    const w = Math.max(p.widthDm, basis.widthDm) / 10,
      d = Math.max(p.depthDm, basis.depthDm) / 10,
      h = Math.max(p.heightM, basis.heightM);
    const x = Math.abs(Math.cos(angle)),
      z = Math.abs(Math.sin(angle));
    const X = w * x + d * z + 0.4,
      Y = (w * z + d * x + 0.4) * Math.sin(up) + Math.cos(up) * (h + 0.22);
    const vertical = (Math.max(Y, (X * height) / width) * 0.555) / scale;
    const horizontal = (vertical * width) / height;
    camera.left = -horizontal;
    camera.right = horizontal;
    camera.top = vertical;
    camera.bottom = -vertical;
    camera.updateProjectionMatrix();
    const aim = new T.Vector3(w / 2, (h - 0.22) / 2, d / 2);
    camera.position
      .set(
        Math.sin(angle) * Math.cos(up),
        Math.sin(up),
        Math.cos(angle) * Math.cos(up),
      )
      .multiplyScalar(100)
      .add(aim);
    camera.lookAt(aim);
    renderer.toneMappingExposure = 1;
    if (
      renderer.domElement.width !== width ||
      renderer.domElement.height !== height
    )
      renderer.setSize(width, height, false);
    renderer.render(scene, camera);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    context.drawImage(renderer.domElement, 0, 0, width, height);
    canvas.dataset.angle = yaw.toFixed(1);
    canvas.dataset.height = String(p.heightM);
    canvas.dataset.extent = p.widthDm / 10 + "×" + p.depthDm / 10;
    canvas.dataset.rooms = String(p.rooms.length);
    canvas.dataset.rendering = compact ? "poster" : "live";
    if (compact) dispose();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(drawing);
    observer.disconnect();
    model?.dispose();
    renderer.renderLists.dispose();
    relinquish();
  }
  function schedule() {
    if (disposed || drawing) return;
    drawing = requestAnimationFrame(() => {
      try {
        draw();
      } catch (error) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        dispose();
        canvas.dataset.rendering = "failed";
        canvas.dispatchEvent(
          new CustomEvent("space-error", { detail: errorText(error) }),
        );
      }
    });
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(canvas);
  schedule();
  return {
    dispose,
    update(next: Props) {
      current = next;
      schedule();
    },
  };
}

export default function Space(props: Props) {
  const ref = useRef<HTMLCanvasElement>(null),
    instance = useRef<ReturnType<typeof render> | undefined>(undefined),
    latest = useRef(props);
  const { drag, begin, finish, cancel } = useCameraDrag(
    props.active && props.editable,
    props.change,
  );
  const [error, fail] = useState("");
  const { active, compact, camera, change, editable } = props;
  const geometry = canonical([props.plan, props.basis, camera]);
  const poster = compact ? geometry : "";
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    const canvas = ref.current;
    if (!active || !canvas) return;
    fail("");
    const problem = (e: Event) => fail((e as CustomEvent<string>).detail);
    canvas.addEventListener("space-error", problem);
    canvas.dataset.rendering = "loading";
    try {
      instance.current = render(canvas, latest.current);
    } catch (e) {
      fail(errorText(e));
    }
    return () => {
      instance.current?.dispose();
      instance.current = undefined;
      canvas.dataset.rendering = "released";
      canvas.removeEventListener("space-error", problem);
    };
  }, [active, poster]);
  useEffect(() => {
    instance.current?.update(latest.current);
  }, [geometry]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active || !editable) return;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.change(
        move(latest.current.camera, {
          scale: Math.exp(Math.max(-0.25, Math.min(0.25, -e.deltaY * 0.0016))),
        }),
      );
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [active, editable]);
  return (
    <div className="ade-space">
      <canvas
        ref={ref}
        data-ade-inline={editable || undefined}
        role={editable ? "application" : "img"}
        tabIndex={editable ? 0 : -1}
        data-ade-autofocus=""
        aria-label={props.label}
        aria-description="드래그 또는 방향키로 회전하고 휠과 더하기, 빼기로 확대합니다. Home으로 시점을 복원합니다."
        onKeyDown={(e) => {
          if (!editable || e.ctrlKey || e.metaKey || e.altKey) return;
          const keys: Record<string, Partial<Orbit>> = {
            ArrowLeft: { yaw: -10 },
            ArrowRight: { yaw: 10 },
            ArrowUp: { pitch: 5 },
            ArrowDown: { pitch: -5 },
            "+": { scale: 1.08 },
            "=": { scale: 1.08 },
            "-": { scale: 1 / 1.08 },
          };
          if (!Object.hasOwn(keys, e.key) && e.key !== "Home") return;
          e.preventDefault();
          change(e.key === "Home" ? home : move(camera, keys[e.key]));
        }}
        onPointerDown={(e) => begin(e, camera)}
        onPointerMove={(e) => {
          const a = drag.current;
          if (!editable || !a || a.id !== e.pointerId) return;
          change(
            move(a.camera, {
              yaw: (a.x - e.clientX) * 0.38,
              pitch: (e.clientY - a.y) * 0.26,
            }),
          );
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onPointerUp={(e) => finish(e.pointerId)}
        onDoubleClick={() => {
          if (editable) change(home);
        }}
      />
      {error ? <span role="alert">{error}</span> : null}
    </div>
  );
}
