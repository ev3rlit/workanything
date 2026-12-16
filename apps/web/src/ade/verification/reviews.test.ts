import { describe, it, expect } from "vitest";
import { block } from "../model";
import { reviewSummary } from "./reviews";
const sourceVersions = [{ objectId: "input", hash: "v1" }];
const request = block("record", 0, 0, 0, {
  kind: "verification-run",
  status: "pending",
  method: "human",
  sourceVersions,
});
function vote(status: string, actor: string, hash = "v1") {
  return {
    ...block("record", 0, 0, 0, {
      kind: "review",
      status,
      actor,
      sourceId: request.id,
      sourceVersions: [{ objectId: "input", hash }],
    }),
    text: "review text",
  };
}
describe("collaborative decisions", () => {
  it("keeps the request and votes separate and requires a matching version", () => {
    const first = vote("passed", "A"),
      second = vote("failed", "B");
    expect(
      reviewSummary(request, [
        vote("failed", "B", "v2"),
        { ...first, text: " " },
      ])?.label,
    ).toBe("검토 대기");
    expect(reviewSummary(request, [first])?.label).toBe("승인");
    expect(reviewSummary(request, [second])?.label).toBe("반려");
    expect(reviewSummary(request, [second, first])).toMatchObject({
      label: "의견 나뉨",
      status: "pending",
      approvals: 1,
      rejections: 1,
    });
    expect(reviewSummary(request, [])).toMatchObject({
      status: "pending",
      decisions: [],
    });
  });
});
