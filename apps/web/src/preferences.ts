import { useSyncExternalStore } from "react";

export const PREFERENCES_KEY = "workanything.device-preferences.v1";
export type DevicePreferences = {
  grid: boolean;
  snap: boolean;
  nudge: number;
  largeNudge: number;
  highContrast: boolean;
  reduceMotion: boolean;
};
export const DEFAULT_PREFERENCES: DevicePreferences = {
  grid: true,
  snap: true,
  nudge: 1,
  largeNudge: 10,
  highContrast: false,
  reduceMotion: false,
};
export function normalizePreferences(raw: unknown): DevicePreferences {
  const value =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const step = (key: string, fallback: number) =>
    typeof value[key] === "number" &&
    Number.isFinite(value[key]) &&
    value[key] >= 0.1 &&
    value[key] <= 1000
      ? (value[key] as number)
      : fallback;
  const flag = (key: string, fallback: boolean) =>
    typeof value[key] === "boolean" ? (value[key] as boolean) : fallback;
  return {
    grid: flag("grid", true),
    snap: flag("snap", true),
    nudge: step("nudge", 1),
    largeNudge: step("largeNudge", 10),
    highContrast: flag("highContrast", false),
    reduceMotion: flag("reduceMotion", false),
  };
}
const listeners = new Set<() => void>();
let state = { values: DEFAULT_PREFERENCES, error: "" };
// Share one media query across the canvas. A local opt-out also stops effects
// already in progress, even when the system preference stays unchanged.
const systemMotion =
  typeof window === "undefined"
    ? undefined
    : window.matchMedia?.("(prefers-reduced-motion: reduce)");
export const motionReduced = () =>
  state.values.reduceMotion || !!systemMotion?.matches;
const motionListeners = new Set<() => void>();
let lastMotion = motionReduced();
function motionChanged() {
  const current = motionReduced();
  if (lastMotion === current) return;
  lastMotion = current;
  motionListeners.forEach((listener) => listener());
}
systemMotion?.addEventListener("change", motionChanged);
export function watchMotion(listener: () => void) {
  motionListeners.add(listener);
  return () => {
    motionListeners.delete(listener);
  };
}
export function useReducedMotion() {
  return useSyncExternalStore(watchMotion, motionReduced, motionReduced);
}

function apply() {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.waContrast = state.values.highContrast
    ? "high"
    : "standard";
  document.documentElement.dataset.waMotion = state.values.reduceMotion
    ? "reduce"
    : "system";
  motionChanged();
}
function read() {
  try {
    const value = localStorage.getItem(PREFERENCES_KEY);
    state = {
      values: normalizePreferences(
        value && value.length < 4096 ? JSON.parse(value) : null,
      ),
      error: "",
    };
  } catch {
    state = {
      values: DEFAULT_PREFERENCES,
      error: "장치 설정을 읽지 못했습니다. 기본값으로 시작합니다.",
    };
  }
  apply();
}
if (typeof window !== "undefined") {
  read();
  window.addEventListener("storage", (event) => {
    if (event.key === PREFERENCES_KEY || event.key === null) {
      read();
      listeners.forEach((listener) => listener());
    }
  });
}
export function updatePreferences(patch: Partial<DevicePreferences>) {
  state = {
    values: normalizePreferences({ ...state.values, ...patch }),
    error: "",
  };
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(state.values));
  } catch {
    state.error = "장치 설정을 저장하지 못했습니다. 이번 실행에만 적용됩니다.";
  }
  apply();
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDevicePreferences() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
