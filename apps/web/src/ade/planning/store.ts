import type { CanvasObject } from "../../document";
import type { SurfaceProps } from "../types";
import { ade, assertExecution, canonical, commit, record } from "../model";
import { fingerprint, referenceIndex, versions } from "../versions";
import { channels } from "../channels/session";
import {
  forecast,
  requirements,
  type Requirement,
  type Estimate,
} from "./schedule";
import { traceOf } from "./trace";
import { updateFields } from "../workbench";
export const modes = {
  requirements: "요구사항",
  prd: "제품 기획서",
  journey: "사용자 여정",
  flow: "서비스 흐름",
  mind: "마인드맵",
  board: "칸반",
  schedule: "일정 · 비용",
  decisions: "의사결정",
  test: "사용자 테스트",
  interfaces: "API · 데이터",
  architecture: "아키텍처",
  present: "발표",
};
export type View = keyof typeof modes;
export type Product = {
  props: SurfaceProps;
  rows: Requirement[];
  item: Requirement | undefined;
  change: (view: View) => void;
  select: (id: string, view?: View) => void;
  edit: (patch: Partial<Requirement>, id?: string) => void;
  save: (items: Requirement[], id?: string) => void;
  attempt: (action: () => unknown) => void;
  index: Map<string, CanvasObject>;
};
export function saveList(props: SurfaceProps, rows: Requirement[]) {
  updateFields(props, { requirements: requirements(rows) });
}
export function relatedObjects({ props, rows, item }: Product) {
  const current = assertExecution(props.session, props.object.id);
  if (canonical(requirements(ade(current)?.requirements)) !== canonical(rows))
    throw Error("요구사항이 변경되었습니다. 다시 확인하세요.");
  return item
    ? traceOf(props.session.snapshot().objects, current.id, item).items
    : [];
}
export async function retain(
  product: Product,
  kind:
    "product-decision" | "prototype-study" | "product-estimate" | "api-check",
  title: string,
  text: string,
  fields: Record<string, unknown>,
  input: CanvasObject[],
  preflight?: () => void,
) {
  const { item, props } = product;
  const { object, session } = props,
    actor = session.auth.user.id;
  const original = [object, ...new Map(input.map((o) => [o.id, o])).values()];
  const sourceVersions = await versions(original);
  const latest = referenceIndex(session.snapshot().objects);
  assertExecution(session, object.id);
  if (
    actor !== session.auth.user.id ||
    original.some(
      (o) =>
        !latest.has(o.id) || fingerprint(latest.get(o.id)!) !== fingerprint(o),
    )
  )
    throw Error("조건이나 입력이 바뀌었습니다. 다시 확인하세요.");
  preflight?.();
  const output = record(
    session,
    object,
    title,
    text,
    {
      kind,
      actor,
      sourceVersions,
      inHistory: true,
      ...(item && ["product-decision", "prototype-study"].includes(kind)
        ? { requirement: item.id }
        : {}),
      ...fields,
    },
    input.filter((o) => o.kind !== "connector"),
  );
  commit(session, output);
  return output[0].id;
}
export async function saveEstimate(product: Product, shown: Estimate) {
  const { props, rows, index } = product;
  const graph = channels(props.session);
  const attached = graph.list().filter((w) => w.target === props.object.id);
  const params: Record<string, number> = {},
    sources: CanvasObject[] = [];
  for (const link of attached) {
    const n = graph.read(props.object.id).inputs[link.input]?.packet?.value;
    const source = index.get(link.source),
      wire = index.get(link.id);
    if (typeof n !== "number" || !source || !wire)
      throw Error("입력 연결을 확인하세요.");
    params[link.input] = n;
    sources.push(source, wire);
  }
  const original = forecast(
    { requirements: rows, capacity: props.data.capacity },
    params,
  );
  if (canonical(original) !== canonical(shown))
    throw Error("새 조건으로 계산 중입니다.");
  if (!rows.length) throw Error("비교할 요구사항이 없습니다.");
  return retain(
    product,
    "product-estimate",
    shown.config.people + "명 · " + shown.days + "일",
    shown.cost.toLocaleString("ko-KR") + "원",
    {
      estimate: shown,
      requirements: rows,
      measurements: {
        cost: shown.cost,
        days: shown.days,
        effort: shown.effort,
        durations: shown.slots.map((s) => s.duration),
      },
    },
    sources,
    () => {
      const wires = graph.list().filter((w) => w.target === props.object.id);
      if (
        canonical(wires) !== canonical(attached) ||
        wires.some(
          (w) =>
            graph.read(props.object.id).inputs[w.input]?.packet?.value !==
            params[w.input],
        )
      )
        throw Error(
          "저장 중 연결 값이 바뀌었습니다. 계산이 끝나면 다시 시도하세요.",
        );
    },
  );
}
