import type { CanvasObject } from "../../document";
import { ade } from "../model";
import { sourceVersions } from "../versions";

// A request is immutable evidence of what was sent. Individual decisions are
// separate records, so a second reviewer and undo cannot overwrite a first vote.
// The caller supplies only the records visible to the current participant.
export function reviewSummary(
  request: CanvasObject | undefined,
  visible: Iterable<CanvasObject>,
) {
  const meta = ade(request);
  if (
    !request ||
    meta?.kind !== "verification-run" ||
    meta.method !== "human" ||
    meta.status !== "pending"
  )
    return;
  const refs = sourceVersions(request);
  if (refs.length !== 1) return;
  const decisions: CanvasObject[] = [];
  for (const item of visible) {
    const d = ade(item);
    if (
      d?.kind !== "review" ||
      d.sourceId !== request.id ||
      typeof d.actor !== "string" ||
      !d.actor ||
      !item.text.trim() ||
      (d.status !== "passed" && d.status !== "failed")
    )
      continue;
    const from = sourceVersions(item);
    if (
      from.length === 1 &&
      from[0].hash === refs[0].hash &&
      from[0].objectId === refs[0].objectId
    )
      decisions.push(item);
  }
  const approvals = decisions.filter((o) => ade(o)?.status === "passed").length;
  const rejections = decisions.length - approvals;
  const status =
    approvals && rejections
      ? "pending"
      : approvals
        ? "passed"
        : rejections
          ? "failed"
          : "pending";
  const label =
    approvals && rejections
      ? "의견 나뉨"
      : approvals
        ? "승인"
        : rejections
          ? "반려"
          : "검토 대기";
  return { decisions, approvals, rejections, status, label } as const;
}
