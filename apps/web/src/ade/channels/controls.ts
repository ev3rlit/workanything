import type { Change, NumericControl, Port } from "@workanything/ade-sdk";
import { statusLabel } from "./local";

export function describeInput(input: Port, change?: Change<number>) {
  if (!change || change.status === "unlinked" || change.status === "connected")
    return "";
  const spec = input.control;
  const hint =
    spec && change.status === "invalid"
      ? " · " + spec.min + " ~ " + spec.max + (spec.unit ? " " + spec.unit : "")
      : "";
  return (input.title ?? "입력") + " · " + statusLabel[change.status] + hint;
}
export function controls<K extends string>(
  inputs: Record<K, Port>,
  state: Partial<Record<K, Change<number>>>,
): { values: Partial<Record<K, number>>; error: string } {
  const values: Partial<Record<K, number>> = {};
  for (const key of Object.keys(inputs) as K[]) {
    const pin = state[key];
    const error = describeInput(inputs[key], pin);
    if (error) return { values: {}, error };
    if (pin?.status === "connected" && pin.packet)
      values[key] = pin.packet.value;
  }
  return { values, error: "" };
}
export function inputRange(control?: NumericControl) {
  return control
    ? [control.min, control.max].join(" ~ ") +
        (control.unit ? " " + control.unit : "")
    : "";
}
