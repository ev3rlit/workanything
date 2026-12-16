import { defaults } from "./garden";

export const exampleSource = `type Rules = {
  interval: number
  echoInterval: number
  radius: number
  power: number
  critical: number
  gravity: number
  spawnRate: number
}

// 30 ticks per second. The same rules run in play and simulation.
function main(input: { seed: number }): Rules {
  return ${JSON.stringify(defaults, null, 4).replaceAll("\n", "\n  ")}
}
`;
