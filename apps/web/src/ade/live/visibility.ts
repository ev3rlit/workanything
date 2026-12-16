import { createContext } from "react";
/** Display resource lifetime is independent of a device process. */
export const LiveVisibility = createContext(true);
export const StreamControls = createContext<{
  editing: boolean;
  slot: HTMLElement | null;
} | null>(null);
export function isLiveSurface(kind: string) {
  return [
    "shader",
    "request",
    "database",
    "terminal",
    "browser",
    "native-window",
    "preview",
  ].includes(kind);
}
