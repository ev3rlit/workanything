import { describe, it, expect } from "vitest";
import { canonical } from "../model";
import {
  comparisonRequest,
  members,
  observations,
  reviewResults,
  variants,
} from "./parallel";
import { receipt, type Request } from "./context";
const request: Request = {
  namespace: "workanything.ade.request.v1",
  id: "test",
  agent: "researcher",
  canvas: "sizing",
  model: "local",
  instructions: "shared",
  skills: "",
  memory: "",
  scope: "selection",
  goal: "비용 추정",
  criteria: "시간 포함",
  role: "디자이너",
  budget: 0.29,
  createdAt: Date.now(),
  expiresAt: Date.now() + 600000,
  edges: [],
  inputs: [
    {
      canvas: "sizing",
      id: "site",
      title: "요구",
      text: "한 시간",
      write: false,
      execute: false,
      kind: "text",
      digest: "data",
    },
  ],
};
const plan = () =>
  comparisonRequest(
    request,
    variants.slice(0, 3).map((v) => ({ ...v, model: "local" })),
    ["time", "권한", "time"],
  );
describe("parallel analysis", () => {
  it("partitions one reviewed budget, rejects any write grant and allows no implicit variants", () => {
    const jobs = plan().requests;
    expect(jobs.map((j) => j.budget)).toEqual([0.1, 0.1, 0.09]);
    expect(new Set(jobs.map((j) => j.id)).size).toBe(3);
    for (const item of jobs) {
      expect(item.inputs).toEqual(request.inputs);
      expect(item.comparison?.terms).toEqual(["time", "권한"]);
    }
    expect(() => comparisonRequest(request, [], [])).toThrow();
    expect(() =>
      comparisonRequest(
        { ...request, inputs: [{ ...request.inputs[0], write: true }] },
        variants,
        [],
      ),
    ).toThrow(/읽기/);
    expect(() =>
      comparisonRequest(
        { ...request, inputs: [{ ...request.inputs[0], execute: true }] },
        variants,
        [],
      ),
    ).toThrow(/읽기/);
    expect(observations("TIME 검토", ["time", "권한"])).toMatchObject({
      hits: ["time"],
    });
  });
  it("does not import reordered, incomplete, cross-user, paused or forged measurements", async () => {
    const packet = plan();
    const rows = await Promise.all(
      packet.requests.map((item) => receipt(item, "owner")),
    );
    expect(members([...rows].reverse(), rows[0])).toEqual(rows);
    expect(members(rows.slice(1), rows[1])).toEqual([]);
    expect(
      members([{ ...rows[0], actor: "bob" }, ...rows.slice(1)], rows[1]),
    ).toEqual([]);
    const results = rows.map((job) => ({
      response: {
        namespace: "workanything.ade.response.v1",
        agent: job.agent,
        id: job.id,
        canvas: job.canvas,
        requestHash: job.hash,
        status: "complete",
        text: "time",
        cost: null,
        changes: [],
      },
      usage: {
        startedAt: 1,
        elapsedMs: 10,
        inputTokens: 200,
        outputTokens: 20,
      },
    }));
    const complete = {
      namespace: "workanything.ade.parallel.results.v1",
      id: packet.id,
      results,
    };
    expect(reviewResults(canonical(complete), rows, "owner")).toHaveLength(3);
    expect(() => reviewResults(canonical(complete), rows, "bob")).toThrow();
    expect(() =>
      reviewResults(
        canonical(complete),
        [{ ...rows[0], state: "paused" }, ...rows.slice(1)],
        "owner",
      ),
    ).toThrow();
    expect(() =>
      reviewResults(
        canonical({ ...complete, results: [...results].reverse() }),
        rows,
        "owner",
      ),
    ).toThrow();
    results[1].usage.elapsedMs = -1;
    expect(() => reviewResults(canonical(complete), rows, "owner")).toThrow();
  });
});
