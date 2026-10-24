export function createHud(container) {
  const heading = document.createElement("div");
  heading.className = "hud-top";
  const label = document.createElement("span");
  label.textContent = "관찰자 / 체력";
  const value = document.createElement("strong");
  value.id = "health-value";
  heading.append(label, value);
  const meter = document.createElement("meter");
  meter.className = "health-meter";
  meter.min = 0;
  meter.max = 100;
  meter.setAttribute("aria-label", "플레이어 체력");
  const note = document.createElement("span");
  note.className = "hud-note";
  container.replaceChildren(heading, meter, note);
  return (state) => {
    const hp = Math.ceil(state.player.hp);
    value.textContent = `${hp} / ${state.player.maxHp}`;
    meter.max = state.player.maxHp;
    meter.value = state.player.hp;
    note.textContent =
      hp <= 0
        ? "관찰 종료 · 처음부터 다시 시작하세요"
        : `추적 대상 ${state.enemies.filter((enemy) => enemy.hp > 0).length} · Space로 가까운 대상을 밀어냅니다`;
  };
}

export function updateReadout(container, enemies) {
  for (const enemy of enemies) {
    let row = container.querySelector(`[data-enemy-id="${enemy.id}"]`);
    if (!row) {
      row = document.createElement("li");
      row.dataset.enemyId = enemy.id;
      const name = document.createElement("span");
      name.className = "enemy-name";
      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.backgroundColor = enemy.color;
      name.append(swatch, document.createTextNode(enemy.name));
      const speed = document.createElement("span");
      speed.className = "value";
      speed.textContent = `속도 ${enemy.speed.toFixed(2)}`;
      const hp = document.createElement("span");
      hp.className = "value enemy-hp";
      row.append(name, speed, hp);
      container.append(row);
    }
    row.querySelector(".enemy-hp").textContent =
      `체력 ${Math.ceil(enemy.hp)} / ${enemy.maxHp}`;
  }
}

export function showFailure(error) {
  const box = document.querySelector("#fatal");
  box.hidden = false;
  box.textContent = error instanceof Error ? error.message : String(error);
  document.querySelector("#run-state").textContent =
    "실행 실패 · 원문을 수정한 뒤 다시 시작하세요";
  console.error(error);
}
