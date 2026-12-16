import {
  insertObject,
  objectFromMap,
  type CanvasObject,
  type DocumentSession,
  type ObjectData,
} from "../document";

export const namespace = "workanything.ade.v1";
export const tools = {
  parameter: "매개변수",
  formula: "함수",
  metric: "메트릭",
  decision: "규칙",
  profiler: "프로파일러",
  agent: "에이전트",
  game: "게임 화면",
  solstice: "천문항 · 3D 레벨",
  gameEditor: "게임 편집기",
  simulation: "실험 · 리플레이",
  workflow: "실행 흐름",
  history: "버전 · 분기",
  verification: "검증",
  intelligence: "프로젝트 탐색",
  document: "실행 문서",
  application: "앱 내보내기",
  generator: "도구 만들기",
  model: "3D · 애니메이션",
  art: "아트 · 미디어",
  timeline: "영상 · 사운드",
  planning: "기획 · 제품",
  math: "수학 · 연구",
  laboratory: "데이터 분석",
  scenario: "시뮬레이션",
  architecture: "평면도 · 공간",
  devices: "실행 기기",
  marketplace: "확장 보관함",
  record: "실행 기록",
} as const;
export type Tool = keyof typeof tools;
export const relations = {
  reference: "참고",
  input: "입력",
  output: "출력",
  depends: "의존",
  trigger: "실행 조건",
  validate: "검증",
  transform: "변환",
  derived: "파생",
};
export type Relation = keyof typeof relations;
export type AdeData = ObjectData & { namespace: typeof namespace; tool: Tool };
export function ade(object?: CanvasObject): AdeData | undefined {
  const data = object?.data.ade as AdeData | undefined;
  return object?.kind === "ade" &&
    data?.namespace === namespace &&
    Object.hasOwn(tools, data.tool)
    ? data
    : undefined;
}

const inspectorSizes = { agent: [450, 500], simulation: [640, 510] };

// A short preview can open a readable inspector in the same spot without
// moving its saved bounds, peers' connectors or the next resize handle.
export function inspectorFrame(object: CanvasObject) {
  if (object.height >= 320) return;
  const tool = ade(object)?.tool;
  if (tool !== "agent" && tool !== "simulation") return;
  const [w, height] = inspectorSizes[tool];
  const width = Math.max(w, object.width);
  return {
    left: object.x + (object.width - width) / 2,
    top: object.y + (object.height - height) / 2,
    width,
    height,
  };
}

export function block(
  tool: Tool,
  x: number,
  y: number,
  z: number,
  settings: ObjectData = {},
  title: string = tools[tool],
): CanvasObject {
  const dimensions: Partial<Record<Tool, number[]>> = {
    architecture: [594, 484],
    scenario: [654, 442],
    laboratory: [656, 516],
    timeline: [716, 552],
    devices: [586, 436],
    art: [620, 512],
    decision: [360, 298],
    profiler: [490, 330],
    planning: [670, 526],
    math: [608, 530],
    marketplace: [498, 452],
    model: [670, 494],
    application: [540, 480],
    document: [602, 594],
    intelligence: [520, 412],
    parameter: [244, 132],
    formula: [260, 132],
    metric: [400, 264],
    game: [800, 450],
    solstice: [960, 540],
    gameEditor: [368, 516],
    verification: [490, 422],
    generator: [484, 408],
    ...inspectorSizes,
    record: [410, 290],
  };
  const [width, height] = dimensions[tool] ?? [640, 510];
  if (tool === "planning" && !settings.capacity)
    settings = {
      ...settings,
      capacity: { start: new Date().toISOString().slice(0, 10) },
    };
  return {
    id: crypto.randomUUID(),
    kind: "ade",
    title,
    x,
    y,
    width,
    height,
    z,
    color: "#ffffff",
    text: "",
    contentVersion: 1,
    data: { ade: { ...settings, namespace, tool } },
  };
}

export function link(
  from: CanvasObject,
  to: CanvasObject,
  relation: Relation,
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind: "connector",
    title: relations[relation],
    x: from.x,
    y: from.y,
    width: Math.max(20, Math.abs(to.x - from.x)),
    height: Math.max(20, Math.abs(to.y - from.y)),
    z: 0,
    color: "#64817d",
    text: relations[relation],
    contentVersion: 1,
    data: { fromId: from.id, toId: to.id, relation, adeGenerated: true },
  };
}

export function edges(objects: CanvasObject[]) {
  return objects.flatMap((o) =>
    o.kind === "connector" &&
    typeof o.data.fromId === "string" &&
    typeof o.data.toId === "string"
      ? [
          {
            from: o.data.fromId,
            to: o.data.toId,
            relation:
              typeof o.data.relation === "string" &&
              Object.hasOwn(relations, o.data.relation)
                ? (o.data.relation as Relation)
                : ("reference" as const),
            id: o.id,
          },
        ]
      : [],
  );
}

export function current(session: DocumentSession, id: string) {
  const map = session.objects.get(id);
  if (!map) throw Error("원본을 찾을 수 없습니다.");
  return objectFromMap(map);
}
export function writable(session: DocumentSession, id: string) {
  const object = current(session, id);
  if (
    !session.editable ||
    session.viewOnly ||
    object.data.locked ||
    session.snapshot().connection === "denied"
  )
    throw Error("쓰기 권한이 없거나 잠긴 오브젝트입니다.");
  return object;
}
export function assertExecution(session: DocumentSession, id: string) {
  const object = writable(session, id);
  if (!session.personal && session.snapshot().connection !== "online")
    throw Error("다시 연결해 실행 권한을 확인하세요.");
  return object;
}
/** Callers preflight every change before opening a transaction. Yjs does not roll back on exceptions. */
export function commit(
  session: DocumentSession,
  created: CanvasObject[],
  apply?: () => void,
) {
  if (
    !session.editable ||
    session.viewOnly ||
    session.snapshot().connection === "denied"
  )
    throw Error("편집 권한이 없습니다.");
  if (
    session.objects.size + created.length > 5000 ||
    new Set(created.map((o) => o.id)).size !== created.length
  )
    throw Error("오브젝트 개수 또는 ID를 확인하세요.");
  for (const o of created) {
    if (session.objects.has(o.id)) throw Error("이미 기록한 결과입니다.");
    checkSize(o.data);
    checkSize(o.text);
  }
  session.undoManager.stopCapturing();
  session.transact(() => {
    apply?.();
    for (const item of created) insertObject(session.doc, item);
  });
  session.undoManager.stopCapturing();
}
export function checkSize(data: unknown) {
  if (
    new TextEncoder().encode(
      typeof data === "string" ? data : JSON.stringify(data),
    ).length > 990_000
  )
    throw Error("오브젝트 저장 한도를 초과했습니다. 입력을 나눠 주세요.");
}
export function configure(
  session: DocumentSession,
  id: string,
  patch: ObjectData,
) {
  const object = writable(session, id);
  const data = ade(object);
  if (!data) throw Error("지원하지 않는 ADE 버전입니다.");
  checkSize({ ...object.data, ade: { ...data, ...patch } });
  session.update(id, { data: { ade: patch } });
}

export function nextPosition(
  source: CanvasObject,
  objects: CanvasObject[],
  w = 410,
  h = 290,
) {
  const x = source.x + source.width + 72;
  let y = source.y;
  for (const other of objects
    .filter(
      (o) =>
        o.kind !== "connector" && x + w > o.x - 20 && o.x + o.width > x - 20,
    )
    .sort((a, b) => a.y - b.y)) {
    if (y + h > other.y - 20 && y < other.y + other.height + 20)
      y = other.y + other.height + 44;
  }
  return { x, y, z: Math.max(0, ...objects.map((o) => o.z)) + 1 };
}
export function record(
  session: DocumentSession,
  source: CanvasObject,
  title: string,
  text: string,
  fields: ObjectData = {},
  inputs: CanvasObject[] = [],
) {
  const objects = session.snapshot().objects;
  const p = nextPosition(source, objects);
  const result = block(
    "record",
    p.x,
    p.y,
    p.z,
    { ...fields, at: Date.now(), sourceId: source.id },
    title,
  );
  result.text = text;
  return [
    result,
    link(source, result, "output"),
    ...inputs
      .filter((o) => o.id !== source.id)
      .map((o) => link(o, result, "derived")),
  ];
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}
export async function sha256(value: string | Uint8Array) {
  const bytes =
    typeof value === "string"
      ? new TextEncoder().encode(value)
      : Uint8Array.from(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function download(
  name: string,
  data: string | Blob,
  mime = "application/json",
) {
  const href = URL.createObjectURL(
    typeof data === "string" ? new Blob([data], { type: mime }) : data,
  );
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}
