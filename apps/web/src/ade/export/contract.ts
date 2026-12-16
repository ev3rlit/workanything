import { z } from "zod";
import type { ToolSpec } from "@workanything/ade-sdk/tool";
import type { Settings } from "../game/garden";
import type { Sheet } from "../workflow/sheet";

export const targets = {
  web: "웹 앱",
  tool: "로컬 도구",
  document: "인터랙티브 문서",
  game: "게임 프로토타입",
  lesson: "교육 자료",
  dashboard: "대시보드",
  team: "팀 내부 도구",
};
export type Target = keyof typeof targets;
export type ChartData = {
  type: "chart";
  formula: string;
  a: number;
  b: number;
  x: number[];
};
export type Component =
  | ChartData
  | { type: "tool"; spec: ToolSpec; values?: number[] }
  | { type: "play"; settings: Settings }
  | {
      type: "response";
      status: number;
      method: string;
      body: string;
      observed: string;
    }
  | { type: "sheet"; sheet: Sheet }
  | { type: "metric"; samples: number[]; unit: string }
  | { type: "text"; body: string };
export type Panel = {
  key: string;
  title: string;
  source: string;
  data: Component;
  body?: string;
};
export type Application = {
  format: "workanything.app.v1";
  mode: Target;
  title: string;
  panels: Panel[];
  lesson?: { question: string; expected: number; epsilon: number };
};
export const changes = z.strictObject({
  format: z.literal("workanything.cell-changes.v1"),
  key: z.string().min(1).max(200),
  source: z.string().regex(/^[0-9a-f]{64}$/),
  changes: z
    .array(
      z.strictObject({
        row: z.number().int().nonnegative(),
        column: z.number().int().nonnegative(),
        before: z.string().max(65536),
        after: z.string().max(65536),
      }),
    )
    .min(1)
    .max(2000),
});
export type Proposal = z.infer<typeof changes>;
export const single = (mode: Target) =>
  mode === "game" || mode === "team" || mode === "tool" || mode === "lesson";
