import { useState, type DragEvent } from "react";
import {
  ArrowUpRight,
  BookmarkPlus,
  ChevronRight,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { z } from "zod";
import { canonical, ade } from "../model";
import { Diagram } from "../Diagram";
import { checkGraph } from "../graphLayout";
import { TextEntry, updateFields } from "../workbench";
import { Select } from "../widgets";
import { revealObject } from "../../objectSearch";
import { useInput } from "../channels/signals";
import {
  capacity,
  lanes,
  schedule,
  requirements,
  arrows,
  type Capacity,
  type Estimate,
} from "./schedule";
import { AddTask } from "./Requirements";
import { saveEstimate, type Product } from "./store";

const states = Object.keys(lanes) as (keyof typeof lanes)[];
const money = (n: number) => n.toLocaleString("ko-KR") + "원";
export function Board({ product }: { product: Product }) {
  const { rows, edit, select, props, attempt } = product;
  const [over, set] = useState<string>();
  const [drag, track] = useState<string>();
  function drop(e: DragEvent, lane: keyof typeof lanes) {
    e.preventDefault();
    set(undefined);
    if (
      props.readOnly ||
      !drag ||
      e.dataTransfer.getData("application/x-wa-task") !== drag
    )
      return;
    attempt(() => edit({ lane }, drag));
    track(undefined);
  }
  return (
    <>
      <AddTask product={product} />
      <div className="product-board">
        {states.map((lane, i) => {
          const group = rows.filter((row) => row.lane === lane);
          return (
            <section
              key={lane}
              aria-label={lanes[lane]}
              data-active={over === lane}
              onDragOver={(e) => {
                if (!props.readOnly && drag) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  set(lane);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  set(undefined);
              }}
              onDrop={(e) => drop(e, lane)}
            >
              <div>
                {lanes[lane]} <small>{group.length}</small>
              </div>
              {group.map((row) => (
                <button
                  key={row.id}
                  aria-label={row.title}
                  aria-pressed={product.item?.id === row.id}
                  draggable={!props.readOnly}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData("application/x-wa-task", row.id);
                    e.dataTransfer.effectAllowed = "move";
                    track(row.id);
                  }}
                  onDragEnd={() => {
                    set(undefined);
                    track(undefined);
                  }}
                  onKeyDown={(e) => {
                    if (
                      props.readOnly ||
                      !["ArrowLeft", "ArrowRight"].includes(e.key)
                    )
                      return;
                    const next = states[i + (e.key === "ArrowRight" ? 1 : -1)];
                    if (!next) return;
                    e.preventDefault();
                    const surface = e.currentTarget.closest(".product-board");
                    attempt(() => edit({ lane: next }, row.id));
                    requestAnimationFrame(() =>
                      surface
                        ?.querySelector<HTMLButtonElement>(
                          'button[data-task="' + CSS.escape(row.id) + '"]',
                        )
                        ?.focus(),
                    );
                  }}
                  aria-keyshortcuts="ArrowLeft ArrowRight"
                  data-task={row.id}
                  title={row.title + " · ← → 이동"}
                  onClick={() => select(row.id, "requirements")}
                >
                  <span>
                    <i data-priority={row.priority} />
                    {row.title}
                  </span>
                  <small>
                    {[row.owner, row.effort + "일"].filter(Boolean).join(" · ")}
                  </small>
                </button>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
export function Gantt({
  product,
  estimate,
  preview = false,
}: {
  product: Product;
  estimate: Estimate;
  preview?: boolean;
}) {
  const { item, rows, select } = product;
  if (!estimate.slots.length) return null;
  return (
    <div className="product-gantt" aria-label="작업 일정">
      <div>
        <small>{estimate.config.start}</small>
        <small>{estimate.finish}</small>
      </div>
      {estimate.slots.map((s) => {
        const row = rows.find((r) => r.id === s.id);
        return (
          <button
            key={s.id}
            type="button"
            disabled={preview}
            aria-pressed={item?.id === s.id}
            onClick={() => select(s.id)}
            aria-label={s.title + " " + s.from + " ~ " + s.to}
            title={
              s.title + " · " + s.from + " ~ " + s.to + " · " + money(s.cost)
            }
          >
            <span>{s.title}</span>
            <i
              style={{
                left: (s.start / estimate.days) * 100 + "%",
                width: (s.duration / estimate.days) * 100 + "%",
              }}
              data-lane={row?.lane}
            />
          </button>
        );
      })}
    </div>
  );
}
function Totals({ estimate, prior }: { estimate: Estimate; prior?: Estimate }) {
  return (
    <dl className="product-totals">
      {(
        [
          ["비용", "cost", "원"],
          ["작업일", "days", "일"],
          ["투입량", "effort", "인일"],
        ] as const
      ).map(([label, k, unit]) => {
        const delta = prior && estimate[k] - prior[k];
        return (
          <div key={k}>
            <dt>{label}</dt>
            <dd>
              <output aria-label={label}>
                {estimate[k].toLocaleString("ko-KR") + unit}
              </output>
              {delta !== undefined ? (
                <small data-diff={Math.sign(delta)}>
                  {delta > 0 ? "+" : ""}
                  {delta.toLocaleString("ko-KR") + unit}
                </small>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
export function Timeline({ product }: { product: Product }) {
  const { props, index, item, attempt, edit, rows } = product;
  const { estimate, inputs, issue } = useInput(props);
  const [pinned, select] = useState("");
  const [saving, busy] = useState(false);
  const stored =
    capacity.safeParse(props.data.capacity ?? {}).data ?? capacity.parse({});
  const runs = [...index.values()]
    .filter(
      (o) =>
        ade(o)?.sourceId === props.object.id &&
        ade(o)?.kind === "product-estimate",
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const chosen = runs.find((o) => o.id === pinned) ?? runs[0];
  const previous = ade(chosen);
  let prior: Estimate | undefined;
  if (previous) {
    try {
      const checked = previous.estimate as Estimate;
      const again = schedule(
        requirements(previous.requirements),
        checked.config,
      );
      if (canonical(again) === canonical(checked)) prior = again;
    } catch {
      /* Incomplete records are never used as a baseline. */
    }
  }
  function field(key: keyof Capacity, label: string, step: number) {
    const value = estimate?.config[key] ?? stored[key];
    const input = inputs[key];
    return (
      <label key={key}>
        {label}
        <input
          type={key === "start" ? "date" : "number"}
          key={key + String(value)}
          aria-label={label}
          required
          defaultValue={value}
          step={step}
          disabled={props.readOnly || (!!input && input.status !== "unlinked")}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.value = String(value);
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const node = e.currentTarget;
            const next = key === "start" ? node.value : node.valueAsNumber;
            if (value === next) return;
            const parsed = capacity.safeParse({ ...stored, [key]: next });
            if (!parsed.success) {
              node.value = String(value);
              props.report(label + " 범위를 확인하세요.");
              return;
            }
            attempt(() => updateFields(props, { capacity: parsed.data }));
          }}
        />
      </label>
    );
  }
  return (
    <>
      <div className="ade-row product-fields">
        {field("start", "시작일", 1)}
        {field("people", "인원", 1)}
        {field("rate", "일 단가", 10000)}
        {field("buffer", "예비 %", 5)}
        {field("fixed", "고정비", 10000)}
      </div>
      {issue ? <span role="alert">{issue}</span> : null}
      {estimate ? (
        <>
          <Totals estimate={estimate} prior={prior} />
          <Gantt estimate={estimate} product={product} />
          {item ? (
            <div className="ade-row product-duration">
              <strong>{item.title}</strong>
              <input
                key={item.id + item.effort}
                type="number"
                aria-label="기간 변경"
                min={1}
                max={3650}
                defaultValue={item.effort}
                disabled={props.readOnly}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  if (e.currentTarget.validity.valid && e.currentTarget.value)
                    attempt(() => edit({ effort: e.target.valueAsNumber }));
                  else e.target.value = String(item.effort);
                }}
              />
              <small>인일</small>
              <small>
                {estimate.slots.find((s) => s.id === item.id)?.from} ~{" "}
                {estimate.slots.find((s) => s.id === item.id)?.to}
              </small>
            </div>
          ) : null}
          <div className="ade-row">
            {runs.length ? (
              <>
                <select
                  aria-label="비교 기준"
                  value={chosen.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title +
                        " · " +
                        r.text +
                        " · " +
                        new Date(Number(ade(r)?.at)).toLocaleTimeString()}
                    </option>
                  ))}
                </select>
                <button
                  aria-label="비교 원본"
                  title="비교 원본"
                  onClick={() => revealObject(chosen.id, true, true)}
                >
                  <ArrowUpRight size={14} />
                </button>
              </>
            ) : null}
            <button
              disabled={props.readOnly || saving || !rows.length}
              onClick={() =>
                attempt(async () => {
                  busy(true);
                  try {
                    select(await saveEstimate(product, estimate));
                  } finally {
                    busy(false);
                  }
                })
              }
            >
              <BookmarkPlus size={14} />
              조건 저장
            </button>
          </div>
          {previous && !prior ? (
            <small role="alert">
              과거 조건으로 다시 계산한 결과가 다릅니다.
            </small>
          ) : null}
          <details>
            <summary>산정 기준</summary>
            <p>
              선행 작업이 끝난 뒤 빈 인원에게 배정합니다. 같은 담당자는 동시에
              배정하지 않습니다. 토·일은 제외하며 공휴일은 계산에 넣지 않습니다.
              작업마다 예비 비율을 더해 일 단위로 올리고, 투입 인일에 단가를
              곱한 뒤 고정비를 더합니다.
            </p>
            {prior ? (
              <p>
                {prior.config.start} · {prior.config.people}명 ·{" "}
                {money(prior.config.rate)}/일 · 예비 {prior.config.buffer}% ·
                고정비 {money(prior.config.fixed)}
              </p>
            ) : null}
          </details>
        </>
      ) : null}
    </>
  );
}

const unit = z.string().min(1).max(180);
const scene = z.object({
  id: unit,
  title: z.string().trim().min(1).max(140),
  note: z.string().max(2000),
  parents: z.array(unit).max(60),
  resource: unit.optional(),
  requirement: unit.optional(),
  category: z
    .enum([
      "step",
      "decision",
      "storage",
      "actor",
      "service",
      "client",
      "topic",
    ])
    .default("step"),
});
const scenes = z.array(scene).max(100);
type Scene = z.infer<typeof scene>;
const types = {
  step: "단계",
  decision: "분기",
  storage: "저장소",
  actor: "사용자",
  service: "서비스",
  client: "클라이언트",
  topic: "주제",
};
const graphName = {
  mind: "마인드맵",
  flow: "서비스 흐름",
  architecture: "아키텍처",
};
export function MapEditor({
  product,
  mode,
}: {
  product: Product;
  mode: keyof typeof graphName;
}) {
  const { rows, props, attempt, index } = product;
  const { data, readOnly, report } = props;
  const [selected, choose] = useState("");
  const [title, set] = useState("");
  const [asChild, connect] = useState(true);
  const [type, pick] = useState<Scene["category"]>(
    mode === "mind" ? "topic" : mode === "flow" ? "step" : "service",
  );
  const parsed = scenes.safeParse(data[mode] ?? []);
  const nodes = parsed.data ?? [];
  const current = nodes.find((n) => n.id === selected) ?? nodes[0];
  const links = (nodes: Scene[]) =>
    nodes.flatMap((n) => n.parents.map((from) => ({ from, to: n.id })));
  function save(next: Scene[]) {
    checkGraph(next, links(next), mode !== "mind");
    updateFields(props, { [mode]: scenes.parse(next) });
  }
  function patch(changes: Partial<Scene>) {
    save(nodes.map((n) => (current === n ? { ...n, ...changes } : n)));
  }
  if (!parsed.success)
    return <small role="alert">관계도 내용을 확인하세요.</small>;
  return (
    <>
      {nodes.length ? (
        <Diagram
          label={graphName[mode]}
          nodes={nodes.map((n) => ({
            id: n.id,
            title: n.title,
            detail: n.resource
              ? (index.get(n.resource)?.title ?? "연결 끊김")
              : types[n.category],
          }))}
          links={links(nodes)}
          current={current?.id}
          choose={choose}
        />
      ) : null}
      {!readOnly ? (
        <form
          className="ade-row product-create"
          onSubmit={(e) => {
            e.preventDefault();
            attempt(() => {
              const id = crypto.randomUUID();
              if (!title.trim()) throw Error("항목 이름을 적어 주세요.");
              save([
                ...nodes,
                {
                  id,
                  title: title.trim(),
                  note: "",
                  category: type,
                  parents: current && asChild ? [current.id] : [],
                },
              ]);
              choose(id);
              set("");
            });
          }}
        >
          {current ? (
            <label>
              <input
                type="checkbox"
                aria-label="현재 항목에서 연결"
                checked={asChild}
                onChange={(e) => connect(e.target.checked)}
              />
              <ChevronRight size={13} />
            </label>
          ) : null}
          <input
            placeholder="새 항목"
            aria-label="새 관계 항목"
            maxLength={140}
            value={title}
            onChange={(e) => set(e.target.value)}
            required
          />
          <Select
            name="새 항목 유형"
            choices={types}
            value={type}
            change={pick}
          />
          <button title="항목 추가" aria-label="항목 추가">
            <Plus size={15} />
          </button>
        </form>
      ) : null}
      {current ? (
        <section className="product-map-edit" key={current.id}>
          <div className="ade-row">
            <TextEntry
              label="관계 항목 이름"
              report={report}
              disabled={readOnly}
              value={current.title}
              limit={140}
              save={(title) => patch({ title })}
            />
            <Select
              name="관계 항목 유형"
              choices={types}
              value={current.category}
              disabled={readOnly}
              change={(category) => attempt(() => patch({ category }))}
            />
            {!readOnly ? (
              <button
                aria-label="항목 삭제"
                onClick={() =>
                  attempt(() =>
                    save(
                      nodes
                        .filter((n) => n !== current)
                        .map((n) => ({
                          ...n,
                          parents: n.parents.filter((p) => p !== current.id),
                        })),
                    ),
                  )
                }
              >
                <Trash2 size={14} />
              </button>
            ) : null}
          </div>
          <TextEntry
            label="메모"
            placeholder="메모"
            lines={2}
            value={current.note}
            limit={2000}
            report={report}
            disabled={readOnly}
            save={(note) => patch({ note })}
          />
          <div className="ade-row">
            <select
              value=""
              aria-label="관계 추가"
              disabled={readOnly}
              onChange={(e) =>
                attempt(() =>
                  patch({ parents: [...current.parents, e.target.value] }),
                )
              }
            >
              <option disabled value="">
                들어오는 연결
              </option>
              {nodes
                .filter((n) => n !== current && !current.parents.includes(n.id))
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
            </select>
            {current.parents.map((id) => (
              <button
                key={id}
                disabled={readOnly}
                onClick={() =>
                  attempt(() =>
                    patch({ parents: current.parents.filter((i) => i !== id) }),
                  )
                }
              >
                {nodes.find((o) => o.id === id)?.title}
                <X size={13} />
              </button>
            ))}
          </div>
          <div className="ade-row">
            <select
              aria-label="관계 요구사항"
              value={current.requirement ?? ""}
              disabled={readOnly}
              onChange={(e) =>
                attempt(() =>
                  patch({ requirement: e.target.value || undefined }),
                )
              }
            >
              <option value="">요구사항</option>
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
            <select
              aria-label="구현 연결"
              value={current.resource ?? ""}
              disabled={readOnly}
              onChange={(e) =>
                attempt(() => patch({ resource: e.target.value || undefined }))
              }
            >
              <option value="">오브젝트</option>
              {[...index.values()]
                .filter(
                  (o) => o.id !== props.object.id && o.kind !== "connector",
                )
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
            </select>
            {current.resource ? (
              <button
                aria-label="구현 열기"
                disabled={!index.has(current.resource)}
                onClick={() => revealObject(current.resource!, false, true)}
              >
                <ArrowUpRight size={14} />
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
export function Journey({ product }: { product: Product }) {
  const { rows, item, select } = product;
  if (!rows.length) return <AddTask product={product} />;
  return (
    <>
      <Diagram
        label="사용자 여정"
        nodes={rows.map((r) => ({
          id: r.id,
          title: r.title,
          detail: r.story || lanes[r.lane],
        }))}
        links={
          arrows(rows).length
            ? arrows(rows)
            : rows.slice(1).map((r, i) => ({ from: rows[i].id, to: r.id }))
        }
        current={item?.id}
        choose={select}
      />
      {item ? (
        <>
          <strong>{item.title}</strong>
          <p>{item.story}</p>
          <p>{item.criteria}</p>
          <div className="ade-row">
            <button onClick={() => select(item.id, "requirements")}>
              요구사항 열기
            </button>
            {item.screens.map((id) => (
              <button
                key={id}
                disabled={!product.index.has(id)}
                onClick={() => revealObject(id, false, true)}
              >
                {product.index.get(id)?.title}
                <ArrowUpRight size={13} />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
