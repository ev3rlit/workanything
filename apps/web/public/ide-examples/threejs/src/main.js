import * as THREE from "../vendor/three.js";
import { createInput, movePlayer } from "./movement.js";
import { loadEnemies, createSimulation, stepSimulation } from "./simulation.js";
import { createHud, updateReadout, showFailure } from "./hud.js";

const controller = new AbortController();
const resources = [];
let renderer,
  frame = 0,
  stopped = false,
  contextLost = false,
  observer,
  input;
function stop() {
  if (stopped) return;
  stopped = true;
  controller.abort();
  cancelAnimationFrame(frame);
  observer?.disconnect();
  input?.dispose();
  for (const resource of resources) resource.dispose();
  renderer?.dispose();
  renderer?.forceContextLoss();
}
window.addEventListener("pagehide", stop, { once: true });

try {
  const definitions = await loadEnemies(controller.signal);
  if (stopped) throw new Error("실행 준비가 취소되었습니다.");
  let state = createSimulation(definitions);
  const surface = document.querySelector("#scene");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#d9d0b9");
  const camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 60);
  camera.position.set(8, 12, 10);
  camera.lookAt(0, 0, 0);
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  surface.append(renderer.domElement);
  renderer.domElement.setAttribute(
    "aria-label",
    "초록 관찰자와 CSV의 추적 대상",
  );
  const makeMesh = (geometry, color) => {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.85,
      metalness: 0,
    });
    resources.push(geometry, material);
    return new THREE.Mesh(geometry, material);
  };
  scene.add(new THREE.HemisphereLight("#fff6de", "#667e65", 2.5));
  const sun = new THREE.DirectionalLight("#fff4d3", 3);
  sun.position.set(-4, 8, 5);
  scene.add(sun);
  const floor = makeMesh(new THREE.BoxGeometry(10, 0.18, 10), "#c5c1a2");
  floor.position.y = -0.14;
  scene.add(floor);
  const grid = new THREE.GridHelper(10, 10, "#81917b", "#adb496");
  grid.position.y = -0.04;
  resources.push(grid.geometry, grid.material);
  scene.add(grid);
  const player = makeMesh(
    new THREE.CylinderGeometry(0.32, 0.42, 0.68, 16),
    "#2b705b",
  );
  player.position.y = 0.36;
  scene.add(player);
  const hat = makeMesh(new THREE.SphereGeometry(0.25, 16, 8), "#eff3d7");
  player.add(hat);
  hat.position.y = 0.44;
  const meshes = new Map();
  state.enemies.forEach((enemy) => {
    const mesh = makeMesh(new THREE.BoxGeometry(0.65, 0.65, 0.65), enemy.color);
    mesh.position.y = 0.35;
    scene.add(mesh);
    meshes.set(enemy.id, mesh);
  });
  const updateHud = createHud(document.querySelector("#hud"));
  input = createInput();
  observer = new ResizeObserver(() => {
    const width = Math.max(1, surface.clientWidth),
      height = Math.max(1, surface.clientHeight);
    const aspect = width / height;
    camera.left = -6 * aspect;
    camera.right = 6 * aspect;
    camera.top = 6;
    camera.bottom = -6;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  });
  observer.observe(surface);
  surface.addEventListener("pointerdown", () => surface.focus());
  document.querySelector("#restart").addEventListener("click", () => {
    state = createSimulation(definitions);
    input.clear();
    surface.focus();
  });
  document.querySelector("#capture").addEventListener("click", () => {
    if (contextLost) return;
    renderer.render(scene, camera);
    const preview = document.querySelector("#capture-result");
    document.querySelector("#capture-preview").src =
      renderer.domElement.toDataURL("image/png");
    preview.hidden = false;
    preview.open = true;
  });
  document
    .querySelector("#lose-context")
    .addEventListener("click", () => renderer.forceContextLoss());
  renderer.domElement.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    contextLost = true;
    cancelAnimationFrame(frame);
    input.clear();
    document.querySelector("#context-status").textContent =
      "WebGL context 손실 · 실행을 중지한 뒤 다시 시작하세요. 파일 원문은 바뀌지 않습니다.";
    document.querySelector("#run-state").textContent =
      "WebGL context 손실 · 화면 갱신 중지";
    document.querySelector("#capture").disabled = true;
    console.error(
      new Error(
        "src/main.js: WebGL context 손실. 실행 중지 후 재시작이 필요합니다.",
      ),
    );
  });
  let lastTime = performance.now(),
    count = 0,
    lastReadout = 0;
  function render(now) {
    if (stopped || contextLost || document.hidden) return;
    const seconds = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
    lastTime = now;
    if (state.player.hp > 0) movePlayer(state.player, input.pressed, seconds);
    stepSimulation(state, seconds, input.pressed.has("Space"));
    player.position.x = state.player.x;
    player.position.z = state.player.z;
    for (const enemy of state.enemies) {
      const mesh = meshes.get(enemy.id);
      mesh.position.x = enemy.x;
      mesh.position.z = enemy.z;
      mesh.visible = enemy.hp > 0;
      mesh.rotation.y = Math.atan2(
        state.player.x - enemy.x,
        state.player.z - enemy.z,
      );
    }
    updateHud(state);
    document.querySelector("#position").textContent =
      `x ${state.player.x.toFixed(2)} · z ${state.player.z.toFixed(2)}`;
    renderer.render(scene, camera);
    count++;
    if (now - lastReadout > 150) {
      updateReadout(document.querySelector("#enemy-readout"), state.enemies);
      document.querySelector("#frame-count").textContent = `${count} frames`;
      lastReadout = now;
    }
    frame = requestAnimationFrame(render);
  }
  document.addEventListener("visibilitychange", () => {
    input.clear();
    cancelAnimationFrame(frame);
    if (stopped || contextLost) return;
    document.querySelector("#run-state").textContent = document.hidden
      ? "일시정지 · 숨겨진 페이지"
      : `실행 중 · Three.js r${THREE.REVISION}`;
    if (!document.hidden) {
      lastTime = performance.now();
      frame = requestAnimationFrame(render);
    }
  });
  // Inspectable example diagnostics, owned by this source rather than product core.
  window.routeDemo = Object.freeze({
    getState: () => structuredClone(state),
    getFrameCount: () => count,
    loseContext: () => renderer.forceContextLoss(),
  });
  document.querySelector("#run-state").textContent =
    `실행 중 · Three.js r${THREE.REVISION}`;
  document.querySelector("#run-state").dataset.state = "running";
  frame = requestAnimationFrame(render);
} catch (error) {
  if (!controller.signal.aborted) {
    showFailure(error);
    stop();
  }
}
