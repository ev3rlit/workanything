import { describe, it, expect } from "vitest";
import { html } from "./portable";
import { changes, type Application } from "./contract";
const title = "</TITLE><script>run()</script> & \u2028";
const payload: Application = {
  format: "workanything.app.v1",
  mode: "web",
  title,
  panels: [
    {
      key: "original",
      title: "Intro",
      data: { type: "text", body: "</ScRiPt><img src=x> & 🫐" },
      source: "a".repeat(64),
    },
  ],
};
describe("self-contained applications", () => {
  it("keeps user content and third party notices outside the one executable script", () => {
    const page = html(
      payload,
      "main()",
      "</script>",
      "body{}",
      "12345678-1234-4234-8234-00000abc1234",
    );
    expect(page.match(/<script(?:\s|>)/gi)).toHaveLength(3);
    expect(page.match(/<\/script>/gi)).toHaveLength(3);
    expect(page).not.toContain("<img");
    expect(page).toContain("connect-src 'none'");
    expect(page).toContain(
      "script-src 'nonce-12345678-1234-4234-8234-00000abc1234'",
    );
    expect(page).toContain(
      '<script nonce="12345678-1234-4234-8234-00000abc1234">main()</script>',
    );
    expect(JSON.parse(page.match(/id="wa-source">([^<]*)</)![1])).toEqual(
      payload,
    );
    expect(JSON.parse(page.match(/id="wa-licenses">([^<]*)</)![1])).toBe(
      "</script>",
    );
    expect(() => html(payload, "</scRIPt >", "", "")).toThrow("경계");
    expect(() => html(payload, "", "", "</style>")).toThrow("경계");
  });
  it("rejects extra commands, paths, empty or negative rows and missing source hashes", () => {
    const row = { row: 1, column: 0, before: "a", after: "b" };
    const proposal = {
      format: "workanything.cell-changes.v1",
      key: "table",
      source: "a".repeat(64),
      changes: [row],
    };
    expect(changes.parse(proposal)).toEqual(proposal);
    for (const item of [
      { ...proposal, changes: [] },
      { ...proposal, source: "" },
      { ...proposal, script: "x" },
      { ...proposal, changes: [{ ...row, path: "data" }] },
      { ...proposal, changes: [{ ...row, row: -1 }] },
    ])
      expect(changes.safeParse(item).success).toBe(false);
  });
});
