import Papa from "../vendor/papaparse.js";

export function parseEnemies(source) {
  const result = Papa.parse(source, {
    header: true,
    delimiter: ",",
    skipEmptyLines: "greedy",
    dynamicTyping: false,
  });
  if (result.errors.length) {
    const error = result.errors[0];
    throw new Error(
      `data/enemies.csv:${(error.row ?? 0) + 2}:1 ${error.message}`,
    );
  }
  const headers = ["id", "name", "speed", "maxHp", "damage", "color"];
  if (!result.meta.fields || result.meta.fields.join(",") !== headers.join(","))
    throw new Error(
      "data/enemies.csv:1:1 헤더는 id,name,speed,maxHp,damage,color 순서여야 합니다. 구분자는 쉼표입니다.",
    );
  if (!result.data.length || result.data.length > 10)
    throw new Error("data/enemies.csv:2:1 대상은 1~10행이어야 합니다.");
  const ids = new Set();
  return result.data.map((row, index) => {
    const fail = (message) => {
      throw new Error(`data/enemies.csv:${index + 2}:1 ${message}`);
    };
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(row.id) || ids.has(row.id))
      fail("id는 중복 없는 영문 소문자 식별자여야 합니다.");
    ids.add(row.id);
    if (!row.name.trim() || row.name.length > 50)
      fail("name을 1~50자로 입력하세요.");
    const speed = Number(row.speed),
      maxHp = Number(row.maxHp),
      damage = Number(row.damage);
    if (
      row.speed.trim() === "" ||
      !Number.isFinite(speed) ||
      speed < 0 ||
      speed > 8
    )
      fail("speed는 0~8 사이의 수여야 합니다.");
    if (
      row.maxHp.trim() === "" ||
      !Number.isFinite(maxHp) ||
      maxHp < 1 ||
      maxHp > 500
    )
      fail("maxHp는 1~500 사이의 수여야 합니다.");
    if (
      row.damage.trim() === "" ||
      !Number.isFinite(damage) ||
      damage < 0 ||
      damage > 50
    )
      fail("damage는 0~50 사이의 수여야 합니다.");
    if (!/^#[0-9a-f]{6}$/i.test(row.color))
      fail("color는 #RRGGBB 형식이어야 합니다.");
    return {
      id: row.id,
      name: row.name,
      speed,
      maxHp,
      damage,
      color: row.color,
    };
  });
}

export async function loadEnemies(signal) {
  const url = new URL("../data/enemies.csv", import.meta.url);
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(`data/enemies.csv:1:1 파일 읽기 실패 (${response.status})`);
  return parseEnemies(await response.text());
}

export function createSimulation(definitions) {
  return {
    player: { x: 0, z: 0, hp: 100, maxHp: 100 },
    elapsed: 0,
    attackCooldown: 0,
    enemies: definitions.map((definition, index) => ({
      ...definition,
      hp: definition.maxHp,
      x: index % 2 ? -3.5 : 3.5,
      z: -3 + ((index * 2) % 6),
    })),
  };
}

export function stepSimulation(state, seconds, attacking) {
  if (state.player.hp <= 0) return;
  state.elapsed += seconds;
  state.attackCooldown = Math.max(0, state.attackCooldown - seconds);
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    const dx = state.player.x - enemy.x,
      dz = state.player.z - enemy.z,
      distance = Math.hypot(dx, dz);
    if (distance > 0.8) {
      const step = Math.min(enemy.speed * seconds, distance - 0.8);
      enemy.x += (dx / distance) * step;
      enemy.z += (dz / distance) * step;
    }
    if (distance <= 1)
      state.player.hp = Math.max(0, state.player.hp - enemy.damage * seconds);
  }
  if (attacking && state.attackCooldown === 0) {
    state.attackCooldown = 0.35;
    for (const enemy of state.enemies)
      if (Math.hypot(state.player.x - enemy.x, state.player.z - enemy.z) < 1.8)
        enemy.hp = Math.max(0, enemy.hp - 18);
  }
}
