// The five channels have the same range, names and defaults in the template,
// the standalone viewer and the input contract.
const dial = (title: string, value: number) => ({
  title,
  min: 0,
  max: 1,
  value,
  step: 0.01,
});
export const controls = {
  dusk: dial("황혼", 0.35),
  fog: dial("안개", 0.26),
  clouds: dial("구름", 0.48),
  wind: dial("바람", 0.4),
  lights: dial("등불", 0.78),
};
export type Control = keyof typeof controls;
export const inputs = Object.keys(controls) as Control[];
export type Lighting = Record<Control, number> & { windOffset?: number };
export function defaults(): Lighting {
  return {
    dusk: controls.dusk.value,
    fog: controls.fog.value,
    clouds: controls.clouds.value,
    wind: controls.wind.value,
    lights: controls.lights.value,
  };
}

// Integrate each dial's speed from its last change. Multiplying the new
// speed by the entire tab lifetime would teleport clouds and waves. A view
// that was covered in full screen rejoins the same phase as its sibling.
const winds = new WeakMap<
  object,
  Map<string, { speed: number; offset: number }>
>();
export function windOffset(
  session: object,
  wire: { source: string; output: string },
  speed: number,
  seconds: number,
) {
  let sources = winds.get(session);
  if (!sources) {
    sources = new Map();
    winds.set(session, sources);
  }
  const key = JSON.stringify([wire.source, wire.output]);
  const last = sources.get(key);
  if (last?.speed === speed) return last.offset;
  const offset = last ? last.offset + (last.speed - speed) * seconds : 0;
  sources.set(key, { speed, offset });
  return offset;
}
