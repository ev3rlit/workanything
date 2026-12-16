import { z } from "zod";
import type { DocumentSession, CanvasObject } from "../../document";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  errorText,
  record,
  sha256,
} from "../model";
import { versions, referenceIndex, fingerprint } from "../versions";
import { archive, unpack, type Archive } from "../assets";
import { channels } from "../channels/session";
import { calculatorSettings } from "../channels/contracts";
import { buildEntry, isolated } from "../compute";
import {
  codeSchema,
  counterexample,
  counterSchema,
  fmt,
  gridSchema,
  matrix,
  modes,
  plot,
  probability,
  probabilitySchema,
  sweep,
  sweepSchema,
  triangle,
  triangleStats,
  vars,
  type Calculator,
} from "./experiments";
import type { algebra } from "./algebra";

const algorithm = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("plot"),
    x: z.array(z.number()).min(1).max(2048).optional(),
  }),
  z.object({ method: z.literal("algebra") }),
  z.object({ method: z.literal("probability"), options: probabilitySchema }),
  z.object({ method: z.literal("sweep"), options: sweepSchema }),
  z.object({ method: z.literal("counter"), options: counterSchema }),
  z.object({ method: z.literal("geometry"), points: triangle }),
  z.object({ method: z.literal("matrix"), rows: gridSchema }),
  z.object({
    method: z.literal("notebook"),
    cells: codeSchema,
    at: z.number(),
  }),
]);
export const recipe = z.object({
  schema: z.literal(1),
  p: calculatorSettings,
  action: algorithm,
});
export type Statement = z.infer<typeof recipe>;
export type Study = Statement["action"];
export type StudyResult = {
  status: "passed" | "failed" | "observed" | "incomplete";
  summary: string;
  output: unknown;
  measurements?: Record<string, number | number[]>;
};

const cellPrelude =
  "function main(inputs: {a:number;b:number;c:number;x:number;previous:number}): number {\n";
export async function perform(
  { p, action }: Statement,
  signal: AbortSignal,
  onProgress?: (value: number) => void,
): Promise<StudyResult> {
  signal.throwIfAborted();
  switch (action.method) {
    case "plot": {
      const out = plot(p, action.x);
      return {
        status: "observed",
        summary:
          "표본 " + out.x.length + " · " + fmt(out.min) + " … " + fmt(out.max),
        output: out,
        measurements: { y: out.y },
      };
    }
    case "probability": {
      const r = probability(action.options);
      return {
        status: "observed",
        summary:
          fmt(r.estimate * 100) + "% · 이론 " + fmt(r.expected * 100) + "%",
        output: r,
        measurements: { frequency: r.buckets, probability: r.estimate },
      };
    }
    case "sweep": {
      const results = sweep(p, action.options);
      return {
        status: "observed",
        summary: action.options.key + " · " + results.length + "개 조건",
        output: results,
        measurements: { observed: results.map((row) => row.observed) },
      };
    }
    case "geometry": {
      const r = triangleStats(action.points);
      return {
        status: "observed",
        summary: "넓이 " + fmt(r.area),
        output: r,
        measurements: { area: r.area, perimeter: r.perimeter },
      };
    }
    case "matrix": {
      const output = matrix(action.rows);
      return {
        status: "observed",
        summary:
          output.determinant === null
            ? "전치행렬"
            : "행렬식 " + fmt(output.determinant),
        output,
      };
    }
    case "algebra": {
      const r = await isolated<ReturnType<typeof algebra>>(
        new Worker(new URL("./algebra.worker.ts", import.meta.url), {
          type: "module",
        }),
        p,
        signal,
        8000,
      );
      const valid = r.residual === "0" && r.worst < 1e-5;
      return {
        status: valid ? "passed" : r.worst >= 1e-5 ? "failed" : "incomplete",
        summary:
          "미분 근사 오차 " +
          fmt(r.worst) +
          " · 적분 잔차 " +
          (r.residual ?? "미해결"),
        output: r,
        measurements: { relativeError: r.worst },
      };
    }
    case "counter": {
      const output = counterexample(p, action.options);
      return {
        status: output.status === "passed" ? "observed" : "failed",
        summary: output.message,
        output,
      };
    }
    case "notebook": {
      const values: {
        id: string;
        value: number;
        sourceHash: string;
        artifactHash: string;
        version: string;
      }[] = [];
      let previous = 0;
      for (const cell of action.cells) {
        signal.throwIfAborted();
        try {
          const { value, sourceHash, artifactHash, version } = await buildEntry(
            cellPrelude + cell.code + "\n}",
            { ...vars(p), x: action.at, previous },
            signal,
          );
          if (typeof value !== "number" || !Number.isFinite(value))
            throw Error("유한한 숫자를 반환하세요.");
          values.push({
            id: cell.id,
            value,
            sourceHash,
            artifactHash,
            version,
          });
          previous = value;
          onProgress?.(values.length / action.cells.length);
        } catch (error) {
          signal.throwIfAborted();
          return {
            status: "failed",
            summary:
              "셀 " +
              (values.length + 1) +
              " · " +
              errorText(error).slice(0, 500),
            output: { values, failed: cell.id },
          };
        }
      }
      return {
        status: "observed",
        summary: "셀 " + values.length + " · " + fmt(previous),
        output: { values },
        measurements: { cells: values.map((v) => v.value) },
      };
    }
  }
}
export type Experiment = {
  statement: Statement;
  result: StudyResult;
  hash: string;
  actor: string;
  started: number;
  duration: number;
  environment: string;
};
export async function readExperiment(
  session: DocumentSession,
  origin: CanvasObject,
  signal?: AbortSignal,
): Promise<Experiment> {
  const input = (await unpack(
    session,
    ade(origin)?.payload as Archive,
    signal,
  )) as Experiment;
  if (
    !input?.statement ||
    !input.result ||
    input.hash !== (await sha256(canonical(input.result)))
  )
    throw Error("검산할 기록이 잘못되었습니다.");
  return { ...input, statement: recipe.parse(input.statement) };
}
export async function experiment(
  session: DocumentSession,
  object: CanvasObject,
  project: string | undefined,
  statement: Statement,
  signal: AbortSignal,
  progress?: (n: number) => void,
  repeat?: CanvasObject,
) {
  const actor = session.auth.user.id;
  const source = assertExecution(session, object.id);
  const graph = channels(session);
  const live = referenceIndex(session.snapshot().objects);
  const original = repeat ? live.get(repeat.id) : undefined;
  if (
    repeat &&
    (!original ||
      canonical(ade(original)) !== canonical(ade(repeat)) ||
      ade(repeat)?.kind !== "research-experiment")
  )
    throw Error("이전 실험을 다시 선택하세요.");
  if (!repeat && fingerprint(source) !== fingerprint(object))
    throw Error("원본 조건이 변경되었습니다.");
  const refs: CanvasObject[] = original ? [original] : [source];
  if (!repeat) {
    for (const w of graph.list().filter((w) => w.target === source.id)) {
      const input = live.get(w.source),
        line = live.get(w.id);
      if (!input || !line || !graph.read(source.id).inputs[w.input]?.packet)
        throw Error("입력 연결을 확인하세요.");
      refs.push(input, line);
    }
  }
  const before = canonical(graph.read(object.id).inputs);
  function fresh() {
    signal.throwIfAborted();
    assertExecution(session, source.id);
    const index = referenceIndex(session.snapshot().objects);
    if (
      session.auth.user.id !== actor ||
      refs.some(
        (o) =>
          !index.has(o.id) || fingerprint(index.get(o.id)!) !== fingerprint(o),
      ) ||
      (!repeat && before !== canonical(graph.read(object.id).inputs))
    )
      throw Error("실험 도중 조건이 변경되었습니다. 다시 실행하세요.");
  }
  const versionsUsed = await versions(refs);
  const input = recipe.parse(statement);
  const previous = original
    ? await readExperiment(session, original, signal)
    : undefined;
  if (previous && canonical(input) !== canonical(previous.statement))
    throw Error("검토한 입력 조건이 달라졌습니다.");
  fresh();
  const started = Date.now();
  let result: StudyResult;
  try {
    result = await perform(input, signal, progress);
  } catch (e) {
    signal.throwIfAborted();
    result = {
      status: "failed",
      summary: errorText(e).slice(0, 500),
      output: null,
    };
  }
  const duration = Date.now() - started;
  const hash = await sha256(canonical(result));
  const details: Experiment = {
    statement: input,
    result,
    hash,
    actor,
    started,
    duration,
    environment: navigator.userAgent,
  };
  fresh();
  const payload = await archive(session, source.id, project, details);
  fresh();
  const matched = previous ? previous.hash === hash : undefined;
  const created = record(
    session,
    source,
    modes[input.action.method],
    result.summary,
    {
      kind: "research-experiment",
      method: input.action.method,
      actor,
      started,
      duration,
      inHistory: true,
      status: result.status,
      sourceVersions: versionsUsed,
      payload,
      resultHash: hash,
      ...(result.measurements ? { measurements: result.measurements } : {}),
      ...(repeat ? { reproduces: repeat.id, matched } : {}),
    },
    refs.filter((o) => o.kind !== "connector"),
  );
  commit(session, created);
  return { item: created[0], details, matched };
}
