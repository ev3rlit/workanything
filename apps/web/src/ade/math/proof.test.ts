import { describe, it, expect } from "vitest";
import {
  claimFor,
  proofSource,
  checkReport,
  proposition,
  type ProofRequest,
} from "./proof";
import { sha256 } from "../model";
describe("formal arithmetic reports", () => {
  const input: ProofRequest = {
    id: crypto.randomUUID(),
    domain: "Int",
    claim: "x^2=x*x",
    tactic: "grind",
    namespace: "workanything.lean.v1",
  };
  const source = proofSource(input);
  async function packet() {
    return {
      input,
      source,
      sourceHash: await sha256(source),
      duration: 21,
      version: "Lean (version 4.36.0)",
      namespace: "workanything.lean.result.v1",
      flags: ["--stdin", "--json", "-j1", "-M512", "-T500000"],
      status: "proved",
      messages: [
        {
          pos: { line: 3, column: 1 },
          data: "'wa_claim' depends on axioms: [propext]",
          severity: "information",
          kind: "printAxioms",
        },
      ],
    };
  }
  it("keeps a numeric approximation separate from an integer claim", () => {
    const p = { formula: "a*x^2 + b*x + c", a: 3, b: -2, c: 1 };
    expect(claimFor(p)).toBe("3*x^2 + (-2)*x + 1 = x*(3*x + (-2)) + 1");
    expect(claimFor({ ...p, a: 2.5 })).toBeUndefined();
    expect(claimFor({ ...p, formula: "sin(x)" })).toBeUndefined();
    for (const bad of [
      "x=x\n#eval 2",
      "x = (by sorry)",
      "x=12 --",
      "0".repeat(22) + "=x",
    ])
      expect(proposition.safeParse(bad).success).toBe(false);
  });
  it("binds reports to the exact request, theorem, diagnostics and hash", async () => {
    const p = await packet();
    await expect(
      checkReport({ ok: true, result: p }, input),
    ).resolves.toMatchObject({ status: "proved" });
    await expect(
      checkReport(p, { ...input, id: crypto.randomUUID() }),
    ).rejects.toThrow(/요청/);
    await expect(checkReport({ ...p, source: source + "x" })).rejects.toThrow(
      /원문/,
    );
    p.messages[0].data = "'wa_claim' depends on axioms: [sorryAx]";
    await expect(checkReport(p)).rejects.toThrow(/진단/);
    await expect(
      checkReport({ ...p, status: "incomplete" }),
    ).resolves.toBeTruthy();
    p.messages[0].severity = "error";
    await expect(checkReport({ ...p, status: "incomplete" })).rejects.toThrow(
      /진단/,
    );
  });
});
