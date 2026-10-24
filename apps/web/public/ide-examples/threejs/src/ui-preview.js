import { loadEnemies, createSimulation } from "./simulation.js";
import { createHud, updateReadout, showFailure } from "./hud.js";

const controller = new AbortController();
window.addEventListener("pagehide", () => controller.abort(), { once: true });
try {
  const definitions = await loadEnemies(controller.signal);
  let state = createSimulation(definitions);
  const update = createHud(document.querySelector("#hud"));
  const refresh = () => {
    update(state);
    updateReadout(document.querySelector("#enemy-readout"), state.enemies);
  };
  document.querySelector("#damage").addEventListener("click", () => {
    state.player.hp = Math.max(0, state.player.hp - 25);
    refresh();
  });
  document.querySelector("#restart").addEventListener("click", () => {
    state = createSimulation(definitions);
    refresh();
  });
  document.querySelector("#run-state").textContent =
    "UI 검토 중 · 동일 CSV / CSS";
  refresh();
} catch (error) {
  if (!controller.signal.aborted) showFailure(error);
}
