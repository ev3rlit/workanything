import { it, expect, describe } from "vitest";
import {
  readSchema,
  parseTable,
  printTable,
  matchesPath,
  contract,
  specification,
  validateResponse,
} from "./interfaces";
describe("storage design and response contracts", () => {
  it("preserves typed links through schema edits and rejects broken keys before exporting SQL", () => {
    const a = parseTable("people", "id INTEGER PK\nname TEXT REQUIRED");
    const b = parseTable(
      "visits",
      "id INTEGER PK\nuser_id INTEGER REQUIRED -> people.id",
    );
    const model = readSchema([a, b]);
    expect(parseTable("visits", printTable(b))).toEqual(b);
    expect(model.links).toEqual([
      { from: "people", to: "visits", label: "1:N" },
    ]);
    expect(model.sql).toContain('REFERENCES "people"("id")');
    expect(() => readSchema([b])).toThrow();
    expect(() => readSchema([a, a])).toThrow();
    expect(() =>
      readSchema([
        a,
        parseTable("links", "id INTEGER PK\nref TEXT -> people.id"),
      ]),
    ).toThrow();
    expect(() => parseTable("demo;", "id INTEGER PK")).toThrow();
  });
  it("matches path segments and refuses partial verdicts", async () => {
    expect(matchesPath("/visits/{id}", "/visits/8?q=1")).toBe(true);
    expect(matchesPath("/visits/{id}", "/visits/8/items")).toBe(false);
    expect(matchesPath("/visits/{id}", "/visits/")).toBe(false);
    const sample = contract.parse({ path: "/visits/{id}" });
    expect(specification(sample).paths).toHaveProperty("/visits/{id}");
    const response = {
      body: "{",
      truncated: true,
      request: { method: "GET", url: "/visits/8" },
      status: 200,
    };
    const signal = new AbortController().signal;
    await expect(
      validateResponse(sample, response, signal),
    ).resolves.toMatchObject({ status: "skipped" });
    await expect(
      validateResponse(sample, { ...response, truncated: false }, signal),
    ).resolves.toMatchObject({ status: "failed" });
  });
});
