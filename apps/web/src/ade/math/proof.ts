import { z } from "zod";
import {
  canonical,
  sha256,
  ade,
  assertExecution,
  record,
  commit,
} from "../model";
import { archive, unpack, type Archive } from "../assets";
import { channels } from "../channels/session";
import { versions, referenceIndex, fingerprint, projection } from "../versions";
import type { CanvasObject, DocumentSession } from "../../document";
import type { SurfaceProps } from "../types";
import type { Calculator } from "./experiments";
export const tactics = {
  grind: "grind",
  omega: "omega",
  simp: "simp",
  rfl: "rfl",
  sorry: "sorry · 미완성",
};
export const leanStatuses = {
  proved: "증명됨",
  incomplete: "미완성",
  failed: "실패",
};
export const proposition = z
  .string()
  .min(1)
  .max(500)
  .regex(/^[0-9x +*^()=<>≤≥≠∧∨-]+$/u)
  .refine(
    (v) =>
      new TextEncoder().encode(v).length <= 500 &&
      !/--|\d{19}/.test(v) &&
      /[=<>≤≥≠]/.test(v),
  );
export const proofSettings = z.object({
  claim: proposition.nullish(),
  tactic: z.enum(["grind", "omega", "simp", "rfl", "sorry"]).default("grind"),
  domain: z.enum(["Int", "Nat"]).default("Int"),
});
export const proofRequest = proofSettings
  .extend({
    claim: proposition,
    namespace: z.literal("workanything.lean.v1"),
    id: z.string().uuid(),
  })
  .strict();
export type ProofRequest = z.infer<typeof proofRequest>;
export function claimFor(p: Pick<Calculator, "a" | "b" | "c" | "formula">) {
  const { a, b, c } = p;
  if (
    ![a, b, c].every(Number.isSafeInteger) ||
    p.formula.replace(/\s+/g, "") !== "a*x^2+b*x+c"
  )
    return;
  const n = (value: number) => (value < 0 ? "(" + value + ")" : String(value));
  return (
    n(a) +
    "*x^2 + " +
    n(b) +
    "*x + " +
    n(c) +
    " = x*(" +
    n(a) +
    "*x + " +
    n(b) +
    ") + " +
    n(c)
  );
}
export function proofSource(input: ProofRequest) {
  return (
    "theorem wa_claim (x : " +
    input.domain +
    ") : " +
    input.claim +
    " := by\n  " +
    input.tactic +
    "\n#print axioms wa_claim\n"
  );
}
const diagnostics = z
  .object({
    namespace: z.literal("workanything.lean.result.v1"),
    input: proofRequest,
    version: z.string().max(600).startsWith("Lean (version 4."),
    flags: z.tuple([
      z.literal("--stdin"),
      z.literal("--json"),
      z.literal("-j1"),
      z.literal("-M512"),
      z.literal("-T500000"),
    ]),
    duration: z.number().int().nonnegative().max(65000),
    source: z.string().max(1200),
    sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.enum(["proved", "failed", "incomplete"]),
    messages: z
      .array(
        z.object({
          data: z.string().max(500000),
          kind: z.string().max(150).nullable(),
          severity: z.enum(["error", "warning", "information", "trace"]),
          pos: z
            .object({ line: z.number().int(), column: z.number().int() })
            .nullable(),
        }),
      )
      .min(1)
      .max(1000),
  })
  .strict();
export type Diagnostics = z.infer<typeof diagnostics>;
export async function checkReport(raw: unknown, expected?: ProofRequest) {
  const value = raw as { ok?: boolean; result?: unknown };
  const parsed = diagnostics.safeParse(value?.ok === true ? value.result : raw);
  if (!parsed.success)
    throw Error(
      "Lean 4의 결과 형식이 다릅니다. wa ade prove로 검사한 파일을 선택하세요.",
    );
  const d = parsed.data;
  if (expected && canonical(d.input) !== canonical(expected))
    throw Error("이 명제의 검사 요청과 일치하지 않습니다.");
  if (
    d.source !== proofSource(d.input) ||
    d.sourceHash !== (await sha256(d.source))
  )
    throw Error("검사한 정리의 원문과 해시가 일치하지 않습니다.");
  const errors = d.messages.some((m) => m.severity === "error");
  const sorry =
    d.input.tactic === "sorry" ||
    d.messages.some((m) => m.kind === "hasSorry" || m.data.includes("sorryAx"));
  const axioms = d.messages.some(
    (m) =>
      m.severity === "information" &&
      /^'wa_claim' (?:depends on axioms:|does not depend on any axioms)/.test(
        m.data,
      ),
  );
  if (
    (errors && d.status !== "failed") ||
    (!errors &&
      d.status !== "failed" &&
      d.status !== (sorry || !axioms ? "incomplete" : "proved"))
  )
    throw Error("Lean 진단과 증명 상태가 일치하지 않습니다.");
  return d;
}
export async function readProof(
  session: DocumentSession,
  item: CanvasObject,
  signal?: AbortSignal,
) {
  const meta = ade(item);
  if (meta?.kind !== "lean-check") throw Error("증명 검사 기록이 필요합니다.");
  const report = await checkReport(
    await unpack(session, meta.payload as Archive, signal),
  );
  if (
    report.input.id !== meta.requestId ||
    report.sourceHash !== meta.sourceHash ||
    report.status !== meta.status ||
    report.input.claim !== meta.claim
  )
    throw Error("검사 기록이 변경되었습니다.");
  return report;
}

export function proofContext(
  { session, object }: SurfaceProps,
  input: ProofRequest,
) {
  const actor = session.auth.user.id;
  const source = assertExecution(session, object.id);
  if (fingerprint(source) !== fingerprint(object))
    throw Error("변경된 조건을 다시 확인하세요.");
  const graph = channels(session),
    index = referenceIndex(session.snapshot().objects);
  const refs = [source];
  for (const line of graph
    .list()
    .filter(
      (w) => w.target === source.id && ["a", "b", "c"].includes(w.input),
    )) {
    const peer = index.get(line.source),
      wire = index.get(line.id);
    if (!peer || !wire || !graph.read(source.id).inputs[line.input]?.packet)
      throw Error("입력 연결을 확인하세요.");
    refs.push(peer, wire);
  }
  const start = canonical(graph.read(source.id).inputs);
  const key = refs.map((r) => [r.id, fingerprint(r)]);
  function check() {
    assertExecution(session, object.id);
    const current = referenceIndex(session.snapshot().objects);
    if (
      actor !== session.auth.user.id ||
      canonical(graph.read(source.id).inputs) !== start ||
      key.some(
        ([id, before]) =>
          !current.has(id) || fingerprint(current.get(id)!) !== before,
      )
    )
      throw Error("검사 도중 조건이 변경되었습니다. 다시 요청하세요.");
    if (
      [...current.values()].some(
        (o) => ade(o)?.kind === "lean-check" && ade(o)?.requestId === input.id,
      )
    )
      throw Error("이미 받은 검사 결과입니다.");
  }
  return { input, refs, check };
}
export async function saveProof(
  props: SurfaceProps,
  job: ReturnType<typeof proofContext>,
  raw: unknown,
  origin: "device" | "file",
  signal: AbortSignal,
) {
  const { session, object, projectId } = props;
  const result = await checkReport(raw, job.input);
  signal.throwIfAborted();
  job.check();
  const sourceVersions = await versions(job.refs);
  sourceVersions[0] = {
    ...sourceVersions[0],
    projection: "lean",
    hash: await sha256(projection(object, "lean")),
  };
  const payload = await archive(session, object.id, projectId, result);
  signal.throwIfAborted();
  job.check();
  const items = record(
    session,
    object,
    "Lean 4 · " + leanStatuses[result.status],
    result.input.domain + " · " + result.input.claim,
    {
      kind: "lean-check",
      inHistory: true,
      origin,
      actor: session.auth.user.id,
      requestId: job.input.id,
      status: result.status,
      sourceHash: result.sourceHash,
      claim: result.input.claim,
      domain: result.input.domain,
      tactic: result.input.tactic,
      sourceVersions,
      payload,
      version: result.version,
    },
    job.refs.filter((o) => o.kind !== "connector"),
  );
  commit(session, items);
  return items[0];
}
