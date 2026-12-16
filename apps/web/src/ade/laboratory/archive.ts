import type { CanvasObject, DocumentSession } from "../../document";
import type { SurfaceProps } from "../types";
import { ade, canonical, commit, configure, link, record } from "../model";
import { archive, unpack, type Archive } from "../assets";
import { versions } from "../versions";
import { prepare } from "../operation";
import { channels } from "../channels/session";
import {
  capture,
  reproduce,
  reportText,
  type Recipe,
  type Study,
} from "./study";

export function pickSource(
  props: SurfaceProps,
  item: CanvasObject | undefined,
  recipe: Recipe,
) {
  const { all, owner } = prepare(props, item ? [item] : []).check();
  const prior = all.filter(
    (o) =>
      o.kind === "connector" &&
      o.data.study === owner.id &&
      o.data.toId === owner.id,
  );
  const remove = prior.filter((o) => o.data.fromId !== item?.id);
  if (remove.some((o) => o.data.locked))
    throw Error("원본 연결이 잠겨 있습니다.");
  const add = [];
  if (item && !prior.some((o) => o.data.fromId === item.id)) {
    const edge = link(item, owner, "transform");
    edge.data.study = owner.id;
    add.push(edge);
  }
  commit(props.session, add, () => {
    configure(props.session, owner.id, { sourceId: item?.id ?? "", recipe });
    remove.forEach((o) => props.session.objects.delete(o.id));
  });
}
export async function storeStudy(
  props: SurfaceProps,
  input: Study,
  signal: AbortSignal,
  current: () => boolean,
  source?: CanvasObject,
) {
  const { session, object, projectId } = props;
  const routes = channels(session)
    .list()
    .filter((l) => l.target === object.id);
  const ids = new Set(routes.flatMap((l) => [l.source, l.id]));
  const refs = props.objects.filter(
    (o) =>
      ids.has(o.id) ||
      o.id === source?.id ||
      (source &&
        o.kind === "connector" &&
        o.data.study === object.id &&
        o.data.toId === object.id &&
        o.data.fromId === source.id),
  );
  const { captured, check } = prepare(props, refs);
  const checkAll = () => {
    signal.throwIfAborted();
    const { owner } = check();
    if (
      !current() ||
      canonical(
        channels(session)
          .list()
          .filter((l) => l.target === object.id),
      ) !== canonical(routes)
    )
      throw Error("분석 중 입력이 변경되었습니다. 다시 실행하세요.");
    return owner;
  };
  const sourceVersions = await versions(captured);
  const snapshot = await capture(input);
  checkAll();
  const data = await archive(session, object.id, projectId, snapshot);
  const owner = checkAll();
  const { stats, errors, issues } = input.summary;
  const status = issues.length ? "failed" : "passed";
  const label = issues.length ? "실패" : "통과";
  const bundle = record(
    session,
    owner,
    ("분석 보고서 · " + input.settings.column + " · " + label).slice(0, 116),
    reportText(input).slice(0, 8000),
    {
      kind: "data-report",
      sourceVersions,
      inHistory: true,
      reportArchive: data,
      status,
      actor: session.auth.user.id,
      method: snapshot.method,
      measurements: { ...stats, errors },
      inputHash: snapshot.inputHash,
      outputHash: snapshot.outputHash,
    },
    refs.filter((o) => o.kind !== "connector"),
  );
  bundle[0].width = 506;
  bundle[0].height = 414;
  commit(session, bundle);
  return bundle[0];
}
export async function replayStudy(
  session: DocumentSession,
  item: CanvasObject,
  signal: AbortSignal,
) {
  const data = ade(item);
  if (data?.kind !== "data-report") throw Error("분석 보고서가 없습니다.");
  const raw = await unpack(session, data.reportArchive as Archive, signal);
  signal.throwIfAborted();
  const replay = await reproduce(raw);
  const snapshot = await capture(replay.result);
  const { stats, errors, issues } = replay.result.summary;
  const matches =
    data.inputHash === snapshot.inputHash &&
    data.outputHash === snapshot.outputHash &&
    canonical(data.measurements) === canonical({ ...stats, errors }) &&
    data.method === snapshot.method &&
    data.status === (issues.length ? "failed" : "passed") &&
    item.text === reportText(replay.result).slice(0, 8000);
  return {
    ...replay,
    identical: matches && replay.identical,
    passed: matches && replay.passed,
  };
}
