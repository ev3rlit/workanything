import { z } from "zod";
export const calculatorSettings = z
  .object({
    formula: z.string().max(500).default("a*x^2+b*x+c"),
    from: z.number().min(-1e9).default(-4),
    to: z.number().max(1e9).default(4),
    count: z.number().int().min(2).max(2048).default(241),
    a: z.number().default(1),
    b: z.number().default(0),
    c: z.number().default(0),
  })
  .refine(
    (p) => p.from < p.to && Number.isFinite(p.to - p.from),
    "수식의 구간을 확인하세요.",
  );
export type Calculator = z.infer<typeof calculatorSettings>;
export function vars(p: Calculator) {
  return { a: p.a, b: p.b, c: p.c };
}
