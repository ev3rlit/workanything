import { it, describe, expect } from "vitest";
import { fields, fieldSummary } from "./fields";
import { block, ade } from "../model";
import { fingerprint } from "../versions";
import { measurements } from "../channels/contracts";
import { reviewLines } from "../patch";
describe("agent output review", () => {
  it("allows only explicitly published, exact values of completed responses", () => {
    const result = block("record", 0, 0, 1, {
      runId: "id",
      status: "complete",
    });
    result.text =
      '{"cost":1700,"samples":[1,2,3],"one":1,"note":"10","constructor":42,"__proto__":2}';
    const before = fingerprint(result);
    expect(measurements(result)).toBeUndefined();
    expect(
      fields(result.text)
        ?.filter((r) => r.publish)
        .map((r) => r.name),
    ).toEqual(["cost", "samples", "one"]);
    expect(fieldSummary(result.text)).toContain("samples 3개");
    ade(result)!.measurements = {
      cost: 1700,
      samples: [1, 2, 3],
      extra: 3,
      note: 10,
    };
    expect(measurements(result)?.values).toEqual({
      cost: 1700,
      samples: [1, 2, 3],
    });
    expect(fingerprint(result)).toBe(before);
    result.text = '{"cost":1701,"samples":[4,5,6]}';
    expect(measurements(result)).toBeUndefined();
    ade(result)!.status = "failed";
    result.text = '{"cost":1700}';
    expect(measurements(result)).toBeUndefined();
  });
  it("rejects nested fields and unsafe arrays instead of searching them", () => {
    for (const input of [
      "{",
      "{}",
      "null",
      "[]",
      '{"m":{"a":1}}',
      '{"a":[true]}',
      '{"a":1e999}',
      '{"a":[' + "1,".repeat(4096) + "1]}",
    ]) {
      expect(fields(input)).toBeUndefined();
    }
  });
  it("displays changed lines with original and revised line numbers", () => {
    expect(reviewLines("위\n둘\n세\n끝", "위\n하나\n끝")).toEqual([
      { mark: "-", start: 2, code: "둘\n세" },
      { mark: "+", start: 2, code: "하나" },
    ]);
    expect(reviewLines("a".repeat(200001), "b")).toBeUndefined();
  });
});
