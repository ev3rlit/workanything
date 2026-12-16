import { z } from "zod";
import type { CanvasObject } from "../document";
const snapshot = z.object({
  id: z.string().min(1),
  order: z.number(),
  observedAt: z.string(),
  status: z.number(),
  elapsedMs: z.number(),
  truncated: z.boolean(),
  body: z.string(),
  request: z.object({ method: z.string(), url: z.string() }),
});
export function responses(item?: CanvasObject) {
  const raw = (item?.data.request as { snapshots?: unknown })?.snapshots;
  if (item?.kind !== "request" || !raw || typeof raw !== "object") return [];
  return Object.values(raw)
    .flatMap((value) => {
      const data = snapshot.safeParse(value).data;
      return data ? [data] : [];
    })
    .sort(
      (a, b) => b.order - a.order || b.observedAt.localeCompare(a.observedAt),
    );
}
