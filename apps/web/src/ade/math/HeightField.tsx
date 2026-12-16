import { useEffect, useRef, useState } from "react";
import {
  AmbientLight,
  BufferAttribute,
  Color,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { errorText } from "../model";
import { expression } from "./expression";
import { fmt, vars, type Calculator } from "./experiments";
function setup(canvas: HTMLCanvasElement, interactive: boolean) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  const camera = new PerspectiveCamera(35, 1, 0.02, 80);
  const scene = new Scene();
  const fill = new AmbientLight(0xffffff, 1.8);
  const light = new DirectionalLight(0xfffcf7, 2.1);
  light.position.set(2, 8, -3);
  const grid = new GridHelper(5, 10, 0xabbcd2, 0xdfe6f0);
  grid.position.y = -1.27;
  const plane = new PlaneGeometry(4.5, 4.5, 54, 54);
  plane.rotateX(-Math.PI / 2);
  const material = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    roughness: 0.73,
  });
  const mesh = new Mesh(plane, material);
  const base = plane.getAttribute("position");
  const colors = new BufferAttribute(new Float32Array(base.count * 3), 3);
  plane.setAttribute("color", colors);
  scene.add(mesh, grid, light, fill);
  camera.position.set(5, 4.3, 6.3);
  camera.lookAt(0, 0, 0);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.enabled = interactive;
  orbit.minDistance = 3.2;
  orbit.maxDistance = 17;
  orbit.minPolarAngle = 0.08;
  orbit.maxPolarAngle = Math.PI * 0.65;
  let frame = 0,
    disposed = false;
  function render() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, camera);
      canvas.dataset.ready = "true";
    });
  }
  function resize() {
    if (!canvas.clientHeight || !canvas.clientWidth) return;
    renderer.setPixelRatio(
      Math.min(
        2,
        window.devicePixelRatio,
        1800 / canvas.clientWidth,
        1500 / canvas.clientHeight,
      ),
    );
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    render();
  }
  function update(p: Calculator, formula: string) {
    const f = expression(formula),
      args = vars(p);
    const height: number[] = [];
    const map = (n: number) => p.from + ((n + 2.25) / 4.5) * (p.to - p.from);
    for (let i = 0; i < base.count; i++)
      height.push(
        f.value({ ...args, x: map(base.getX(i)), y: map(-base.getZ(i)) }),
      );
    const min = Math.min(...height),
      max = Math.max(...height);
    if (!Number.isFinite(max - min)) throw Error("함수 범위를 줄이세요.");
    const teal = new Color("#50c5ad"),
      blue = new Color("#2951cb"),
      honey = new Color("#ffda80"),
      color = new Color();
    height.forEach((v, i) => {
      const t = min === max ? 0.5 : (v - min) / (max - min);
      base.setY(i, (t - 0.5) * 2.45);
      if (t < 0.5) color.copy(blue).lerp(teal, t * 2);
      else color.copy(teal).lerp(honey, t * 2 - 1);
      colors.setXYZ(i, color.r, color.g, color.b);
    });
    colors.needsUpdate = true;
    base.needsUpdate = true;
    plane.computeVertexNormals();
    plane.computeBoundingSphere();
    canvas.dataset.vertices = String(height.length);
    render();
    return [min, max];
  }
  const monitor = new ResizeObserver(resize);
  monitor.observe(canvas);
  resize();
  orbit.addEventListener("change", render);
  const key = (event: KeyboardEvent) => {
    if (
      !interactive ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(
        event.key,
      )
    )
      return;
    event.preventDefault();
    if (event.key === "Home") orbit.reset();
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
      camera.position.applyAxisAngle(
        camera.up,
        event.key === "ArrowLeft" ? 0.15 : -0.15,
      );
    else camera.position.y += event.key === "ArrowUp" ? 0.4 : -0.4;
    orbit.update();
    render();
  };
  canvas.addEventListener("keydown", key);
  return {
    update,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      monitor.disconnect();
      orbit.removeEventListener("change", render);
      orbit.dispose();
      canvas.removeEventListener("keydown", key);
      plane.dispose();
      material.dispose();
      grid.dispose();
      renderer.dispose();
      delete canvas.dataset.ready;
    },
  };
}
export default function HeightField({
  p,
  formula,
  active,
  interactive,
}: {
  p: Calculator;
  formula: string;
  active: boolean;
  interactive: boolean;
}) {
  const scene = useRef<ReturnType<typeof setup> | undefined>(undefined);
  const node = useRef<HTMLCanvasElement>(null),
    [range, show] = useState<number[]>(),
    [error, fail] = useState("");
  useEffect(() => {
    if (!node.current || !active) return;
    try {
      scene.current = setup(node.current, interactive);
    } catch (e) {
      fail(errorText(e));
    }
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [active, interactive]);
  useEffect(() => {
    if (!active || !scene.current) return;
    try {
      show(scene.current.update(p, formula));
      fail("");
    } catch (e) {
      show(undefined);
      fail(errorText(e));
    }
  }, [p.a, p.b, p.c, p.from, p.to, formula, active, interactive]);
  return (
    <figure className="math-surface">
      <canvas
        aria-label="3D 함수 그래프"
        ref={node}
        tabIndex={interactive ? 0 : -1}
        style={{ visibility: error ? "hidden" : "visible" }}
      />
      {range && interactive ? (
        <figcaption>z ∈ [{range.map(fmt).join(", ")}]</figcaption>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </figure>
  );
}
