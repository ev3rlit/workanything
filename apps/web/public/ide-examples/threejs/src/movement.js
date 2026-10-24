const movementKeys = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
  "Space",
]);

export function createInput(target = window) {
  const pressed = new Set();
  const accepts = (event) =>
    !event.isComposing &&
    !(
      event.target instanceof Element &&
      event.target.closest("input, textarea, [contenteditable=true]")
    );
  const down = (event) => {
    if (!accepts(event) || !movementKeys.has(event.code)) return;
    event.preventDefault();
    pressed.add(event.code);
  };
  const up = (event) => pressed.delete(event.code);
  const clear = () => pressed.clear();
  target.addEventListener("keydown", down);
  target.addEventListener("keyup", up);
  target.addEventListener("blur", clear);
  return {
    pressed,
    clear,
    dispose() {
      target.removeEventListener("keydown", down);
      target.removeEventListener("keyup", up);
      target.removeEventListener("blur", clear);
      clear();
    },
  };
}

export function movePlayer(player, keys, seconds) {
  let dx =
    Number(keys.has("KeyD") || keys.has("ArrowRight")) -
    Number(keys.has("KeyA") || keys.has("ArrowLeft"));
  let dz =
    Number(keys.has("KeyS") || keys.has("ArrowDown")) -
    Number(keys.has("KeyW") || keys.has("ArrowUp"));
  const length = Math.hypot(dx, dz);
  if (length > 0) {
    dx /= length;
    dz /= length;
  }
  const speed = 3.6;
  player.x = Math.max(-4.2, Math.min(4.2, player.x + dx * speed * seconds));
  player.z = Math.max(-4.2, Math.min(4.2, player.z + dz * speed * seconds));
}
