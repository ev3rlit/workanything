import type { EngineId } from "./garden";
import type { Factory } from "./engine";
export const factories: Record<EngineId, () => Promise<{ create: Factory }>> = {
  three: () => import("./threeView"),
  babylon: () => import("./babylonView"),
  excalibur: () => import("./excaliburView"),
};
