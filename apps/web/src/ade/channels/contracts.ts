import {
  command,
  definePorts,
  event,
  finite,
  flag,
  matches,
  numericInput,
  numbers,
  standard,
  state,
  text,
  validContract,
  validPortName,
  type Definition,
  type Link,
  type Port,
} from "@workanything/ade-sdk";
import { z } from "zod";
import { levelPlugin } from "../levelPlugins";
import { arrangeExample } from "./starter";
import { planSchema } from "../architecture/plan";
import {
  definitions as scenarios,
  mode as scenarioMode,
} from "../scenarios/schema";
import { toolPorts } from "../generator/spec";
import { orderedData, type TableData } from "../../dataObjects";
import type { CanvasObject } from "../../document";
import { responses } from "../responses";
import { fields } from "../agent/fields";
import { ade, block, link } from "../model";
export const channelNamespace = "workanything.channel.v1";
const value = (title: string, unit?: string, ttlMs?: number) =>
  state("wa.number/v1", finite, { title, unit, ttlMs });
export const knob = (
  title: string,
  min: number,
  max: number,
  step: number,
  value: number,
  unit?: string,
) => numericInput({ title, min, max, value, step, unit });
const series = (title: string) => state("wa.series/v1", numbers, { title });
const plan = state("wa.floor/v1", planSchema, { title: "평면도" });
export const floorPorts = definePorts({
  inputs: { height: knob("층고", 2.2, 6, 0.1, 2.7, "m") },
  outputs: {
    plan,
    area: value("바닥 면적", "m²"),
    volume: value("공간 부피", "m³"),
    count: value("방 수", "개"),
  },
});
export const spacePorts = definePorts({ inputs: { plan }, outputs: {} });
export const studyPorts = definePorts({
  inputs: { samples: series("원본 수열"), a: value("a"), b: value("b") },
  outputs: {
    samples: series("변환값"),
    mean: value("평균"),
    median: value("중앙값"),
    sd: value("모표준편차"),
    count: value("행 수"),
    errors: value("오류 행"),
    passed: state("wa.flag/v1", flag, { title: "검증 통과" }),
  },
});
export const timelinePorts = definePorts({
  inputs: {
    time: knob("탐색 위치", 0, 300, 0.01, 0, "s"),
    gain: knob("출력 음량", 0, 2, 0.01, 1),
  },
  outputs: {
    position: value("재생 위치", "s"),
    shot: value("장면 번호"),
    duration: value("길이", "s"),
    level: value("음량 RMS", undefined, 500),
  },
});
export const devicePorts = definePorts({
  inputs: {
    frame: knob("렌더 프레임", 1, 1048574, 1, 1, "f"),
    gravity: knob("중력", 0.1, 40, 0.01, 9.81, "m/s²"),
  },
  outputs: {
    rendered: value("완료 프레임"),
    duration: value("소요 시간", "ms"),
    mean: value("평균 낙하 시간", "s"),
    completed: value("완료 수"),
  },
});
export const imagePorts = definePorts({
  inputs: { hue: value("색조", "°") },
  outputs: {
    width: value("너비", "px"),
    height: value("높이", "px"),
    luma: value("밝기"),
    alpha: value("불투명도"),
  },
});
export const decisionPorts = definePorts({
  inputs: { a: value("A"), b: value("B"), c: value("C") },
  outputs: {
    value: value("결과"),
    state: state("wa.text/v1", text, { title: "상태" }),
    change: event("wa.pulse/v1", finite, { title: "상태 변경" }),
  },
});
export const sliderPorts = definePorts({
  inputs: {},
  outputs: {
    value: value("값"),
    change: event("wa.pulse/v1", finite, { title: "확정" }),
    set: { ...standard.setNumber, title: "값 변경" },
  },
});
export const formulaPorts = definePorts({
  inputs: { a: value("a"), b: value("b"), x: series("x") },
  outputs: {
    samples: series("함숫값"),
    last: value("마지막 값"),
    peak: value("최댓값"),
  },
});
export const mathPorts = definePorts({
  inputs: { ...formulaPorts.inputs, c: value("c") },
  outputs: formulaPorts.outputs,
});
export const planningPorts = definePorts({
  inputs: {
    people: value("인원", "명"),
    rate: value("일 단가", "원"),
    buffer: value("예비 일수", "%"),
  },
  outputs: {
    cost: value("총비용", "원"),
    days: value("작업일", "일"),
    effort: value("투입량", "인일"),
    complete: value("완료 수"),
    durations: series("항목별 기간"),
  },
});
export const metricPorts = definePorts({
  inputs: {
    value: value("숫자"),
    series: series("수열"),
    event: event("wa.pulse/v1", finite, { title: "이벤트" }),
  },
  outputs: {},
});
export const controlSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.enum([
      "pause",
      "resume",
      "stop",
      "save",
      "start",
      "auto",
      "restart",
      "manual",
    ]),
  }),
  z.strictObject({
    op: z.literal("choose"),
    choice: z.union([z.literal(1), z.literal(2)]),
  }),
  z.strictObject({
    op: z.literal("select"),
    focus: z.enum(["world", "keeper", "echo", "fragments"]),
  }),
]);
export type Control = z.infer<typeof controlSchema>;
const observation = z.strictObject({
  previous: z.string().max(60),
  values: z.record(z.string(), z.number()),
  choice: z.strictObject({
    action: z.string().max(60),
    index: z.number().int().min(0).max(24),
  }),
});
const editorState = z.strictObject({
  state: z.enum([
    "waiting",
    "playing",
    "paused",
    "stopped",
    "ended",
    "stale",
    "error",
  ]),
  engine: z.string().max(48),
  tick: z.number(),
  focus: z.enum(["world", "keeper", "echo", "fragments"]),
  automatic: z.boolean(),
  revision: z.string().max(128),
  version: z.string().max(40),
  error: z.string().max(1400),
  items: z
    .array(
      z.strictObject({
        focus: z.enum(["world", "keeper", "echo", "fragments"]),
        name: z.string(),
        children: z.array(z.string()).max(512),
      }),
    )
    .max(64),
  rules: z.record(z.string(), z.number()).optional(),
  inputs: z
    .strictObject({
      gravity: z.number().optional(),
      speed: z.number().optional(),
      spawnRate: z.number().optional(),
    })
    .optional(),
  keeper: z
    .strictObject({ hp: z.number(), x: z.number(), z: z.number() })
    .optional(),
  echo: z
    .strictObject({ hp: z.number(), x: z.number(), z: z.number() })
    .optional(),
  observations: z
    .strictObject({
      animation: observation.optional(),
      behavior: observation.optional(),
      quest: observation.optional(),
    })
    .optional(),
  collected: z.number().int().nonnegative().optional(),
  animation: z.string(),
  behavior: z.string(),
  quest: z.string(),
  choice: z.number(),
  outcome: z.string(),
  renderer: z.string().max(150),
  draws: z.number().optional(),
  triangles: z.number().optional(),
  artifact: z.string().max(3000),
});
export type EditorState = z.infer<typeof editorState>;
const scene = state("wa.scene/v1", editorState, { title: "장면 상태" });
const control = command("wa.control/v1", controlSchema, flag, {
  title: "재생 제어",
});
const model = state(
  "wa.model/v1",
  z.strictObject({ modelId: z.string().min(1).max(200) }),
  { title: "모델 원본" },
);
const lighting = {
  light: value("광량"),
  frequency: value("패턴 주파수"),
  roughness: value("거칠기"),
  time: value("애니메이션", "s"),
};
export const modelPorts = definePorts({
  inputs: lighting,
  outputs: {
    model,
    triangles: value("삼각형"),
    vertices: value("정점"),
    bones: value("관절"),
  },
});
export const viewPorts = definePorts({
  inputs: { model, ...lighting },
  outputs: {},
});
const profile = { ...standard.profile, title: "프레임 표본" };
export const profilerPorts = definePorts({
  inputs: { profile },
  outputs: {
    frameTimes: series("프레임 시간"),
    cpuTimes: series("CPU 시간"),
    gpuTimes: series("GPU 시간"),
    heap: series("JS 힙"),
  },
});
export const solsticePorts = definePorts({
  inputs: { dusk: knob("황혼", 0, 1, 0.01, 0) },
  outputs: {
    gpu: value("Metal GPU", "ms", 1500),
    fps: value("프레임 제출률", "fps", 1500),
  },
});
export const gamePorts = definePorts({
  inputs: {
    gravity: knob("중력", 0, 30, 0.01, 9.81, "m/s²"),
    speed: knob("이동 속도", 0.1, 8, 0.05, 3.2, "m/s"),
    spawnRate: knob("메아리 생성률", 0.1, 2, 0.01, 0.75),
  },
  outputs: {
    hp: value("HP", undefined, 1500),
    enemies: value("적", undefined, 1500),
    dps: value("DPS", undefined, 1500),
    ms: value("프레임", "ms", 1500),
    cpu: value("CPU", "ms", 1500),
    gpu: value("GPU", "ms", 1500),
    memory: value("메모리", "MiB", 1500),
    currentGravity: value("적용 중력", "m/s²"),
    currentSpeed: value("적용 속도", "m/s"),
    currentSpawnRate: value("적용 생성률"),
    scene,
    control,
    profile,
    finished: event("wa.finished/v1", text, { title: "플레이 종료" }),
  },
});
export const gameEditorPorts = definePorts({
  inputs: { scene, control },
  outputs: {},
});
export function builtIn(o: CanvasObject): Definition | undefined {
  const data = ade(o);
  switch (data?.tool) {
    case "model":
      return data.viewer ? viewPorts : modelPorts;
    case "decision":
      return decisionPorts;
    case "architecture":
      return data.viewer ? spacePorts : floorPorts;
    case "scenario":
      return scenarios[scenarioMode(data.scenario)];
    case "laboratory":
      return studyPorts;
    case "timeline":
      return timelinePorts;
    case "devices":
      return devicePorts;
    case "art":
      return imagePorts;
    case "parameter":
      return sliderPorts;
    case "formula":
      return formulaPorts;
    case "math":
      return mathPorts;
    case "planning":
      return planningPorts;
    case "profiler":
      return profilerPorts;
    case "metric":
      return metricPorts;
    case "solstice":
      return data.renderer === undefined
        ? solsticePorts
        : levelPlugin(data)?.ports;
    case "game":
      return gamePorts;
    case "gameEditor":
      return gameEditorPorts;
    case "record":
      return measurements(o)?.schema;
    case "generator":
      return toolPorts(o);
  }
  if (o.kind === "table") return tableSeries(o)?.schema;
  if (o.kind === "database" || o.kind === "request")
    return publishedPorts(o)?.schema;
}
const metricLabels = new Map(
  Object.entries({
    msP95: "프레임 p95",
    cpuP95: "CPU p95",
    gpuP95: "GPU p95",
    memoryP95: "JS 힙 p95",
    slow: "지연 프레임",
    mean: "평균",
    median: "중앙값",
    max: "최댓값",
    min: "최솟값",
    sd: "표준편차",
    count: "개수",
    p95: "95백분위",
    triangles: "삼각형",
    vertices: "꼭짓점",
    height: "높이",
    width: "너비",
    ticks: "틱",
    checkpoints: "대조 지점",
    errors: "오류",
    missingUV: "UV 누락",
    alpha: "투명도",
    transparent: "완전 투명",
    portrait: "얼굴 영역",
    clothing: "의상 영역",
    palette: "대표색",
    aspect: "화면비",
    maximum: "최대 차이",
    changed: "변경 픽셀",
    ratio: "변경 비율",
    mae: "평균 절대 오차",
    rmse: "평균 제곱근 오차",
    matched: "일치",
    arms: "실험 수",
  }),
);
// Only an explicitly published numeric field is a channel. Never walk arbitrary
// record inputs, attachments, text or an external provider's response.
export function measurements(o: CanvasObject) {
  const data = ade(o);
  if (
    data?.tool !== "record" ||
    !data.measurements ||
    typeof data.measurements !== "object" ||
    Array.isArray(data.measurements)
  )
    return;
  const outputs: Record<string, Port> = {},
    values: Record<string, number | number[]> = {};
  // A user can opt in to a single field of a completed response. A later
  // correction cannot silently replace or keep an old published number.
  const allowed = data.runId
    ? new Map(
        (data.status === "complete" ? (fields(o.text) ?? []) : [])
          .filter((r) => r.publish)
          .map((r) => [r.name, r.value]),
      )
    : undefined;
  for (const [key, raw] of Object.entries(data.measurements).slice(0, 64)) {
    if (
      allowed &&
      (!allowed.has(key) ||
        JSON.stringify(allowed.get(key)) !== JSON.stringify(raw))
    )
      continue;
    if (!validPortName(key)) continue;
    const title = metricLabels.get(key) ?? key;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      outputs[key] = value(title);
      values[key] = raw;
    } else if (
      Array.isArray(raw) &&
      raw.length &&
      raw.length <= 4096 &&
      raw.every(Number.isFinite) &&
      JSON.stringify(raw).length < 64000
    ) {
      outputs[key] = series(title);
      values[key] = raw;
    }
  }
  if (Object.keys(outputs).length)
    return { schema: definePorts({ inputs: {}, outputs }), values };
}
// Only reviewed response metadata or complete published numeric columns are
// eligible. Column identities survive SELECT order changes without rebinding.
export function publishedPorts(o: CanvasObject) {
  const outputs: Record<string, Port> = {},
    values: Record<string, number | number[]> = {};
  if (o.kind === "request") {
    const latest = responses(o)[0];
    if (!latest) return;
    outputs.status = value("상태 코드");
    values.status = latest.status;
    outputs.elapsed = value("응답 시간", "ms");
    values.elapsed = latest.elapsedMs;
  } else if (o.kind === "database") {
    const result = o.data.snapshot as
      { columns?: unknown; rows?: unknown; truncated?: boolean } | undefined;
    const rows = result?.rows,
      columns = result?.columns;
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length > 4096 ||
      result?.truncated ||
      !Array.isArray(columns) ||
      new Set(columns).size !== columns.length ||
      rows.some((r) => !Array.isArray(r) || r.length !== columns.length)
    )
      return;
    for (const [i, title] of columns.slice(0, 64).entries()) {
      if (typeof title !== "string" || !title || title.length > 62) continue;
      const name =
        "q-" +
        (validPortName(title)
          ? title
          : "_" +
            Array.from(new TextEncoder().encode(title), (x) =>
              x.toString(16).padStart(2, "0"),
            ).join(""));
      const samples = rows.map((r) => r[i]);
      if (
        !validPortName(name) ||
        !samples.every(Number.isFinite) ||
        JSON.stringify(samples).length > 64000
      )
        continue;
      outputs[name] = series(title);
      values[name] = samples;
    }
  }
  if (Object.keys(outputs).length)
    return { schema: definePorts({ inputs: {}, outputs }), values };
}
export function tableSeries(o: CanvasObject) {
  try {
    const table = o.data.table as TableData,
      columns = orderedData(table.columns),
      rows = orderedData(table.rows);
    if (!rows.length || rows.length > 4096) return;
    const outputs: Record<string, Port> = {},
      values: Record<string, number[]> = {};
    for (const { id, label } of columns.slice(0, 64)) {
      const key = "c-" + id;
      if (!validPortName(key)) continue;
      const samples = rows.map((r) => r.cells[id]?.trim());
      if (!samples.every((v) => v !== "" && Number.isFinite(Number(v))))
        continue;
      outputs[key] = series(label);
      values[key] = samples.map(Number);
    }
    if (Object.keys(outputs).length)
      return { schema: definePorts({ inputs: {}, outputs }), values };
  } catch {
    /* Unpublished or malformed data has no public ports. */
  }
}
export function channel(o: CanvasObject): Link | undefined {
  if (o.kind !== "connector" || o.data.relation !== "input") return;
  const data = o.data.channel as Partial<Link> & { namespace?: string };
  if (
    data?.namespace !== channelNamespace ||
    typeof o.data.fromId !== "string" ||
    typeof o.data.toId !== "string" ||
    !validPortName(data.output) ||
    !validPortName(data.input) ||
    !validContract(data.contract) ||
    !data.mode ||
    !["state", "event", "command"].includes(data.mode)
  )
    return;
  return {
    id: o.id,
    source: o.data.fromId,
    output: data.output,
    target: o.data.toId,
    input: data.input,
    mode: data.mode,
    contract: data.contract,
  };
}
export function pairs(a?: Definition, b?: Definition) {
  if (!a || !b) return [];
  return Object.entries(a.outputs).flatMap(([output, port]) =>
    Object.entries(b.inputs).flatMap(([input, dest]) =>
      matches(port, dest) ? [{ output, input, port, dest }] : [],
    ),
  );
}
export type Pair = ReturnType<typeof pairs>[number];
export function cable(
  a: CanvasObject,
  b: CanvasObject,
  output: string,
  input: string,
  schema = builtIn(a),
  receiver = builtIn(b),
) {
  const pair = pairs(schema, receiver).find(
    (p) => p.output === output && p.input === input,
  );
  if (!pair || a.id === b.id)
    throw Error("같은 형식의 출력과 입력을 선택하세요.");
  const wire = link(a, b, "input");
  const { mode, contract } = pair.port;
  wire.title = (pair.port.title ?? output) + " → " + (pair.dest.title ?? input);
  wire.text = "";
  wire.color = "#8ca3c4";
  wire.data.arrow = "none";
  wire.data.channel = {
    namespace: channelNamespace,
    mode,
    contract,
    output,
    input,
  };
  return wire;
}
export function patchProject(view?: { width: number; height: number }) {
  const input = block(
    "parameter",
    104,
    236,
    1,
    { min: 0.25, max: 4, step: 0.05, value: 1.25, unit: "Hz" },
    "주파수",
  );
  const f = block(
    "formula",
    436,
    236,
    2,
    { formula: "sin(2*pi*a*x)", from: 0, to: 2, count: 201 },
    "파동",
  );
  const plot = block("metric", 784, 170, 3, {}, "파형");
  arrangeExample(input, f, plot, view);
  return [
    input,
    f,
    plot,
    cable(input, f, "value", "a"),
    cable(f, plot, "samples", "series"),
  ];
}
export const parameters = z
  .object({
    min: z.number().default(0),
    max: z.number().default(10),
    step: z.number().positive().default(0.05),
    value: z.number().default(1),
    unit: z.string().max(16).default(""),
  })
  .refine(
    (p) =>
      p.max > p.min &&
      Number.isFinite(p.max - p.min) &&
      p.step <= p.max - p.min &&
      p.value >= p.min &&
      p.value <= p.max &&
      p.step >= (p.max - p.min) * 1e-7 &&
      Math.abs(
        (p.value - p.min) / p.step - Math.round((p.value - p.min) / p.step),
      ) < 1e-6,
    "범위와 간격을 확인하세요.",
  );
export { calculatorSettings } from "../math/settings";
export const formulaSettings = z
  .object({
    formula: z.string().max(500).default("sin(2*pi*a*x)"),
    from: z.number().default(0),
    to: z.number().default(2),
    count: z.number().int().min(2).max(2048).default(201),
  })
  .refine(
    (p) => p.from < p.to && Number.isFinite(p.to - p.from),
    "수식의 구간을 확인하세요.",
  );
