import { describe, it, expect } from "vitest";
import {
  rules,
  integrity,
  numeric,
  coverage,
  performanceCheck,
} from "./checks";
import { block, canonical } from "../model";
import { referenceIndex, outdated, version, fingerprint } from "../versions";
import { measurements } from "../channels/contracts";
import { describeImage, difference } from "../art/pixels";
import { inspect, withinBudget } from "../modeling/inspect";
import { lumi, release } from "../game/lumi";
import { defaultDesign } from "../game/garden";
import { BoxGeometry, Mesh, MeshStandardMaterial } from "three";
const config = rules.parse({});
describe("verification evidence", () => {
  it("distinguishes exact samples, a counterexample, a domain error and an invalid range", () => {
    expect(numeric(config).status).toBe("passed");
    const failure = numeric({ ...config, expression: "x^2 - 1", count: 3 });
    expect(failure.details).toMatchObject({
      checked: 3,
      failures: [{ x: 0, left: -1, right: 0 }],
    });
    expect(
      numeric({ ...config, expression: "1/x", count: 3 }).details,
    ).toMatchObject({ undefinedAt: [0] });
    expect(() => numeric({ ...config, to: -15 })).toThrow();
  });
  it("rejects missing or contradictory requirements, duplicate rows and truncated results", () => {
    expect(coverage("issue 42", "issue\n-issue").details).toMatchObject({
      conflict: ["issue"],
      unwanted: ["issue"],
    });
    expect(coverage("a", "a\nb").status).toBe("failed");
    const rows = { columns: ["hp"], rows: [[12], [12]], truncated: false };
    expect(integrity(rows, config).status).toBe("passed");
    expect(integrity(rows, { ...config, unique: true }).status).toBe("failed");
    expect(integrity({ ...rows, truncated: true }, config).status).toBe(
      "failed",
    );
  });
  it("uses nearest rank p95 and never treats a missing GPU sample as a success", () => {
    const values = Array.from({ length: 20 }, (_, i) => ({ ms: i + 1 }));
    expect(performanceCheck(values, { ...config, p95: 18 }).status).toBe(
      "failed",
    );
    expect(performanceCheck(values, { ...config, p95: 19 }).status).toBe(
      "passed",
    );
    expect(performanceCheck(values, { ...config, metric: "gpu" }).status).toBe(
      "skipped",
    );
  });
  it("measures all four channels including alpha and counts only differing pixels", () => {
    const image = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([1, 2, 3, 0, 64, 32, 10, 255]),
    };
    expect(describeImage(image)).toMatchObject({
      transparent: 1,
      alpha: 1,
      palette: ["#40200a"],
    });
    const dest = structuredClone(image);
    dest.data[3] = 254;
    expect(difference(image, dest)).toMatchObject({
      changed: 1,
      max: 254,
      ratio: 0.5,
      mae: 254 / 8,
    });
    expect(() => difference(image, { ...dest, width: 5 })).toThrow();
  });
  it("inspects geometric budgets and catches a broken index and absent UVs", () => {
    const root = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const live = inspect(root);
    expect(live.triangles).toBe(12);
    expect(withinBudget(live, 12, true, true)).toBe(true);
    expect(withinBudget(live, 11, true, true)).toBe(false);
    root.geometry.deleteAttribute("uv");
    expect(withinBudget(inspect(root), 12, true, true)).toBe(false);
    root.geometry.index!.setX(0, 5000);
    expect(inspect(root).errors).toBeGreaterThan(0);
    release(root);
    for (const concept of [0, 1, 2]) {
      const rig = lumi({ ...defaultDesign, concept });
      const result = inspect(rig.root);
      expect(result.bones.length).toBeGreaterThan(3);
      expect(result.errors).toBe(0);
      expect(result.triangles).toBeGreaterThan(300);
      release(rig.root);
    }
  });
  it("hashes actual data, ignores movement, omits unshared database details and enforces parent restrictions", async () => {
    const source = {
      ...block("parameter", 0, 0, 0),
      kind: "database",
      data: {
        dsn: "keep-private",
        snapshot: { columns: ["hp"], rows: [[10]], query: "select secret" },
      },
    };
    expect(fingerprint(source)).not.toMatch(/keep-private|select secret/);
    const ref = await version(source);
    expect(await outdated([{ ...source, x: 999 }], [ref])).toEqual([]);
    expect(await outdated([{ ...source, title: "moved" }], [ref])).toEqual([
      source.id,
    ]);
    const parent = block("agent", 0, 0, 0);
    parent.data.private = true;
    expect(
      referenceIndex([parent, { ...source, parentId: parent.id }]).size,
    ).toBe(0);
    expect(
      referenceIndex([
        { ...parent, data: {}, parentId: source.id },
        { ...source, parentId: parent.id },
      ]).size,
    ).toBe(0);
  });
  it("only exposes finite, declared record measurements on SDK ports", () => {
    const item = block("record", 0, 0, 1, {
      payload: "no",
      measurements: JSON.parse(
        '{"__proto__":[0],"count":2,"bad":null,"too":["x"],"other":[1,3]}',
      ),
    });
    const result = measurements(item)!;
    expect(Object.keys(result.schema.outputs)).toEqual(["count", "other"]);
    expect(canonical(result.values)).toEqual('{"count":2,"other":[1,3]}');
  });
});
