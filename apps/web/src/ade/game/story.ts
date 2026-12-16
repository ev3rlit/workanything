import { z } from "zod";
import type { Design } from "./garden";

const code = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/);
const option = z.strictObject({
  caption: z.string().trim().min(1).max(80),
  to: z.union([code, z.literal("$1"), z.literal("$2")]),
});
const line = z.strictObject({
  id: code,
  body: z.string().trim().min(1).max(300),
  choices: z.array(option).min(1).max(4),
});
export const storySchema = z
  .array(line)
  .min(1)
  .max(24)
  .superRefine((lines, ctx) => {
    const byId = new Map(lines.map((l) => [l.id, l]));
    const seen = new Set<string>(),
      done = new Set<string>();
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });
    if (!lines.length || lines.length > 24)
      return bad("장면은 1–24개가 필요합니다.");
    if (byId.size !== lines.length) return bad("같은 장면이 중복되었습니다.");
    function visit(id: string): void {
      if (done.has(id) || id === "$1" || id === "$2") return;
      const at = byId.get(id);
      if (!at) return bad("연결한 장면이 없습니다.");
      if (seen.has(id)) return bad("이전 장면으로 순환할 수 없습니다.");
      seen.add(id);
      for (const c of at.choices) visit(c.to);
      seen.delete(id);
      done.add(id);
    }
    for (const row of lines) visit(row.id);
  });
export type Story = z.infer<typeof storySchema>;
export function intro(d: Design): Story {
  return (
    d.story ?? [
      {
        id: "root",
        body: d.dialogue || "…",
        choices: [
          { caption: d.choiceA || "1", to: "$1" },
          { caption: d.choiceB || "2", to: "$2" },
        ],
      },
    ]
  );
}
export function checkStory(raw: unknown) {
  const parsed = storySchema.safeParse(raw);
  if (!parsed.success)
    throw Error(
      parsed.error.issues[0].code === "custom"
        ? parsed.error.issues[0].message
        : "장면 문구와 선택지 수를 확인하세요.",
    );
  return parsed.data;
}
export function follow(lines: Story, path: number[]) {
  let next = lines[0].id;
  const steps = [];
  for (const step of path) {
    const line = lines.find((n) => n.id === next);
    const move = line?.choices[step];
    if (!line || !move) throw Error("선택지를 다시 확인하세요.");
    steps.push({ line, move });
    next = move.to;
  }
  return {
    steps,
    line: lines.find((n) => n.id === next),
    choice:
      next === "$1" ? (1 as const) : next === "$2" ? (2 as const) : undefined,
  };
}
