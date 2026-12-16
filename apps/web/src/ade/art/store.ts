import type { CanvasObject } from "../../document";
import type { SurfaceProps } from "../types";
import {
  block,
  commit,
  configure,
  link,
  nextPosition,
  type Relation,
} from "../model";
import { reference } from "../assets";
import { referenceIndex, versions } from "../versions";
import { imageUrl, pixelsOf } from "./pixels";

export function imageSources({ objects, object }: SurfaceProps) {
  return [...referenceIndex(objects).values()].filter(
    (o) => o.id !== object.id && imageUrl(o),
  );
}
import { prepare } from "../operation";
export { prepare } from "../operation";
export async function importImage(
  props: SurfaceProps,
  file: File,
  signal: AbortSignal,
) {
  const { session, object, projectId } = props;
  const { check } = prepare(props);
  const pixels = await pixelsOf(file, signal);
  signal.throwIfAborted();
  const asset = await reference(
    session,
    object.id,
    projectId,
    file,
    file.name,
    true,
  );
  signal.throwIfAborted();
  check();
  const title = file.name.replace(/\.[^.]+$/, "").slice(0, 100);
  commit(session, [], () => {
    configure(session, object.id, {
      asset,
      kind: "original",
      width: pixels.width,
      height: pixels.height,
    });
    if (title) session.update(object.id, { title });
  });
}
export async function derived(
  props: SurfaceProps,
  file: Blob,
  options: {
    title: string;
    kind: string;
    inputs?: CanvasObject[];
    fields?: Record<string, unknown>;
    operation?: Relation;
    signal?: AbortSignal;
    validate?: () => void;
  },
) {
  const { session, projectId, object } = props;
  const { title, kind, fields, inputs, signal } = options;
  const { check, captured } = prepare(props, inputs);
  const pixels = await pixelsOf(file, signal);
  const sourceVersions = await versions(captured);
  signal?.throwIfAborted();
  check();
  options.validate?.();
  const asset = await reference(
    session,
    object.id,
    projectId,
    file,
    kind + ".png",
    true,
  );
  signal?.throwIfAborted();
  const { owner, all } = check();
  options.validate?.();
  const p = nextPosition(owner, all, 620, 512);
  const result = block(
    "art",
    p.x,
    p.y,
    p.z,
    {
      ...fields,
      kind,
      asset,
      sourceId: owner.id,
      sourceVersions,
      width: pixels.width,
      height: pixels.height,
      at: Date.now(),
    },
    title.slice(0, 112),
  );
  commit(session, [
    result,
    link(owner, result, options.operation ?? "derived"),
    ...captured.slice(1).map((o) => link(o, result, "reference")),
  ]);
  return result;
}
export function recordSources(props: SurfaceProps, ids: string[]) {
  const { all, owner } = prepare(props).check();
  const index = referenceIndex(all);
  const refs = ids.map((id) => index.get(id));
  if (
    ids.length > 24 ||
    new Set(ids).size !== ids.length ||
    refs.some((o) => !o || o.id === owner.id || !imageUrl(o))
  )
    throw Error("참조할 이미지를 확인하세요.");
  const wires = all.filter(
    (o) =>
      o.kind === "connector" &&
      o.data.artBoard === owner.id &&
      o.data.toId === owner.id,
  );
  const obsolete = wires.filter((w) => !ids.includes(String(w.data.fromId)));
  if (obsolete.some((w) => w.data.locked))
    throw Error("참조 연결이 잠겨 있습니다.");
  const added = refs
    .filter((o) => !wires.some((w) => w.data.fromId === o!.id))
    .map((o) => {
      const wire = link(o!, owner, "reference");
      wire.data.artBoard = owner.id;
      return wire;
    });
  commit(props.session, added, () => {
    configure(props.session, owner.id, { references: ids });
    for (const w of obsolete) props.session.objects.delete(w.id);
  });
}
