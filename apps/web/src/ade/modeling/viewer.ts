import { motionReduced, watchMotion } from "../../preferences";
import * as T from "three";
import type { DocumentSession } from "../../document";
import { release } from "../game/lumi";
import {
  loadRig,
  parseFiles,
  sources,
  parseEnvironment,
  readSource,
  glb,
} from "./formats";
import { applyFinish } from "./surface";
import { retarget } from "./motion";
import type { Camera, Model, View } from "./schema";
import { canonical } from "../model";

import { acquire, relinquish } from "./gpu";
function environmentInput(model: Model) {
  return canonical([
    model.files,
    model.design.concept,
    model.design.shape,
    model.design.palette,
    model.environment,
    model.animationFiles,
    model.retargetMap,
  ]);
}
export { environmentInput };
export type CameraAction = {
  yaw?: number;
  pitch?: number;
  distance?: number;
  x?: number;
  y?: number;
};
export function moveCamera(c: Camera, delta: CameraAction): Camera {
  const clip = T.MathUtils.clamp;
  return {
    ...c,
    yaw:
      Math.round((((c.yaw + (delta.yaw ?? 0) + 540) % 360) - 180) * 100) / 100,
    pitch: clip(c.pitch + (delta.pitch ?? 0), -85, 85),
    distance: clip(c.distance * (delta.distance ?? 1), 0.4, 6),
    x: clip(c.x + (delta.x ?? 0), -1.2, 1.2),
    y: clip(c.y + (delta.y ?? 0), -1.2, 1.2),
  };
}
export async function prepareRig(
  session: DocumentSession,
  model: Model,
  signal: AbortSignal,
) {
  const { root, result } = await loadRig(
    session,
    { ...model, finish: null, design: { ...model.design, finish: undefined } },
    signal,
  );
  let environment: T.Texture | undefined;
  const own = root.animations.slice();
  let transfer: ReturnType<typeof retarget> = {
    clips: [],
    mapped: [],
    missing: [],
  };
  const dispose = () => {
    release(root);
    environment?.dispose();
  };
  try {
    signal.throwIfAborted();
    if (model.environment)
      environment = await parseEnvironment(
        await readSource(session, model.environment, signal),
      );
    signal.throwIfAborted();
    if (model.animationFiles) {
      const donor = await parseFiles(
        await sources(session, model.animationFiles, signal),
        signal,
      );
      try {
        transfer = retarget(donor.root, root, model.retargetMap);
      } finally {
        release(donor.root);
      }
    }
    signal.throwIfAborted();
    const clips = [...own, ...transfer.clips];
    return { root, result, environment, clips, transfer, dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}
export type Prepared = Awaited<ReturnType<typeof prepareRig>>;
export type Updates = {
  model: Model;
  view: View;
  chosen?: string;
  active: boolean;
  interactive: boolean;
  frame?: number;
  floating?: boolean;
  compact?: boolean;
};
type Hooks = {
  report: (error: string) => void;
  time: (t: number) => void;
  poster?: () => void;
};
export function scene(
  canvas: HTMLCanvasElement,
  rig: Prepared,
  initial: Updates,
  hooks: Hooks,
) {
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) throw Error("3D 출력을 표시할 수 없습니다.");
  const renderer = acquire();
  const stage = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1, 0.001, 200);
  const pivot = new T.Group();
  const { root, environment, clips } = rig;
  stage.environment = environment ?? null;
  stage.add(pivot);
  const bounds = new T.Box3().setFromObject(root);
  const size = bounds.getSize(new T.Vector3());
  const scale = 2 / Math.max(0.000001, size.x, size.y, size.z);
  pivot.scale.setScalar(scale);
  const center = bounds.getCenter(new T.Vector3());
  pivot.position.copy(center).multiplyScalar(-scale);
  pivot.add(root);
  const helper = new T.SkeletonHelper(root);
  const lines = helper.material as T.LineBasicMaterial;
  lines.depthTest = false;
  lines.depthWrite = false;
  helper.renderOrder = 5;
  stage.add(helper);
  const key = new T.DirectionalLight("#fff1da", 3);
  const rim = new T.DirectionalLight("#e3efff", 2.4);
  const ambient = new T.HemisphereLight("#ffffff", "#dfdeef", 1.7);
  rim.position.set(2, 3, -4);
  stage.add(key, rim, ambient);
  const mixer = new T.AnimationMixer(root);
  const base = new Map<T.Mesh, T.Material | T.Material[]>();
  const custom = new Set<T.Material>();
  root.traverse((o) => {
    if (o instanceof T.Mesh) base.set(o, o.material);
  });
  const materials = (m: T.Material | T.Material[]) =>
    Array.isArray(m) ? m : [m];
  const wire = new T.MeshBasicMaterial({
    color: 0x3764ac,
    wireframe: true,
    transparent: true,
    opacity: 0.65,
  });
  const rigSkin = new T.MeshNormalMaterial({
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  const normal = new T.MeshNormalMaterial();
  const accent = new T.LineBasicMaterial({
    color: "#275dde",
    transparent: true,
    opacity: 0.72,
    depthTest: false,
  });
  const outline = new T.Box3Helper(new T.Box3());
  (outline.material as T.Material).dispose();
  outline.material = accent;
  outline.renderOrder = 10;
  stage.add(outline);
  const ray = new T.Raycaster();
  const uvCache = new Map<T.BufferGeometry, Path2D>();

  let config = initial,
    finishKey = "",
    animationKey = "",
    previous = -1,
    lastReport = -1,
    time = 0,
    raf = 0,
    disposed = false,
    dirty = true;
  let target = initial.view.camera,
    current = { ...target };
  let action: T.AnimationAction | undefined;
  const restore = () => {
    for (const [mesh, original] of base) mesh.material = original;
    for (const mat of custom) mat.dispose();
    custom.clear();
  };
  function surface(mode: View["display"]) {
    restore();
    const finish = config.model.finish ?? config.model.design.finish;
    if (mode === "surface" && finish) {
      applyFinish(root, finish);
      for (const [mesh, original] of base) {
        if (mesh.material !== original)
          for (const m of materials(mesh.material)) custom.add(m);
      }
    } else if (mode !== "surface" && mode !== "uv") {
      for (const mesh of base.keys())
        mesh.material =
          mode === "rig" ? rigSkin : mode === "wire" ? wire : normal;
    }
    helper.visible = mode === "rig";
  }
  function uv(ctx: CanvasRenderingContext2D, w: number, h: number) {
    ctx.clearRect(0, 0, w, h);
    const side = Math.max(1, Math.min(w, h) * 0.84);
    ctx.save();
    ctx.translate((w - side) / 2, (h + side) / 2);
    ctx.scale(side, -side);
    ctx.strokeStyle = "#c8d0df";
    ctx.lineWidth = 1 / side;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i / 8);
      ctx.lineTo(1, i / 8);
      ctx.moveTo(i / 8, 0);
      ctx.lineTo(i / 8, 1);
      ctx.stroke();
    }
    ctx.strokeStyle = "#2456b0af";
    ctx.lineWidth = Math.max(0.35, devicePixelRatio * 0.5) / side;
    const seen = new Set<T.BufferGeometry>();
    for (const mesh of base.keys()) {
      if (config.chosen && mesh.name !== config.chosen) continue;
      const geo = mesh.geometry;
      if (seen.has(geo)) continue;
      seen.add(geo);
      let path = uvCache.get(geo);
      if (!path) {
        const attr = geo.getAttribute("uv");
        if (!attr) continue;
        const index = geo.index;
        path = new Path2D();
        const n = Math.min(index?.count ?? attr.count, 300000);
        for (let k = 0; k + 2 < n; k += 3) {
          const a = index ? index.getX(k) : k,
            b = index ? index.getX(k + 1) : k + 1,
            c = index ? index.getX(k + 2) : k + 2;
          path.moveTo(attr.getX(a), attr.getY(a));
          path.lineTo(attr.getX(b), attr.getY(b));
          path.lineTo(attr.getX(c), attr.getY(c));
          path.closePath();
        }
        uvCache.set(geo, path);
      }
      ctx.stroke(path);
    }
    ctx.restore();
  }
  function schedule() {
    if (!disposed && !raf && config.active && !document.hidden)
      raf = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    raf = 0;
    if (disposed || !config.active || document.hidden) return;
    const { model, view, frame } = config;
    const dt = previous < 0 ? 0 : Math.min(0.09, (now - previous) / 1000);
    previous = now;
    const playing =
      view.motion && frame === undefined && !!action && view.display !== "uv";
    const breathe =
      config.floating &&
      !motionReduced() &&
      !playing &&
      view.display === "surface";
    let moving = false;
    const next = { ...current };
    for (const k of Object.keys(current) as (keyof Camera)[]) {
      let step = target[k] - current[k];
      if (k === "yaw" && Math.abs(step) > 180) step -= Math.sign(step) * 360;
      const done = motionReduced() || Math.abs(step) < 0.0001;
      next[k] = done
        ? target[k]
        : current[k] + step * (1 - Math.exp(-19 * Math.max(0.012, dt)));
      if (!done) moving = true;
    }
    current = next;
    if (
      !dirty &&
      (playing || breathe) &&
      dt < 1 / (config.interactive ? 50 : 25) &&
      !moving
    ) {
      previous -= dt * 1000;
      schedule();
      return;
    }
    const dpi = Math.min(
      2,
      devicePixelRatio,
      (config.compact ? 360 : 1800) /
        Math.max(1, canvas.clientWidth, canvas.clientHeight),
    );
    const w = Math.round(canvas.clientWidth * dpi),
      h = Math.round(canvas.clientHeight * dpi);
    if (w < 1 || h < 1) {
      previous = -1;
      return;
    }
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    try {
      const selected = config.chosen
        ? root.getObjectByName(config.chosen)
        : undefined;
      if (view.display === "uv") uv(context!, w, h);
      else {
        if (action) {
          const duration = action.getClip().duration;
          if (frame !== undefined) time = frame;
          else if (playing && duration > 0)
            time = (time + dt * view.speed) % duration;
          mixer.setTime(Math.min(time, Math.max(0, duration - 0.00001)));
          if (config.interactive && now - lastReport > 80) {
            hooks.time(time);
            lastReport = now;
          }
        }
        const wave = breathe ? Math.sin(now * 0.0011) : 0;
        pivot.position.y = -center.y * scale + wave * 0.013;
        const yaw = T.MathUtils.degToRad(current.yaw + wave * 4),
          pitch = T.MathUtils.degToRad(current.pitch);
        camera.aspect = w / h;
        camera.fov = current.fov;
        const fit = Math.max(
          1,
          Math.min(1.45, (size.x * scale) / 2) / camera.aspect,
        );
        const dist =
          (1.19 * current.distance * fit) /
          Math.tan(T.MathUtils.degToRad(current.fov * 0.5));
        const point = new T.Vector3(current.x, current.y, 0);
        camera.position
          .setFromSphericalCoords(dist, Math.PI / 2 - pitch, yaw)
          .add(point);
        camera.lookAt(point);
        camera.updateProjectionMatrix();
        const angle = T.MathUtils.degToRad(model.direction);
        key.position.set(4 * Math.sin(angle), 3, 4 * Math.cos(angle));
        key.intensity = model.light;
        ambient.intensity = model.ambient;
        stage.environmentIntensity = model.ambient * 0.6;
        const highlight = selected && config.interactive;
        outline.visible = !!highlight;
        if (highlight) outline.box.setFromObject(selected);
        renderer.toneMappingExposure = model.exposure;
        if (renderer.domElement.width !== w || renderer.domElement.height !== h)
          renderer.setSize(w, h, false);
        renderer.render(stage, camera);
        context!.clearRect(0, 0, w, h);
        context!.drawImage(renderer.domElement, 0, 0, w, h);
        canvas.dataset.draws = String(renderer.info.render.calls);
      }
      canvas.dataset.ready = "true";
      canvas.dataset.time = time.toFixed(3);
      canvas.dataset.view = view.display;
      canvas.dataset.angle = current.yaw.toFixed(2);
      dirty = false;
      if (config.compact) hooks.poster?.();
      else if (moving || playing || breathe) schedule();
    } catch (e) {
      hooks.report(e instanceof Error ? e.message : String(e));
    }
  }
  const refresh = () => {
    dirty = true;
    previous = -1;
    schedule();
  };
  const resize = new ResizeObserver(refresh);
  resize.observe(canvas);
  const stopWatching = watchMotion(refresh);
  document.addEventListener("visibilitychange", refresh);
  function update(next: Updates) {
    config = next;
    const { view, model } = config;
    const finish = canonical([
      view.display,
      model.finish ?? model.design.finish,
    ]);
    if (finish !== finishKey) {
      finishKey = finish;
      surface(view.display);
    }
    const activeClip = clips[view.clip] ?? clips[0];
    const key = [
      activeClip?.uuid,
      view.motion,
      view.offset,
      view.viewer,
      config.frame !== undefined,
    ].join("/");
    if (key !== animationKey) {
      animationKey = key;
      mixer.stopAllAction();
      action = undefined;
      time = view.offset;
      if (
        activeClip &&
        (view.motion ||
          view.offset ||
          view.viewer === "animation" ||
          config.frame !== undefined)
      ) {
        action = mixer.clipAction(activeClip).reset().play();
      }
    }
    target = view.camera;
    refresh();
  }
  update(initial);
  return {
    update,
    hit(x: number, y: number) {
      if (config.view.display === "uv") return;
      ray.setFromCamera(new T.Vector2(2 * x - 1, 1 - 2 * y), camera);
      return ray
        .intersectObject(root, true)
        .find((i) => (i.object as T.Mesh).isMesh)?.object.name;
    },
    async export() {
      mixer.stopAllAction();
      const mode = config.view.display;
      surface("surface");
      try {
        return await glb(root, clips);
      } finally {
        if (!disposed) {
          surface(mode);
          animationKey = "";
          update(config);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resize.disconnect();
      stopWatching();
      document.removeEventListener("visibilitychange", refresh);
      cancelAnimationFrame(raf);
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      restore();
      wire.dispose();
      normal.dispose();
      rigSkin.dispose();
      helper.dispose();
      outline.geometry.dispose();
      accent.dispose();
      stage.clear();
      rig.dispose();
      renderer.renderLists.dispose();
      relinquish();
    },
  };
}
export type Viewer = ReturnType<typeof scene>;
