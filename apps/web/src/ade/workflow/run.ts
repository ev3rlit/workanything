import { z } from "zod";
import type { CanvasObject } from "../../document";
import { candidates, literal } from "../agent/context";
import { runs } from "../agent/run";
import { referenceIndex } from "../access";
import { ade, canonical, checkSize, errorText, sha256 } from "../model";
import { concepts } from "../game/concepts";
import { defaultDesign, designSchema, type Design } from "../game/garden";
import { buildEntry } from "../compute";
import {
  activeLink,
  order,
  passesInput,
  type Vertex,
  type Program,
  type Options,
} from "./graph";
import { published, statistics, values, sheetCsv, type Sheet } from "./data";

export type Datum =
  | { kind: "text"; text: string }
  | { kind: "sheet"; sheet: Sheet }
  | { kind: "series" | "plot"; numbers: number[] }
  | { kind: "concept"; index: number }
  | { kind: "model" | "view"; design: Design }
  | { kind: "report"; text: string }
  | { kind: "verification"; passed: boolean; text: string }
  | { kind: "file"; text: string; format: "md" | "csv" | "json" }
  | { kind: "group"; items: Datum[] };
export type PublicInput = { sourceId: string; digest: string; value: Datum };
export type Reviewed = {
  program: Program;
  inputs: Record<string, PublicInput>;
  approvals: Record<
    string,
    {
      id: string;
      runId: string;
      text: string;
      digest: string;
      sourceId: string;
    }
  >;
  hash: string;
};
export type Progress = {
  id: string;
  state: "passed" | "failed" | "cancelled" | "skipped" | "pending";
  label: string;
  ms: number;
  message: string;
  digest?: string;
};
export type WorkflowResult = {
  status: Progress["state"];
  steps: Progress[];
  output?: Datum;
};
export function content(value: Datum): string {
  if ("text" in value) return value.text;
  if (value.kind === "sheet") return sheetCsv(value.sheet);
  if (value.kind === "group") return value.items.map(content).join("\n\n");
  return canonical(value);
}
function sourceValue(item: CanvasObject): Datum {
  if (item.kind === "table" || item.kind === "database")
    return { kind: "sheet", sheet: published(item) };
  const data = ade(item);
  if (
    data?.tool === "art" &&
    Number.isInteger(data.concept) &&
    concepts[Number(data.concept)]
  )
    return { kind: "concept", index: Number(data.concept) };
  if (data?.tool === "model")
    return { kind: "model", design: designSchema.parse(data.design) };
  return { kind: "text", text: literal(item) };
}
// No credential, database connection, script engine or private review metadata
// is present in a compiled plan. Only reviewed values become run inputs.
export async function reviewerInput(
  program: Program,
  step: string,
  objects: CanvasObject[],
  canvas: string,
  replacements: Record<string, string> = {},
) {
  const incoming = program.wires.find((w) => w.to === step && passesInput(w));
  if (!incoming) throw Error("에이전트 입력을 연결하세요.");
  const staged = { ...program, root: incoming.from };
  const steps = order(staged);
  if (
    !steps.every((o) =>
      ["source", "formula", "analyze", "plot", "report", "collect"].includes(
        o.op,
      ),
    )
  )
    throw Error("전달할 입력에는 원본과 데이터 처리 단계만 연결하세요.");
  const used = new Set(steps.map((o) => o.id));
  const prefix = {
    ...staged,
    nodes: steps,
    wires: staged.wires.filter(
      (w) => used.has(w.from) && used.has(w.to) && activeLink(w),
    ),
  };
  const reviewed = await review(prefix, objects, canvas, replacements);
  const result = await runFlow(reviewed, new AbortController().signal);
  if (result.status !== "passed" || !result.output)
    throw Error(
      result.steps.find((s) => s.state === "failed")?.message ??
        "중간 결과를 생성하지 못했습니다.",
    );
  const text = content(result.output);
  return {
    text,
    hash: reviewed.hash,
    digest: await sha256(text),
    sources: Object.values(reviewed.inputs),
  };
}
export async function review(
  program: Program,
  objects: CanvasObject[],
  canvas: string,
  replacements: Record<string, string> = {},
): Promise<Reviewed> {
  const available = new Map(
    candidates([{ canvas, objects }], {
      scope: "canvas",
      canvas,
      anchors: [],
      direction: "both",
      depth: 1,
    })
      .filter((c) => c.available)
      .map((c) => [c.object.id, c.object]),
  );
  const inputs: Reviewed["inputs"] = Object.create(null),
    approvals: Reviewed["approvals"] = Object.create(null);
  for (const vertex of order(program)) {
    if (vertex.op === "source") {
      const source = available.get(
        Object.hasOwn(replacements, vertex.id)
          ? replacements[vertex.id]
          : vertex.id,
      );
      if (!source)
        throw Error("명시적으로 공유된 입력이 필요합니다 · " + vertex.label);
      inputs[vertex.id] = {
        sourceId: source.id,
        digest: await sha256(literal(source)),
        value: sourceValue(source),
      };
    }
    if (vertex.op === "agent") {
      const approved = available.get(vertex.params.responseId),
        record = ade(approved);
      const agent = referenceIndex(objects).get(String(record?.sourceId));
      const run = runs(ade(agent))[String(record?.runId)];
      const key = program.wires.find(
        (w) => w.to === vertex.id && passesInput(w),
      )!.from;
      let source: { sourceId: string; digest: string } | undefined =
        inputs[key];
      if (
        !approved ||
        !run ||
        !agent ||
        run.agent !== agent.id ||
        run.canvas !== canvas ||
        run.output !== approved.id ||
        run.state !== "complete"
      )
        throw Error("연결한 에이전트의 완료된 응답을 선택하세요.");
      const digest = await sha256(approved.text);
      if (run.outputHash && run.outputHash !== digest)
        throw Error("수신한 분석이 변경되었습니다. 새 응답을 연결하세요.");
      if (!source) {
        const projected = await reviewerInput(
          program,
          vertex.id,
          objects,
          canvas,
          replacements,
        );
        const found = run.inputs.find((i) => {
          if (i.canvas !== canvas || i.digest !== projected.digest)
            return false;
          const input = available.get(i.id);
          return (
            ade(input)?.kind === "agent-input" &&
            ade(input)?.inputHash === projected.hash &&
            input?.text === projected.text
          );
        });
        if (found) source = { sourceId: found.id, digest: projected.digest };
      }
      if (
        !source ||
        !run.inputs.some(
          (i) =>
            i.canvas === canvas &&
            i.id === source!.sourceId &&
            i.digest === source!.digest,
        )
      )
        throw Error("같은 원본 버전을 검토한 에이전트 응답이 필요합니다.");
      approvals[vertex.id] = {
        id: approved.id,
        runId: run.id,
        text: approved.text,
        digest,
        sourceId: source.sourceId,
      };
    }
  }
  const content = { program, inputs, approvals };
  checkSize(content);
  return { ...content, hash: await sha256(canonical(content)) };
}
function numbers(input: Datum, params: Options) {
  if (input.kind === "sheet") return values(input.sheet, params.column);
  if ("numbers" in input) return input.numbers;
  throw Error("숫자 열 또는 수열 입력이 필요합니다.");
}
export async function calculate(
  node: Vertex,
  data: Datum[],
  plan: Reviewed,
  signal: AbortSignal,
): Promise<Datum> {
  const { params: p } = node;
  const first = data[0];
  switch (node.op) {
    case "source":
      return plan.inputs[node.id].value;
    case "formula": {
      const math = await import("../math/expression");
      return {
        kind: "series",
        numbers: math.series(p.formula, numbers(first, p)),
      };
    }
    case "plot":
      return { kind: "plot", numbers: numbers(first, p) };
    case "sculpt": {
      if (first.kind !== "concept")
        throw Error("루미의 컨셉 시안을 선택하세요.");
      return {
        kind: "model",
        design: { ...defaultDesign, concept: first.index },
      };
    }
    case "view": {
      if (first.kind !== "model") throw Error("3D 모델 입력이 필요합니다.");
      return { kind: "view", design: first.design };
    }
    case "agent":
      return { kind: "text", text: plan.approvals[node.id].text };
    case "build": {
      if (first.kind !== "text") throw Error("테스트할 TS 원문이 필요합니다.");
      const result = await buildEntry(first.text, {}, signal);
      return {
        kind: "verification",
        passed: result.value === true,
        text: canonical(result),
      };
    }
    case "analyze": {
      const stats = statistics(numbers(first, p));
      return {
        kind: "report",
        text: [
          p.column,
          "n = " + stats.count,
          "평균 " + stats.mean,
          "중앙값 " + stats.median,
          "범위 " + stats.min + " ~ " + stats.max,
          "표준편차 " + stats.sd,
        ].join("\n"),
      };
    }
    case "report":
      return {
        kind: "report",
        text: "# " + node.label + "\n\n" + content(first),
      };
    case "test": {
      const numeric = first.kind === "sheet" || "numbers" in first;
      if (numeric && p.lower > p.upper) throw Error("하한이 상한을 넘습니다.");
      const passed = numeric
        ? numbers(first, p).every((x) => x >= p.lower && x <= p.upper)
        : first.kind === "verification"
          ? first.passed
          : !!content(first).trim() && content(first).includes(p.contains);
      return {
        kind: "verification",
        passed,
        text: numeric
          ? p.lower + " ≤ x ≤ " + p.upper
          : "포함 · " + (p.contains || "빈 결과 아님"),
      };
    }
    case "export": {
      if (p.format === "csv") {
        if (first.kind === "sheet")
          return { kind: "file", format: "csv", text: sheetCsv(first.sheet) };
        const nums = numbers(first, p);
        return {
          kind: "file",
          format: "csv",
          text: sheetCsv({
            columns: ["index", "value"],
            rows: nums.map((v, i) => [i, v]),
          }),
        };
      }
      return {
        kind: "file",
        format: p.format,
        text:
          p.format === "json" ? JSON.stringify(first, null, 2) : content(first),
      };
    }
    case "collect":
      return { kind: "group", items: data };
  }
}
export async function runFlow(
  plan: Reviewed,
  signal: AbortSignal,
  progress?: (s: Progress[]) => void,
  compute = calculate,
): Promise<WorkflowResult> {
  const { program } = plan,
    ordered = order(program);
  const outputs = new Map<string, Datum>(),
    checks = new Map<string, Progress>();
  for (const step of ordered) {
    const incoming = program.wires.filter(
      (w) => w.to === step.id && activeLink(w),
    );
    const blocked = incoming.find(
      (w) => checks.get(w.from)?.state !== "passed",
    );
    const gated = incoming.some((w) => {
      if (w.relation !== "trigger") return false;
      const v = outputs.get(w.from);
      return (
        !v ||
        (step.params.trigger === "passed" &&
          (v.kind !== "verification" || !v.passed)) ||
        (step.params.trigger === "nonempty" && !content(v).trim())
      );
    });
    const row: Progress = {
      id: step.id,
      label: step.label,
      state: "pending",
      message: "",
      ms: 0,
    };
    checks.set(step.id, row);
    const start = performance.now();
    if (signal.aborted)
      Object.assign(row, { state: "cancelled", message: "중단" });
    else if (blocked || gated)
      Object.assign(row, {
        state: "skipped",
        message: blocked ? "선행 단계 미통과" : "실행 조건 미충족",
      });
    else
      try {
        progress?.(Array.from(checks.values(), (c) => ({ ...c })));
        const input = incoming
          .filter(passesInput)
          .map((w) => outputs.get(w.from)!);
        const value = await compute(step, structuredClone(input), plan, signal);
        signal.throwIfAborted();
        checkSize(value);
        outputs.set(step.id, value);
        row.digest = await sha256(canonical(value));
        row.state =
          value.kind === "verification" && !value.passed ? "failed" : "passed";
        row.message =
          value.kind === "verification" ? value.text.slice(0, 480) : value.kind;
      } catch (e) {
        row.state = signal.aborted ? "cancelled" : "failed";
        row.message = errorText(e).slice(0, 600);
      }
    row.ms = performance.now() - start;
    progress?.(Array.from(checks.values(), (c) => ({ ...c })));
  }
  const steps = [...checks.values()];
  return {
    steps,
    status: signal.aborted
      ? "cancelled"
      : steps.some((c) => c.state === "failed")
        ? "failed"
        : checks.get(program.root)!.state,
    output: outputs.get(program.root),
  };
}
