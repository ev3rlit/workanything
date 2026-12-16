import { tableToCsv, type TableData } from "../../dataObjects";
import type { CanvasObject } from "../../document";
import { ade, canonical, edges, sha256, type Relation } from "../model";
import { referenceIndex } from "../access";
import { published } from "../workflow/data";
import { guideSchema } from "../art/style";
import { concepts } from "../game/concepts";
import { defaultDesign, designSchema } from "../game/garden";
import { finish } from "../modeling/appearance";
import { authored } from "./material";

export const scopes = {
  selection: "선택",
  frame: "프레임",
  connected: "연결",
  canvas: "캔버스",
  project: "프로젝트",
  history: "이력",
};
export type Scope = keyof typeof scopes;
export type Direction = "up" | "down" | "both";
export type Source = { canvas: string; object: CanvasObject };
export type Rights = {
  read: boolean;
  write: boolean;
  execute: boolean;
  send: boolean;
  picture?: boolean;
};
export type Candidate = Source & {
  key: string;
  reason: string;
  available: boolean;
};
export type ProjectSource = { canvas: string; objects: CanvasObject[] };
export type ContextOptions = {
  scope: Scope;
  canvas: string;
  anchors: string[];
  depth: number;
  direction: Direction;
};
export type Input = {
  canvas: string;
  id: string;
  title: string;
  kind: string;
  text: string;
  digest: string;
  write: boolean;
  execute: boolean;
};
export type Illustration = {
  canvas: string;
  id: string;
  sourceHash: string;
  digest: string;
  mime: "image/webp";
  width: number;
  height: number;
  base64: string;
};
export type Comparison = {
  id: string;
  name: string;
  index: number;
  count: number;
  terms: string[];
};
export type Request = {
  comparison?: Comparison;
  illustrations?: Illustration[];
  namespace: "workanything.ade.request.v1";
  id: string;
  agent: string;
  canvas: string;
  role: string;
  goal: string;
  criteria: string;
  instructions: string;
  model: string;
  skills: string;
  memory: string;
  createdAt: number;
  expiresAt: number;
  budget: number;
  scope: Scope;
  inputs: Input[];
  edges: { from: string; to: string; relation: Relation; canvas: string }[];
};
export function sourceKey(canvas: string, id: string) {
  return JSON.stringify([canvas, id]);
}
export function exclusion(object: CanvasObject): string {
  if (
    object.data.localFileId ||
    object.data.private ||
    object.data.hidden ||
    object.data.noExport
  )
    return "비공개 또는 기기 전용";
  if (object.kind === "ade" && ade(object)?.tool === "record") return "";
  if (object.kind === "image") {
    return /^(?:personal-asset:|\/api\/assets\/|data:image\/(?:png|jpeg|webp);base64,)/i.test(
      String(object.data.url ?? ""),
    )
      ? ""
      : "프로젝트에 저장한 이미지만 전달할 수 있습니다.";
  }
  if (object.kind === "database")
    return object.data.snapshot ? "" : "아직 게시하지 않은 개인 조회";
  const data = ade(object);
  if (data?.tool === "model" && data.waitingForSource)
    return "3D 원본을 먼저 선택하세요.";
  if (data?.tool === "architecture" && data.viewer)
    return "원본 평면도를 선택하세요.";
  if (
    object.kind === "ade" &&
    [
      "architecture",
      "scenario",
      "decision",
      "timeline",
      "art",
      "model",
      "math",
      "planning",
      "laboratory",
      "generator",
      "game",
      "parameter",
      "formula",
      "document",
    ].includes(ade(object)?.tool ?? "")
  )
    return "";
  if (object.kind === "ide-file") {
    const file = object.data.ideFile as
      { encoding?: string; deleted?: boolean } | undefined;
    if (file?.encoding !== "utf-8" || file.deleted === true)
      return "삭제 또는 바이너리 파일";
    return "";
  }
  if (
    [
      "markdown",
      "text",
      "sticky",
      "mermaid",
      "code",
      "json",
      "jsonschema",
      "table",
      "decision",
      "html",
      "shader",
      "script",
      "openapi",
    ].includes(object.kind)
  )
    return "";
  return "본문 외 데이터는 자동 전달하지 않습니다";
}
function inScope(objects: CanvasObject[], options: ContextOptions) {
  const { scope, anchors, depth, direction } = options;
  if (scope === "canvas" || scope === "project")
    return new Set(objects.map((o) => o.id));
  if (scope === "history")
    return new Set(
      objects
        .filter((o) => o.kind === "decision" || ade(o)?.tool === "record")
        .map((o) => o.id),
    );
  const index = referenceIndex(objects);
  const selected = new Set(anchors.filter((id) => index.has(id)));
  if (scope === "selection") return selected;
  const adjacent = new Map<string, string[]>();
  function connect(from: string, to: string) {
    if (!adjacent.has(from)) adjacent.set(from, []);
    adjacent.get(from)!.push(to);
  }
  if (scope === "frame") {
    for (const id of selected)
      if (!["section", "frame", "group"].includes(index.get(id)!.kind))
        selected.delete(id);
    for (const o of objects) if (o.parentId) connect(o.parentId, o.id);
  } else {
    for (const edge of edges(objects).filter((edge) => index.has(edge.id))) {
      if (direction !== "up") connect(edge.from, edge.to);
      if (direction !== "down") connect(edge.to, edge.from);
    }
  }
  const limit =
    scope === "frame"
      ? objects.length
      : Math.max(1, Math.min(16, Math.trunc(depth)));
  const queue = Array.from(selected, (id) => ({ id, d: 0 }));
  for (const { id, d } of queue) {
    const item = index.get(id);
    if (
      !item ||
      d >= limit ||
      item.data.private ||
      item.data.hidden ||
      item.data.noExport ||
      item.data.localFileId
    )
      continue;
    for (const next of adjacent.get(id) ?? []) {
      if (!selected.has(next)) {
        selected.add(next);
        queue.push({ id: next, d: d + 1 });
      }
    }
  }
  return selected;
}
// Scope finds candidates. Only separately reviewed device-local grants permit release.
export function candidates(
  sources: ProjectSource[],
  options: ContextOptions,
): Candidate[] {
  return sources.flatMap(({ canvas, objects }) => {
    if (options.scope !== "project" && canvas !== options.canvas) return [];
    const selected = inScope(objects, options);
    const byId = referenceIndex(objects);
    return objects
      .filter((o) => o.kind !== "connector")
      .map((object) => {
        let reason = exclusion(object);
        if (!reason && !byId.has(object.id))
          reason = "상위 범위 비공개 또는 확인 불가";
        if (!reason && object.kind === "ide-file") {
          const project = byId.get(
            String(
              (object.data.ideFile as { projectId?: string }).projectId ?? "",
            ),
          );
          if (!project || project.kind !== "ide-project")
            reason = "IDE 프로젝트 범위 확인 불가";
        }
        if (!reason && !selected.has(object.id)) reason = "선택 범위 밖";
        return {
          canvas,
          object,
          key: sourceKey(canvas, object.id),
          reason,
          available: !reason,
        };
      });
  });
}
export function literal(object: CanvasObject) {
  if (exclusion(object)) throw Error("허용되지 않은 입력입니다.");
  if (object.kind === "database") return canonical(published(object));
  if (object.kind === "image") return canonical({ caption: object.text });
  if (object.kind === "ide-file") {
    const file = object.data.ideFile as { path: string; mediaType: string };
    if (
      typeof file.path !== "string" ||
      /^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(file.path)
    )
      throw Error("프로젝트 상대 경로를 확인하세요.");
    return canonical({
      path: file.path,
      mediaType: file.mediaType,
      text: object.text,
    });
  }
  const data = ade(object);
  if (data && data.tool !== "record") {
    const material = authored(data);
    if (material) return canonical(material);
    const concept = concepts[Number(data.concept)];
    const guide =
      data.tool === "art" && data.kind === "style-guide"
        ? guideSchema.safeParse(data.guide).data
        : undefined;
    const procedural =
      data.tool === "game" ||
      (data.tool === "model" &&
        !data.waitingForSource &&
        !data.files &&
        !data.viewer);
    const design = designSchema.safeParse(
      procedural ? (data.design ?? defaultDesign) : null,
    );
    const materialSettings = finish.safeParse(
      data.tool === "model" ? data.finish : null,
    );
    const engine =
      data.tool === "game" &&
      ["three", "babylon", "excalibur"].includes(String(data.engine))
        ? String(data.engine)
        : undefined;
    return canonical({
      tool: data.tool,
      text: object.text,
      engine,
      ...(materialSettings.success ? { finish: materialSettings.data } : {}),
      ...(guide ? { guide } : {}),
      ...(concept ? { concept: concept.name } : {}),
      ...(design.success ? { design: design.data } : {}),
      ...Object.fromEntries(
        [
          "prompt",
          "formula",
          "title",
          "brief",
          "hypothesis",
          "description",
          "goal",
          "instructions",
          "angle",
          "material",
          "seed",
          "value",
          "min",
          "max",
          "step",
          "unit",
          "from",
          "to",
          "count",
          "a",
          "b",
          "c",
          "tex",
        ].flatMap((k) =>
          ["string", "number"].includes(typeof data[k]) ? [[k, data[k]]] : [],
        ),
      ),
    });
  }
  if (object.kind === "table") {
    const t = object.data.table as TableData;
    if (!t?.rows || !t.columns) throw Error("표 원본을 확인하세요.");
    return tableToCsv(t);
  }
  return object.text;
}
export function selectedInputs(
  sources: ProjectSource[],
  options: ContextOptions,
  grants: Map<string, Rights>,
) {
  const rows = candidates(sources, options);
  const inputs = rows
    .filter(
      (r) => r.available && grants.get(r.key)?.read && grants.get(r.key)?.send,
    )
    .map(({ object, canvas, key }) => {
      const rights = grants.get(key)!;
      return {
        canvas,
        id: object.id,
        title: object.title,
        kind: object.kind,
        text: literal(object),
        write:
          !!rights.write &&
          !object.data.locked &&
          canvas === options.canvas &&
          [
            "code",
            "markdown",
            "text",
            "sticky",
            "mermaid",
            "json",
            "table",
          ].includes(object.kind),
        execute:
          !!rights.execute &&
          !object.data.locked &&
          canvas === options.canvas &&
          ["code", "script", "shader", "html"].includes(object.kind),
      };
    });
  if (!inputs.length || inputs.length > 100)
    throw Error("읽기와 외부 전달을 허용한 입력이 1~100개 필요합니다.");
  if (
    inputs.length !==
    Array.from(grants.values()).filter((g) => g.send && g.read).length
  )
    throw Error("입력이 삭제되거나 문맥이 변경되었습니다. 다시 확인하세요.");
  const keys = new Set(inputs.map((i) => sourceKey(i.canvas, i.id)));
  const links = sources.flatMap(({ canvas, objects }) => {
    const byId = referenceIndex(objects);
    return edges(objects)
      .filter(
        (edge) =>
          byId.has(edge.id) &&
          keys.has(sourceKey(canvas, edge.from)) &&
          keys.has(sourceKey(canvas, edge.to)),
      )
      .map(({ from, to, relation }) => ({ from, to, relation, canvas }));
  });
  if (
    links.length > 500 ||
    new TextEncoder().encode(canonical(inputs)).length > 700000
  )
    throw Error("문맥 한도를 초과했습니다. 선택 범위를 줄여 주세요.");
  return { inputs, edges: links };
}
export type Settings = Pick<
  Request,
  | "role"
  | "goal"
  | "criteria"
  | "instructions"
  | "model"
  | "skills"
  | "budget"
  | "memory"
> & { minutes: number };
export async function prepare(
  agent: string,
  options: ContextOptions,
  settings: Settings,
  context: ReturnType<typeof selectedInputs>,
  now = Date.now(),
): Promise<Request> {
  const { minutes, ...rest } = settings;
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 1440 ||
    !Number.isFinite(rest.budget) ||
    rest.budget < 0 ||
    rest.budget > 1000000
  )
    throw Error("시간 또는 비용 상한을 확인하세요.");
  if (
    !rest.goal.trim() ||
    !rest.role.trim() ||
    !rest.criteria.trim() ||
    !rest.model.trim()
  )
    throw Error("역할, 모델, 목표와 완료 조건을 입력하세요.");
  if (
    Object.values(rest).some(
      (v) =>
        typeof v === "string" && new TextEncoder().encode(v).length > 16000,
    )
  )
    throw Error("지침과 메모리는 항목마다 16KB 이하로 작성하세요.");
  const inputs = await Promise.all(
    context.inputs.map(async (item) => ({
      ...item,
      digest: await sha256(item.text),
    })),
  );
  return {
    namespace: "workanything.ade.request.v1",
    id: crypto.randomUUID(),
    canvas: options.canvas,
    agent,
    ...rest,
    createdAt: now,
    expiresAt: now + minutes * 60000,
    scope: options.scope,
    inputs,
    edges: context.edges,
  };
}

export type RunState = "waiting" | "paused" | "stopped" | "failed" | "complete";
export type Run = {
  comparison?: Comparison;
  id: string;
  actor: string;
  agent: string;
  canvas: string;
  hash: string;
  started: number;
  expires: number;
  budget: number;
  state: RunState;
  illustrations?: Omit<Illustration, "base64">[];
  inputs: Omit<Input, "text" | "title">[];
  goal: string;
  model: string;
  scope: Scope;
  output?: string;
  outputHash?: string;
  changesHash?: string;
};
export async function receipt(request: Request, actor: string): Promise<Run> {
  return {
    id: request.id,
    actor,
    agent: request.agent,
    canvas: request.canvas,
    hash: await sha256(canonical(request)),
    started: request.createdAt,
    expires: request.expiresAt,
    budget: request.budget,
    state: "waiting",
    ...(request.comparison ? { comparison: request.comparison } : {}),
    ...(request.illustrations?.length
      ? {
          illustrations: request.illustrations.map(
            ({ base64: _, ...metadata }) => metadata,
          ),
        }
      : {}),
    inputs: request.inputs.map(
      ({ canvas, id, kind, digest, write, execute }) => ({
        canvas,
        id,
        kind,
        digest,
        write,
        execute,
      }),
    ),
    goal: request.goal,
    model: request.model,
    scope: request.scope,
  };
}
export type ResponsePacket = {
  namespace: "workanything.ade.response.v1";
  id: string;
  agent: string;
  canvas: string;
  requestHash: string;
  status: "complete" | "failed";
  text: string;
  cost: number | null;
  changes?: { id: string; text: string }[];
};
export function response(
  raw: string,
  run: Run,
  actor: string,
  now = Date.now(),
): ResponsePacket {
  if (run.actor !== actor || run.state !== "waiting" || now >= run.expires)
    throw Error("작업자·기한·중단 상태를 확인하세요.");
  const value = JSON.parse(raw);
  const r: ResponsePacket = value?.ok === true ? value.result : value;
  if (
    r?.namespace !== "workanything.ade.response.v1" ||
    r.id !== run.id ||
    r.agent !== run.agent ||
    r.canvas !== run.canvas ||
    r.requestHash !== run.hash ||
    !["complete", "failed"].includes(r.status)
  )
    throw Error("다른 요청의 결과이거나 지원하지 않는 응답입니다.");
  if (
    typeof r.text !== "string" ||
    !r.text.trim() ||
    new TextEncoder().encode(r.text).length > 500000 ||
    (r.cost !== null &&
      (!Number.isFinite(r.cost) || r.cost < 0 || r.cost > run.budget))
  )
    throw Error("결과 크기 또는 비용 상한을 확인하세요.");
  const changes = r.changes ?? [];
  if (
    !Array.isArray(changes) ||
    changes.length > 100 ||
    new Set(changes.map((c) => c.id)).size !== changes.length ||
    changes.some(
      (c) =>
        typeof c.text !== "string" ||
        !run.inputs.some(
          (i) => i.canvas === run.canvas && i.id === c.id && i.write,
        ),
    ) ||
    (r.status === "failed" && changes.length)
  )
    throw Error("위임 범위 밖의 변경입니다.");
  return { ...r, changes: changes.map(({ id, text }) => ({ id, text })) };
}
