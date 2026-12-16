import { lazy, Suspense, useMemo, useRef, useState } from "react";
import {
  Box,
  Columns2,
  Download,
  Pin,
  RotateCcw,
  Rows2,
  Undo2,
  X,
} from "lucide-react";
import { useInput } from "../channels/signals";
import { channels } from "../channels/session";
import { ade, canonical, download, errorText } from "../model";
import { TextEntry, Workspace, updateFields } from "../workbench";
import { referenceIndex } from "../versions";
import type { SurfaceProps } from "../types";
import {
  area,
  divide,
  floor,
  merge,
  measures,
  neighbors,
  planSchema,
  resize,
  differences,
  type Axis,
  type Plan,
} from "./plan";
import { linkSpace, pin, exportPlan } from "./store";
import Drawing from "./Drawing";
import type { Orbit } from "./Space";
import "./architecture.css";

const Space = lazy(() => import("./Space"));
const original: Orbit = { yaw: -32, pitch: 43, scale: 1 };
const choices = { plan: "평면도", space: "공간 모델", compare: "설계 비교" };
const fmt = (n: number) => String(Number(n.toFixed(3)));
const delta = (n: number) => (n > 0 ? "+" + fmt(n) : fmt(n));
type Mode = keyof typeof choices;

export default function Architecture(props: SurfaceProps) {
  const {
    session,
    object,
    objects,
    data,
    editing,
    compact,
    readOnly,
    active,
    report,
    focusButton,
  } = props;
  const viewer = !!data.viewer;
  const graph = channels(session),
    { inputs, issue, plan } = useInput(props);
  const bound = inputs.height && inputs.height.status !== "unlinked";
  const [selected, select] = useState("");
  const [mode, choose] = useState<Mode>(viewer ? "space" : "plan");
  const [camera, change] = useState(original);
  const [busy, work] = useState(false);
  const [baseline, compare] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const source =
    viewer && inputs.plan?.status === "connected"
      ? graph.list().find((w) => w.target === object.id && w.input === "plan")
          ?.source
      : viewer
        ? undefined
        : object.id;
  const snapshots = useMemo(
    () =>
      source
        ? [...referenceIndex(objects).values()]
            .filter(
              (o) =>
                ade(o)?.kind === "floor-plan" && ade(o)?.sourceId === source,
            )
            .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at))
        : [],
    [objects, source],
  );
  const record = snapshots.find((o) => o.id === baseline) ?? snapshots[0];
  const before = record
    ? planSchema.safeParse(ade(record)?.plan).data
    : undefined;
  const frozen = readOnly || viewer || !active || busy;
  const enabled = !frozen && !compact;
  const view = editing ? mode : viewer ? "space" : "plan";
  const picked = editing
    ? plan?.rooms.find((r) => r.id === selected)
    : undefined;
  const base = canonical(data.plan ?? null);
  const drag = useRef<string | undefined>(undefined);
  function preview(next?: Plan) {
    if (next) {
      drag.current ??= base;
      if (drag.current !== base)
        throw Error("편집 중 원본이 바뀌었습니다. 벽을 다시 선택하세요.");
    } else drag.current = undefined;
    graph.previewFloor(object.id, next);
  }
  function save(next: Plan) {
    if (frozen) throw Error("평면도를 편집할 권한이 없습니다.");
    if (drag.current !== undefined && drag.current !== base)
      throw Error("편집 중 원본이 바뀌었습니다. 다시 시도하세요.");
    // A numeric channel temporarily overrides wall height. Horizontal edits
    // must never copy the incoming value into the stored drawing.
    const value = floor(
      bound ? { ...next, heightM: floor(data.plan).heightM } : next,
    );
    if (canonical(floor(data.plan)) !== canonical(value))
      updateFields(props, { plan: value });
    graph.sync();
    report("");
  }
  function run(action: () => void) {
    try {
      action();
    } catch (e) {
      report(errorText(e));
    }
  }
  async function freeze() {
    if (!plan || frozen) return;
    work(true);
    report("");
    try {
      compare(await pin(props, plan));
      select("");
      choose("compare");
    } catch (e) {
      report(errorText(e));
    } finally {
      work(false);
    }
  }
  async function send() {
    if (!plan || busy) return;
    work(true);
    report("");
    try {
      const svg = body.current?.querySelector<SVGSVGElement>(
        "svg.ade-floor-drawing",
      );
      if (view === "plan" && svg) exportPlan(svg, plan);
      else {
        const { exportSpace } = await import("./solid");
        const bytes = await exportSpace(plan);
        if (canonical(graph.read(object.id).plan) !== canonical(plan))
          throw Error("도면 또는 연결이 변경되었습니다. 다시 내보내세요.");
        download("space.glb", bytes);
      }
    } catch (e) {
      report(errorText(e));
    } finally {
      work(false);
    }
  }
  function split(axis: Axis) {
    if (!plan || !picked) return;
    const id = crypto.randomUUID();
    save(divide(plan, picked.id, axis, id));
    select(id);
  }
  function space(current: Plan, label: string, other: Plan = current) {
    return (
      <Suspense fallback={<progress aria-label="공간 모델 준비" />}>
        <Space
          {...{
            active,
            compact,
            editable: active && !compact && !readOnly,
            camera,
            change,
            plan: current,
            basis: other,
            label,
          }}
        />
      </Suspense>
    );
  }
  const options = before
    ? choices
    : { plan: choices.plan, space: choices.space };
  const metric = plan && measures(plan);
  const compareMode = view === "compare" && before;
  const format = view === "plan" ? "SVG" : "GLB";
  const adjacent = picked && plan ? neighbors(plan, picked) : [];
  const lost = view === "compare" && !before;
  return (
    <>
      {editing ? (
        <Workspace
          name="공간 보기"
          mode={mode}
          choices={lost ? choices : options}
          onChange={(value) => {
            choose(value);
            select("");
            report("");
          }}
        >
          {compareMode ? (
            <select
              aria-label="비교할 설계"
              value={record.id}
              onChange={(e) => compare(e.currentTarget.value)}
            >
              {snapshots.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {snapshots.length - i} · {s.title.split(" · ")[1]}
                </option>
              ))}
            </select>
          ) : null}
          {!viewer && plan && view === "plan" ? (
            <button
              disabled={frozen}
              onClick={() => run(() => linkSpace(props))}
              title="공간 모델 연결"
              aria-label="공간 모델 연결"
            >
              <Box size={16} />
            </button>
          ) : null}
          {!viewer && plan && !compareMode ? (
            <button
              disabled={frozen}
              onClick={() => void freeze()}
              title="기준안 저장"
              aria-label="기준안 저장"
            >
              <Pin size={16} />
            </button>
          ) : null}
          {plan &&
          view !== "plan" &&
          canonical(camera) !== canonical(original) ? (
            <button
              onClick={() => change(original)}
              title="시점 복원"
              aria-label="시점 복원"
            >
              <RotateCcw size={15} />
            </button>
          ) : null}
          {plan && !compareMode ? (
            <button
              disabled={busy}
              aria-label={format + " 내보내기"}
              title={format + " 내보내기"}
              onClick={() => void send()}
            >
              <Download size={16} />
            </button>
          ) : null}
          {focusButton}
        </Workspace>
      ) : null}
      <div className="ade-floor" ref={body}>
        {!plan ? (
          <div className="ade-floor-missing" role={issue ? "alert" : undefined}>
            {issue}
          </div>
        ) : lost ? (
          <div className="ade-floor-missing" role="alert">
            비교할 기준안을 찾을 수 없습니다.
          </div>
        ) : compareMode ? (
          <Compare
            before={before}
            after={plan}
            space={space}
            restore={
              frozen
                ? undefined
                : () =>
                    run(() => {
                      save(before);
                      choose("plan");
                      select("");
                    })
            }
            bound={!!bound}
          />
        ) : view === "space" ? (
          space(plan, "공간 모델")
        ) : (
          <>
            <Drawing
              {...{ plan, compact, report }}
              selected={picked?.id}
              choose={
                enabled && editing
                  ? (id) => select(id === selected ? "" : id)
                  : undefined
              }
              preview={enabled ? preview : undefined}
              save={enabled ? (next) => run(() => save(next)) : undefined}
            />
            {editing && !viewer && metric ? (
              <div className="ade-floor-fields">
                {picked ? (
                  <>
                    <TextEntry
                      key={picked.id}
                      label="방 이름"
                      limit={32}
                      value={picked.name}
                      report={report}
                      disabled={frozen}
                      save={(name) =>
                        save({
                          ...plan,
                          rooms: plan.rooms.map((r) =>
                            r === picked ? { ...r, name } : r,
                          ),
                        })
                      }
                    />
                    <output>{fmt(area(picked))} m²</output>
                    <button
                      aria-label="세로로 나누기"
                      title="세로로 나누기"
                      disabled={
                        frozen ||
                        picked.x1 - picked.x0 < 30 ||
                        plan.rooms.length >= 16
                      }
                      onClick={() => run(() => split("x"))}
                    >
                      <Columns2 size={17} />
                    </button>
                    <button
                      aria-label="가로로 나누기"
                      title="가로로 나누기"
                      disabled={
                        frozen ||
                        picked.z1 - picked.z0 < 30 ||
                        plan.rooms.length >= 16
                      }
                      onClick={() => run(() => split("z"))}
                    >
                      <Rows2 size={17} />
                    </button>
                    {adjacent.length ? (
                      <select
                        aria-label="합칠 방"
                        disabled={frozen}
                        value=""
                        onChange={(e) =>
                          run(() =>
                            save(merge(plan, picked.id, e.target.value)),
                          )
                        }
                      >
                        <option value="" disabled>
                          합치기
                        </option>
                        {adjacent.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <button
                      title="방 선택 해제"
                      aria-label="방 선택 해제"
                      onClick={() => select("")}
                    >
                      <X size={16} />
                    </button>
                  </>
                ) : (
                  <>
                    {(
                      [
                        ["x", "가로", plan.widthDm / 10],
                        ["z", "세로", plan.depthDm / 10],
                        ["height", "층고", plan.heightM],
                      ] as const
                    ).map(([axis, label, n]) => (
                      <div key={axis}>
                        <span>{label}</span>
                        {axis === "height" && bound ? (
                          <output aria-label="연결된 층고">{fmt(n)}</output>
                        ) : (
                          <TextEntry
                            label={label + " (m)"}
                            value={fmt(n)}
                            limit={9}
                            disabled={frozen}
                            report={report}
                            save={(text) => {
                              const value = Number(text);
                              save(
                                axis === "height"
                                  ? { ...plan, heightM: value }
                                  : resize(plan, axis, value),
                              );
                            }}
                          />
                        )}
                        <small>m</small>
                      </div>
                    ))}
                    <output aria-label="바닥 면적">
                      {fmt(metric.area)} m²
                    </output>
                  </>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
type Comparison = {
  before: Plan;
  after: Plan;
  space: (current: Plan, label: string, other: Plan) => React.ReactNode;
  restore?: () => void;
  bound: boolean;
};
function Compare({ before, after, space, restore, bound }: Comparison) {
  const a = measures(before),
    b = measures(after);
  const changes = differences(before, after);
  return (
    <section className="ade-floor-compare">
      <div className="ade-floor-pair">
        <figure>
          {space(before, "기준안", after)}
          <figcaption>
            기준안{" "}
            <span>
              {fmt(a.area)} m² · {fmt(a.volume)} m³
            </span>
          </figcaption>
        </figure>
        <figure>
          {space(after, "현재안", before)}
          <figcaption>
            현재{" "}
            <span>
              {fmt(b.area)} m² · {fmt(b.volume)} m³
            </span>
          </figcaption>
        </figure>
      </div>
      <div className="ade-floor-delta">
        <output aria-label="면적 변화">{delta(b.area - a.area)} m²</output>
        <output aria-label="부피 변화">{delta(b.volume - a.volume)} m³</output>
        {restore ? (
          <button
            disabled={canonical(before) === canonical(after)}
            onClick={restore}
            title={bound ? "연결된 층고 유지" : "기준안으로 복원"}
          >
            <Undo2 size={15} />
            {bound ? "평면만 복원" : "복원"}
          </button>
        ) : null}
      </div>
      <div className="ade-floor-room-delta">
        {changes.map(({ id, before: l, after: r, delta: n }) => (
          <span key={id}>
            {!l
              ? "추가 · "
              : !r
                ? "제거 · "
                : l.name !== r.name
                  ? l.name + " → "
                  : ""}
            {r?.name ?? l?.name}{" "}
            <b>{n ? delta(n) + " m²" : "위치·이름 변경"}</b>
          </span>
        ))}
      </div>
    </section>
  );
}
