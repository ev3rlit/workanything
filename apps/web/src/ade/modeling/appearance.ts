import {
  compileScalarGraph,
  scalarGraph,
  type ScalarGraph,
} from "@workanything/ade-sdk/graph";
import { z } from "zod";

export const finish = z.strictObject({
  target: z.string().max(160),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  metalness: z.number().min(0).max(1),
  roughness: z.number().min(0).max(1),
  graph: z
    .custom<ScalarGraph>(
      (value) => {
        try {
          scalarGraph.parse(value);
          return true;
        } catch {
          return false;
        }
      },
      { message: "셰이더 그래프를 확인하세요." },
    )
    .nullish(),
  pattern: z.enum(["solid", "ribbon", "dots"]),
  frequency: z.number().min(1).max(24),
  amount: z.number().min(0).max(1),
});
export const shape = z.strictObject({
  sides: z.number().int().min(4).max(64),
  hem: z.number().min(0.22).max(0.55),
  hood: z.number().min(0.7).max(1.3),
});
export const classic = shape.parse({ sides: 12, hem: 0.35, hood: 1 });
export type Finish = z.infer<typeof finish>;
export type Shape = z.infer<typeof shape>;
export const satin: Finish = {
  target: "Hood",
  tint: "#62e3bb",
  metalness: 0.06,
  roughness: 0.79,
  pattern: "solid",
  frequency: 7,
  amount: 0.66,
};
export function equation(pattern: Finish["pattern"]) {
  return pattern === "dots"
    ? "sin(2*pi*f*u) * sin(2*pi*f*v)"
    : pattern === "ribbon"
      ? "sin(2*pi*f*v)"
      : "0";
}
export function field({ frequency: f, amount, pattern, graph }: Finish) {
  if (graph) {
    const program = compileScalarGraph(graph, f);
    return (u: number, v: number) => 1 - amount * program.sample(u, v);
  }
  return (u: number, v: number) => {
    const k = 2 * Math.PI * f;
    const t =
      pattern === "solid"
        ? 0
        : Math.sin(k * v) * (pattern === "dots" ? Math.sin(k * u) : 1);
    return 1 - amount * Math.max(0, t);
  };
}
export function factor(value: Finish, u: number, v: number) {
  return field(value)(u, v);
}
// The inspector, game and viewport use the same generated expression. The
// recipe may select operators and constants, never arbitrary shader source.
export function fragment({ pattern, frequency, amount, graph }: Finish) {
  if (graph)
    return (
      compileScalarGraph(graph, frequency).glsl +
      "\ndiffuseColor.rgb *= 1.0 - " +
      amount.toFixed(6) +
      " * waMask;"
    );
  const wave =
    "sin(k * waUv.y)" + (pattern === "dots" ? " * sin(k * waUv.x)" : "");
  return [
    "float k = 6.28318530718 * " + frequency.toFixed(5) + ";",
    "float stripe = " + (pattern === "solid" ? "0.0" : wave) + ";",
    "float mask = max(0.0, stripe);",
    "diffuseColor.rgb *= 1.0 - " + amount.toFixed(5) + " * mask;",
  ].join("\n");
}
