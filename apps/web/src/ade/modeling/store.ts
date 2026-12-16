import type { CanvasObject, DocumentSession, ObjectData } from "../../document";
import {
  ade,
  assertExecution,
  block,
  commit,
  configure,
  edges,
  link,
  nextPosition,
} from "../model";
import { referenceIndex, fingerprint, versions } from "../versions";
import { defaultDesign, designSchema } from "../game/garden";
import { cable } from "../channels/contracts";
import type { Snapshot } from "../channels/local";
import { satin } from "./appearance";
import { modelSchema, viewSchema, views, preset, type Model } from "./schema";

export function resolved(model: Model, snapshot: Snapshot) {
  const next = { ...model };
  const base = next.finish ??
    next.design.finish ?? {
      ...satin,
      target: model.files ? "" : "Hood",
      tint: next.design.palette[next.design.concept],
    };
  for (const key of ["roughness", "frequency", "light"] as const) {
    const change = snapshot.inputs[key];
    if (!change || change.status === "unlinked") continue;
    if (
      change.status !== "connected" ||
      typeof change.packet?.value !== "number"
    )
      throw Error("입력 연결 확인 · " + key);
    if (key === "light") next.light = change.packet.value;
    else next.finish = { ...(next.finish ?? base), [key]: change.packet.value };
  }
  const result = modelSchema.safeParse(next);
  if (!result.success)
    throw Error("연결 범위 · 거칠기 0–1, 주파수 1–24, 광량 0–10");
  return result.data;
}
export function checked(session: DocumentSession, object: CanvasObject) {
  const current = assertExecution(session, object.id);
  if (
    !referenceIndex(session.snapshot().objects).has(object.id) ||
    fingerprint(current) !== fingerprint(object)
  )
    throw Error("원본이 변경되었습니다. 현재 내용을 확인하세요.");
  return current;
}
export function update(
  session: DocumentSession,
  object: CanvasObject,
  patch: ObjectData,
) {
  const current = checked(session, object);
  modelSchema.parse({ ...ade(current), ...patch });
  viewSchema.parse({ ...ade(current), ...patch });
  commit(session, [], () => configure(session, object.id, patch));
}
export function appendViews(
  session: DocumentSession,
  source: CanvasObject,
  which: (keyof typeof views)[],
) {
  const model = checked(session, source);
  if (
    ade(model)?.tool !== "model" ||
    ade(model)?.viewer ||
    ade(model)?.waitingForSource
  )
    throw Error("원본 모델에서 보기를 연결하세요.");
  const all = session.snapshot().objects;
  const items: CanvasObject[] = [];
  let anchor = model;
  for (const [i, v] of which.entries()) {
    if (i % 2 === 0) anchor = model;
    const p = nextPosition(anchor, [...all, ...items], 396, 390);
    const view = block(
      "model",
      p.x,
      p.y,
      p.z,
      { ...preset(v), modelId: model.id },
      model.title + " · " + views[v],
    );
    view.width = 396;
    view.height = 390;
    items.push(view, cable(model, view, "model", "model"));
    anchor = view;
  }
  commit(session, items);
  return items;
}
export async function fromGame(session: DocumentSession, game: CanvasObject) {
  const current = checked(session, game),
    objects = session.snapshot().objects;
  const data = ade(current);
  if (data?.tool !== "game") throw Error("게임 화면을 선택하세요.");
  if (data.modelId) {
    const model = referenceIndex(objects).get(String(data.modelId));
    if (!model || ade(model)?.tool !== "model")
      throw Error("연결 모델이 삭제되었거나 접근할 수 없습니다.");
    return model;
  }
  const design = designSchema.parse(data.design ?? defaultDesign);
  const p = nextPosition(current, objects, 670, 494);
  const model = block(
    "model",
    p.x,
    p.y,
    p.z,
    { design, at: Date.now() },
    "루미 · 3D",
  );
  commit(session, [model, link(model, current, "depends")], () =>
    configure(session, current.id, { modelId: model.id }),
  );
  return model;
}
export async function applyToGame(
  session: DocumentSession,
  source: CanvasObject,
  game: CanvasObject,
) {
  const model = checked(session, source);
  const value = modelSchema.parse(ade(model));
  if (value.files || ade(model)?.viewer)
    throw Error("이 장면은 루미의 편집 가능한 모델을 사용합니다.");
  const input = ade(checked(session, game));
  if (input?.tool !== "game") throw Error("게임 화면을 선택하세요.");
  const { concept, palette, shape } = value.design;
  const previous = designSchema.parse(input.design ?? defaultDesign);
  const design = designSchema.parse({
    ...previous,
    concept,
    palette,
    shape,
    finish: value.finish ?? value.design.finish,
  });
  const refs = await versions([model]);
  checked(session, model);
  const player = checked(session, game);
  const old = edges(session.snapshot().objects).filter(
    (e) => e.relation === "depends" && e.to === game.id,
  );
  const obsolete = old.find(
    (e) => e.from === input.modelId && e.from !== model.id,
  );
  if (obsolete) assertExecution(session, obsolete.id);
  commit(
    session,
    old.some((e) => e.from === model.id)
      ? []
      : [link(model, player, "depends")],
    () => {
      configure(session, game.id, {
        modelId: model.id,
        design,
        sourceVersions: refs,
      });
      if (obsolete) session.objects.delete(obsolete.id);
    },
  );
}
