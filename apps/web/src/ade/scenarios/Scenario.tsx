import { useMemo, useState } from "react";
import { Pin, Download } from "lucide-react";
import { useInput } from "../channels/signals";
import { channels } from "../channels/session";
import { TextEntry, Workspace, updateFields, setFields } from "../workbench";
import { Plot } from "../math/Plot";
import { fmt } from "../math/experiments";
import {
  ade,
  canonical,
  commit,
  current,
  download,
  errorText,
  record,
} from "../model";
import { prepare } from "../operation";
import { versions, referenceIndex } from "../versions";
import { definitions, fields, mode, names, parameters } from "./schema";
import { solve, netlist, asCsv, type Run } from "./solve";
import type { SurfaceProps } from "../types";
import "./scenario.css";

function Circuit({ run }: { run: Run }) {
  const { resistance: r, capacity: c, voltage: v } = run.params;
  return (
    <svg
      viewBox="0 0 330 122"
      className="ade-rc-schematic"
      role="img"
      aria-label={"저항 " + r + " Ω · 커패시터 " + c + " µF · 전원 " + v + " V"}
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d="M68 51V31H121l5 -8 10 16 10 -16 10 16 10 -16 10 16 5 -8H238V62M238 71V101H68V81" />
        <circle cx="68" cy="66" r="15" />
        <path d="M64 61h8m-4 -4v8m-4 6h8M221 62h34m-34 9h34M150 101v7m-13 0h26m-21 5h16m-11 5h6" />
        <path d="M238 31h66" stroke="var(--ade-accent)" />
      </g>
      <g fill="var(--ade-accent)">
        <circle cx="238" cy="31" r="3.5" />
        <circle cx="304" cy="31" r="3.5" />
      </g>
      <text x="44" y="70" textAnchor="end">
        {v} V
      </text>
      <text x="151" y="13" textAnchor="middle">
        {r} Ω
      </text>
      <text x="262" y="71">
        {c} µF
      </text>
      <text x="304" y="19" textAnchor="end">
        Vout
      </text>
    </svg>
  );
}
function short(v: number) {
  return Math.abs(v) >= 1e5 ? String(Number(v.toPrecision(5))) : fmt(v);
}
function Trace({
  run,
  pin,
  curve,
  interactive,
  compact,
}: {
  run: Run;
  pin?: Run;
  curve: string;
  interactive: boolean;
  compact: boolean;
}) {
  const { outputs } = definitions[run.model];
  const x = run.values[run.axis] as number[];
  const y = run.values[curve] as number[];
  const label = outputs[curve].title ?? curve;
  const other =
    pin && canonical(pin.values[pin.axis]) === canonical(x)
      ? (pin.values[curve] as number[])
      : undefined;
  const lines = [
    { y, label },
    ...(other ? [{ y: other, label: "비교 기준" }] : []),
  ];
  return (
    <div className="ade-scenario-trace">
      {!compact && run.model === "rc" ? <Circuit run={run} /> : null}
      <div className="ade-scenario-chart">
        {!compact ? (
          <div>
            <span>
              {label} {outputs[curve].unit}
            </span>
            {other ? <span className="ade-scenario-key">기준</span> : null}
            <span>
              {outputs[run.axis].title} {outputs[run.axis].unit}
            </span>
          </div>
        ) : null}
        <Plot
          x={x}
          series={lines}
          interactive={interactive}
          label={label + " 그래프"}
          marks={!compact}
        />
      </div>
      {!compact ? (
        <dl>
          {Object.entries(run.values).map(([key, v]) =>
            typeof v === "number" ? (
              <div key={key}>
                <dt>{outputs[key].title}</dt>
                <dd>
                  {short(v)} {outputs[key].unit}
                  {pin && typeof pin.values[key] === "number" ? (
                    <small>
                      {v > pin.values[key] ? "+" : ""}
                      {short(v - pin.values[key])}
                    </small>
                  ) : null}
                </dd>
              </div>
            ) : null,
          )}
        </dl>
      ) : null}
    </div>
  );
}
export default function Scenario(props: SurfaceProps) {
  const {
    object,
    data,
    session,
    objects,
    editing,
    compact,
    readOnly,
    focusButton,
    report,
    active,
  } = props;
  const { scenario, issue, inputs } = useInput(props);
  const [overlay, compare] = useState("");
  const [field, select] = useState("samples");
  const [busy, work] = useState(false);
  const graph = channels(session);
  const m = mode(data.scenario);
  const model = definitions[m];
  const key = "settings_" + m;
  const latest = session.objects.has(object.id)
    ? ade(current(session, object.id))
    : undefined;
  const pending =
    m !== mode(latest?.scenario) ||
    canonical(data[key]) !== canonical(latest?.[key]);
  const run = useMemo(() => {
    if (pending || scenario?.model !== m) return;
    const linked: Record<string, number> = {};
    for (const [id, message] of Object.entries(inputs)) {
      if (message.status === "unlinked") continue;
      if (
        message.status !== "connected" ||
        typeof message.packet?.value !== "number"
      )
        return;
      linked[id] = message.packet.value;
    }
    try {
      if (
        canonical(scenario.params) ===
        canonical(parameters(m, data[key], linked))
      )
        return scenario;
    } catch {
      return;
    }
  }, [data, key, m, inputs, pending, scenario]);
  const curve = run?.curves.includes(field) ? field : "samples";
  const all = useMemo(
    () =>
      [...referenceIndex(objects).values()]
        .filter(
          (o) =>
            ade(o)?.kind === "scenario-run" &&
            ade(o)?.sourceId === object.id &&
            ade(o)?.scenario === m,
        )
        .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at)),
    [objects, object.id, m],
  );
  const selected = all.find((o) => o.id === overlay);
  const pin = useMemo(() => {
    if (!selected) return;
    try {
      return solve(m, ade(selected)?.settings);
    } catch {
      return;
    }
  }, [m, selected]);
  const disabled = readOnly || busy || !active;
  const args = fields(m);
  const stored = data[key] as Record<string, unknown> | undefined;
  const diagram = run ? (
    <Trace
      run={run}
      pin={pin}
      curve={curve}
      compact={compact}
      interactive={editing}
    />
  ) : null;
  if (!editing)
    return (
      <div className="ade-scenario-preview">
        {issue ? <small>{issue}</small> : diagram}
      </div>
    );
  function saveParam(name: string, value: string) {
    if (!value.trim() || !Number.isFinite(Number(value)))
      throw Error("숫자를 입력하세요.");
    const next = parameters(m, { ...stored, [name]: Number(value) });
    updateFields(props, { [key]: next });
    // The graph can finish after the local write. Suppress actions from the former curve.
    graph.sync();
  }
  async function save() {
    if (!run || disabled) return;
    report("");
    work(true);
    try {
      const wires = graph.list().filter((o) => o.target === object.id);
      const ids = new Set(wires.flatMap((o) => [o.source, o.id]));
      const refs = objects.filter((o) => ids.has(o.id));
      const { captured, check } = prepare(props, refs);
      const sourceVersions = await versions(captured);
      const { owner } = check();
      if (
        canonical(graph.list().filter((o) => o.target === object.id)) !==
          canonical(wires) ||
        canonical(graph.read(object.id).scenario) !== canonical(run)
      )
        throw Error("입력이 바뀌었습니다. 다시 시도하세요.");
      const summary = Object.entries(run.values).filter(
        ([, v]) => typeof v === "number",
      );
      const measurement = summary.map(
        ([k, v]) =>
          model.outputs[k].title +
          " " +
          short(v as number) +
          (model.outputs[k].unit ?? ""),
      );
      const text = [
        ...args.map(
          (f) => f.title + " " + run.params[f.key] + " " + (f.unit ?? ""),
        ),
        "",
        ...measurement,
      ].join("\n");
      const result = record(
        session,
        owner,
        names[m] + " · " + measurement[0],
        text,
        {
          kind: "scenario-run",
          scenario: m,
          settings: run.params,
          method: "workanything.simulation.v1",
          sourceVersions,
          measurements: Object.fromEntries(summary),
          inHistory: true,
        },
        refs.filter((o) => o.kind !== "connector"),
      );
      commit(session, result);
      compare(result[0].id);
    } catch (e) {
      report(errorText(e));
    } finally {
      work(false);
    }
  }
  return (
    <>
      <Workspace
        name="실험 모델"
        choices={names}
        mode={m}
        disabled={disabled}
        onChange={(scenario) => {
          if (
            graph
              .list()
              .some((w) => w.target === object.id || w.source === object.id)
          ) {
            report("다른 모델로 바꾸려면 기존 연결을 먼저 해제하세요.");
            return;
          }
          if (setFields(props, { scenario })) {
            compare("");
            select("samples");
          }
        }}
      >
        {all.length ? (
          <select
            aria-label="비교 기준"
            value={selected?.id ?? ""}
            onChange={(e) => compare(e.target.value)}
          >
            <option value="">현재 값</option>
            {all.map((o, i) => (
              <option key={o.id} value={o.id}>
                {all.length - i} · {o.title.split(" · ")[1]}
              </option>
            ))}
          </select>
        ) : null}
        {run ? (
          <>
            <select
              aria-label="표시 계열"
              value={curve}
              onChange={(e) => select(e.target.value)}
            >
              {run.curves.map((f) => (
                <option key={f} value={f}>
                  {model.outputs[f].title}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="비교 기준 저장"
              title="비교 기준 저장"
              disabled={disabled}
              onClick={() => void save()}
            >
              <Pin size={15} />
            </button>
            <label className="ade-scenario-download" title="내보내기">
              <Download size={15} />
              <select
                aria-label="실험 내보내기"
                value=""
                onChange={(e) => {
                  if (e.target.value === "csv")
                    download(m + ".csv", asCsv(run), "text/csv;charset=utf-8");
                  if (e.target.value === "spice" && m === "rc")
                    download("rc.cir", netlist(run.params), "text/plain");
                }}
              >
                <option value="" disabled>
                  내보내기
                </option>
                <option value="csv">CSV</option>
                {m === "rc" ? <option value="spice">SPICE</option> : null}
              </select>
            </label>
          </>
        ) : null}
        {focusButton}
      </Workspace>
      <div className="ade-scenario-layout">
        <div className="ade-scenario-fields" key={m}>
          {args.map((f) => {
            const message = inputs[f.key];
            const bound = message && message.status !== "unlinked";
            return (
              <div key={f.key}>
                <span>
                  {f.title} {f.unit ? <small>{f.unit}</small> : null}
                </span>
                {bound ? (
                  <output aria-label={f.title}>
                    {message.status === "connected"
                      ? String(message.packet?.value)
                      : "—"}
                  </output>
                ) : (
                  <TextEntry
                    value={String(stored?.[f.key] ?? f.value)}
                    label={f.title!}
                    limit={22}
                    report={report}
                    disabled={disabled}
                    save={(next) => saveParam(f.key, next)}
                  />
                )}
              </div>
            );
          })}
          {m === "flow" ? <small>월복리 · 매월 말 순유입 반영</small> : null}
        </div>
        {issue ? (
          <div role="alert" className="ade-error">
            {issue}
          </div>
        ) : (
          <div className="ade-scenario-result">
            {diagram}
            {pin &&
            run &&
            canonical(pin.values[run.axis]) !==
              canonical(run.values[run.axis]) ? (
              <small>가로축이 달라 결과값만 비교합니다.</small>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
}
