import { z } from "zod";
import type { CanvasObject, DocumentSession } from "../../document";
import { isolated } from "../compute";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  record,
  writable,
} from "../model";
import { prepareStats, sourceFor, versionOf, type Build } from "./binding";
import {
  balanceSchema,
  settingsSchema,
  sides,
  stats,
  type Balance,
} from "./garden";
import { botReplay, playback, rulesVersion } from "./replay";
import {
  compareToTarget,
  trialSchema,
  trialSeed,
  type Result,
  type Trial,
} from "./trials";

const cell = z.strictObject({
  row: z.string(),
  column: z.string(),
  raw: z.string(),
});
const row = z.strictObject({ hp: cell, atk: cell, def: cell, speed: cell });
const binding = z.strictObject({
  cells: z.strictObject({ keeper: row, echo: row }),
  balance: balanceSchema,
  id: z.string(),
});
const number = z.number().nonnegative(),
  integer = number.int();
const result = z.strictObject({
  version: z.literal(rulesVersion),
  settings: settingsSchema,
  n: trialSchema.shape.n,
  outcomes: z.strictObject({ won: integer, lost: integer, timeout: integer }),
  hp: z.array(integer).length(10),
  seconds: z.array(integer).length(12),
  failures: z
    .array(
      z.strictObject({
        index: integer,
        seed: integer,
        tick: integer,
        reason: z.enum(["lost", "timeout"]),
        hp: integer,
        remaining: integer,
      }),
    )
    .max(16),
  signature: integer,
  meanSeconds: number,
  meanHp: number,
  minHp: number,
  maxHp: number,
  medianSeconds: number,
  p95Seconds: number,
  rate: number.max(1),
  low: number.max(1),
  high: number.max(1),
});
export const variantSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  balance: balanceSchema,
});
export type Variant = z.infer<typeof variantSchema>;
const experimentSchema = z.strictObject({
  gameId: z.string(),
  binding,
  entryId: z.string(),
  source: z.string(),
  sourceVersion: z.string(),
  compiler: z.strictObject({
    version: z.string(),
    sourceHash: z.string(),
    artifactHash: z.string(),
  }),
  arms: z
    .array(
      z.strictObject({
        label: z.string(),
        result,
        ms: number,
        started: number,
      }),
    )
    .min(1)
    .max(6),
  lower: number.max(1),
  upper: number.max(1),
  at: number,
  actor: z.string(),
  mode: z.literal("nearest-light/1"),
});
export type Experiment = z.infer<typeof experimentSchema>;

export function experiment(input: unknown) {
  const value = experimentSchema.parse(input);
  const control = value.arms[0].result;
  if (
    value.lower > value.upper ||
    canonical(value.binding.balance) !== canonical(control.settings.balance)
  )
    throw Error("기준 버전 불일치");
  for (const arm of value.arms) {
    const res = arm.result;
    compareToTarget(res);
    if (
      res.n !== control.n ||
      canonical({ ...res.settings, balance: null }) !==
        canonical({ ...control.settings, balance: null })
    )
      throw Error("시드 또는 실험 조건이 다릅니다.");
    if (
      res.failures.some(
        (f) =>
          f.index >= res.n || trialSeed(res.settings.seed, f.index) !== f.seed,
      )
    )
      throw Error("실패 시드 불일치");
  }
  return value;
}
export function changes(base: Balance, next: Balance) {
  return sides.flatMap((side) =>
    stats
      .filter((field) => base[side][field] !== next[side][field])
      .map((field) => ({ side, field, value: next[side][field] })),
  );
}
export function variants(base: Balance): Variant[] {
  const { hp, atk, def, speed } = base.keeper;
  return [
    {
      label: "A · 여유 체력",
      balance: {
        ...base,
        keeper: { ...base.keeper, hp: hp > 4970 ? hp - 30 : hp + 30 },
      },
    },
    {
      label: "B · 방어",
      balance: {
        ...base,
        keeper: { ...base.keeper, def: def > 395 ? def - 5 : def + 5 },
      },
    },
    {
      label: "C · 빠른 돌파",
      balance: {
        ...base,
        keeper: {
          ...base.keeper,
          atk: atk > 496 ? atk - 4 : atk + 4,
          speed: speed > 7.8 ? speed - 0.2 : Number((speed + 0.2).toFixed(3)),
        },
      },
    },
  ];
}
export async function runTrial(
  request: Trial,
  signal: AbortSignal,
  progress?: (count: number) => void,
) {
  const input = trialSchema.parse(request);
  return isolated<Result>(
    new Worker(new URL("./trials.worker.ts", import.meta.url), {
      type: "module",
    }),
    input,
    signal,
    180_000,
    progress,
  );
}
export async function runArms(
  input: Build["settings"],
  n: number,
  plans: Variant[],
  signal: AbortSignal,
  progress: (i: number, value: number) => void,
) {
  const versions = z.array(variantSchema).max(5).parse(plans);
  const conditions = [
    { label: "기준", balance: input.balance },
    ...versions,
  ].map((v) => ({
    label: v.label,
    settings: settingsSchema.parse({ ...input, balance: v.balance }),
  }));
  // A separate worker, private structured clone and independent RNG for each arm.
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    return await Promise.all(
      conditions.map(async ({ label, settings }, i) => {
        const started = Date.now(),
          begin = performance.now();
        const result = await runTrial({ settings, n }, abort.signal, (value) =>
          progress(i, value),
        );
        return { label, result, ms: performance.now() - begin, started };
      }),
    );
  } finally {
    cancel();
    signal.removeEventListener("abort", cancel);
  }
}
export function failureTape(result: Result, index: number) {
  const fail = result.failures[index];
  if (!fail || fail.seed !== trialSeed(result.settings.seed, fail.index))
    throw Error("실패 시드 오류");
  const tape = botReplay({ ...result.settings, seed: fail.seed });
  const last = playback(tape).frames.at(-1)!.state;
  if (
    last.tick !== fail.tick ||
    last.keeper.hp !== fail.hp ||
    last.echo.hp !== fail.remaining ||
    last.outcome !== fail.reason
  )
    throw Error("실패를 같은 조건에서 재현하지 못했습니다.");
  return tape;
}
export function summary(exp: Experiment) {
  return exp.arms
    .map(
      ({ label, result: r }) =>
        label +
        " · " +
        r.outcomes.won +
        "/" +
        r.n +
        " · " +
        (100 * r.rate).toFixed(2) +
        "% · " +
        r.meanSeconds.toFixed(2) +
        " s",
    )
    .join("\n");
}
export async function adopt(
  session: DocumentSession,
  item: CanvasObject,
  index: number,
  fields: string[],
  reason: string,
  signal: AbortSignal,
) {
  const recordNow = writable(session, item.id);
  if (
    canonical(ade(recordNow)?.experiment) !== canonical(ade(item)?.experiment)
  )
    throw Error("실험 기록이 변경되었습니다.");
  const exp = experiment(ade(item)?.experiment);
  const game = assertExecution(session, exp.gameId);
  const source = sourceFor(session.snapshot().objects, game);
  if (
    source.table.id !== exp.binding.id ||
    source.source !== exp.source ||
    source.entry?.id !== (exp.entryId || undefined)
  )
    throw Error("프로젝트 연결 또는 코드가 바뀌었습니다.");
  const baseline = exp.arms[0].result.settings;
  if (
    source.seed !== baseline.seed ||
    canonical(source.design) !== canonical(baseline.design) ||
    canonical({ ...baseline.rules, ...source.overrides }) !==
      canonical(baseline.rules)
  )
    throw Error("시드, 설계 또는 규칙이 바뀌었습니다. 다시 실행하세요.");
  const selected = exp.arms[index];
  if (!selected || !index || !reason.trim() || reason.length > 1000)
    throw Error("선택한 변경과 채택 이유를 확인하세요.");
  const picked = changes(
    exp.binding.balance,
    selected.result.settings.balance,
  ).filter((c) => fields.includes(c.side + "." + c.field));
  if (!picked.length || picked.length !== new Set(fields).size)
    throw Error("반영할 값이 없습니다.");
  prepareStats(session, exp.binding, picked);
  const before = source.binding.balance;
  const after = structuredClone(before);
  for (const c of picked) after[c.side][c.field] = c.value;
  balanceSchema.parse(after);
  // Re-evaluate the exact merged balance. A partial adoption must not inherit
  // the published statistics for the entire candidate.
  const measured = await runTrial(
    { n: selected.result.n, settings: { ...baseline, balance: after } },
    signal,
  );
  if (signal.aborted) throw new DOMException("중단했습니다.", "AbortError");
  const latest = sourceFor(
    session.snapshot().objects,
    assertExecution(session, exp.gameId),
  );
  if (
    versionOf(source) !== versionOf(latest) ||
    canonical(ade(writable(session, item.id))?.experiment) !==
      canonical(ade(item)?.experiment)
  )
    throw Error("재측정 도중 원본이 바뀌었습니다.");
  const apply = prepareStats(session, exp.binding, picked);
  const saved = record(
    session,
    item,
    "채택 · " + selected.label,
    reason.trim(),
    {
      kind: "adoption",
      before,
      after,
      fields,
      experimentId: recordNow.id,
      arm: index,
      actor: session.auth.user.id,
      originalId: source.table.id,
      control: exp.binding,
      signature: selected.result.signature,
      measured,
    },
    [source.table, game],
  );
  commit(session, saved, apply);
}
export function restoreStats(session: DocumentSession, item: CanvasObject) {
  const receipt = ade(writable(session, item.id));
  if (
    receipt?.kind !== "adoption" ||
    receipt.actor !== session.auth.user.id ||
    canonical(ade(item)) !== canonical(receipt)
  )
    throw Error("본인의 채택 기록만 복원할 수 있습니다.");
  const target = writable(session, String(receipt.originalId));
  const before = balanceSchema.parse(receipt.before),
    after = balanceSchema.parse(receipt.after);
  const expected = binding.parse(receipt.control);
  if (expected.id !== target.id) throw Error("복원할 표 연결을 확인하세요.");
  const revert = changes(after, before);
  for (const c of revert)
    expected.cells[c.side][c.field].raw = String(after[c.side][c.field]);
  const apply = prepareStats(session, expected, revert);
  commit(
    session,
    record(
      session,
      item,
      "밸런스 복원",
      revert.map((c) => c.side + "." + c.field + " → " + c.value).join("\n"),
      { actor: session.auth.user.id, originalId: target.id },
      [target],
    ),
    apply,
  );
}
