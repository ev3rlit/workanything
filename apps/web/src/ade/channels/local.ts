import { floor, measures, type Plan } from "../architecture/plan";
import { definitions, mode } from "../scenarios/schema";
import { evaluate, type Evaluation } from "../decisions/logic";
import {
  appendSamples,
  metrics,
  seriesKeys,
  type Trace,
} from "../live/profile";
import type {
  FrameBatch,
  Change,
  Definition,
  Endpoint,
  Status,
} from "@workanything/ade-sdk";
import type { CanvasObject } from "../../document";
import { assign, spec } from "../generator/spec";
import type { ToolSpec } from "@workanything/ade-sdk/tool";
import type { Output } from "../generator/compute";
import { ade, errorText } from "../model";
import {
  calculatorSettings,
  formulaSettings,
  parameters,
  measurements,
  tableSeries,
  publishedPorts,
} from "./contracts";
import type { CanvasChannels } from "./session";
export const statusLabel: Record<Status, string> = {
  unlinked: "연결 없음",
  waiting: "입력 대기",
  connected: "연결됨",
  stale: "측정 중지",
  denied: "권한 필요",
  incompatible: "포트 불일치",
  conflict: "입력 중복",
  cycle: "순환 연결",
  closed: "연결 끊김",
  invalid: "잘못된 값",
};
export type Snapshot = {
  plan?: Plan;
  scenario?: import("../scenarios/solve").Run;
  study?: ReturnType<typeof import("../laboratory/input").resolve>;
  decision?: Evaluation;
  trace?: Trace;
  estimate?: import("../planning/schedule").Estimate;
  inputs: Readonly<Record<string, Change<unknown>>>;
  issue?: string;
  series?: number[];
  generated?: { spec: ToolSpec; output: Output };
};
export const empty: Snapshot = { inputs: {} };
export class LocalNode {
  readonly type: string;
  get scenario() {
    return ade(this.item)?.scenario;
  }
  get view() {
    return (
      (this.type === "model" || this.type === "architecture") &&
      !!ade(this.item)?.viewer
    );
  }
  geometry(values?: { triangles: number; vertices: number; bones: number }) {
    if (this.closed || this.type !== "model" || this.view) return;
    if (ade(this.item)?.waitingForSource) values = undefined;
    for (const name of ["triangles", "vertices", "bones"] as const) {
      if (values) this.endpoint.publish(name, values[name]);
      else this.endpoint.clear(name);
    }
  }
  get recipe() {
    return spec(ade(this.item))?.kind;
  }
  private state: Snapshot = empty;
  private generation = 0;
  private lastValue?: number;
  value(n: number) {
    if (this.lastValue === n) return;
    this.lastValue = n;
    this.endpoint.publish("value", n);
  }
  private closed = false;
  private source?: CanvasObject;
  constructor(
    graph: Pick<CanvasChannels, "host" | "parameter">,
    private item: CanvasObject,
    readonly endpoint: Endpoint<Definition>,
    public key: string,
    private change: (id: string, state?: Snapshot) => void,
  ) {
    this.type = ade(item)?.tool ?? item.kind;
    if (this.type === "parameter")
      endpoint.handle("set", (raw, ctx) => {
        ctx.assertCurrent();
        graph.parameter(item.id, Number(raw), false);
        return raw;
      });
    for (const name of Object.keys(graph.host.ports(item.id)!.inputs))
      endpoint.subscribe(name, (message) => {
        if (this.closed) return;
        const updated: Partial<Snapshot> = {
          inputs: { ...this.state.inputs, [name]: message },
        };
        if (this.type === "profiler") {
          const { packet, status } = message;
          const trace = packet
            ? appendSamples(
                this.state.trace,
                packet.stream,
                packet.value as FrameBatch,
              )
            : status === "stale"
              ? this.state.trace
              : undefined;
          updated.trace = trace;
          if (trace !== this.state.trace || !packet) {
            for (const key of metrics) {
              const values =
                packet &&
                trace?.frames.flatMap((s) =>
                  s[key] === undefined ? [] : [s[key]],
                );
              if (values?.length)
                this.endpoint.publish(seriesKeys[key], values);
              else this.endpoint.clear(seriesKeys[key]);
            }
          }
        }
        if (this.type === "metric" && message.status !== "unlinked") {
          const previous = this.state.inputs[name]?.packet;
          const v = message.packet?.value;
          const history =
            previous?.stream === message.packet?.stream
              ? (this.state.series ?? [])
              : [];
          updated.series =
            typeof v === "number"
              ? [...history.slice(-119), v]
              : Array.isArray(v)
                ? v
                : undefined;
        } else if (this.type === "metric" && this.state.inputs[name]?.packet)
          updated.series = undefined;
        this.set(updated);
        if (this.type === "formula" || this.type === "math") this.evaluate();
        if (this.type === "generator") this.generate();
        if (this.type === "architecture") this.plan(this.draft);
        if (this.type === "scenario") this.simulate();
        if (this.type === "laboratory") this.study();
        if (this.type === "planning") this.estimate();
        if (this.type === "decision") this.decide();
      });
  }
  private set(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.change(this.item.id, this.state);
  }
  configure(item: CanvasObject, source?: CanvasObject) {
    this.item = item;
    this.source = source;
    try {
      if (this.type === "parameter") {
        const p = parameters.parse(ade(item));
        this.value(p.value);
        this.set({ issue: undefined });
      } else if (this.type === "model") {
        if (!this.view) {
          if (ade(item)?.waitingForSource) {
            this.endpoint.clear("model");
            this.geometry();
          } else this.endpoint.publish("model", { modelId: item.id });
        }
      } else if (this.type === "formula" || this.type === "math")
        this.evaluate();
      else if (this.type === "generator") this.generate();
      else if (this.type === "architecture") this.plan();
      else if (this.type === "scenario") this.simulate();
      else if (this.type === "laboratory") this.study();
      else if (this.type === "planning") this.estimate();
      else if (this.type === "decision") this.decide();
      else if (["table", "record", "database", "request"].includes(this.type)) {
        const data =
          this.type === "table"
            ? tableSeries(item)
            : this.type === "record"
              ? measurements(item)
              : publishedPorts(item);
        for (const [key, values] of Object.entries(data?.values ?? {}))
          this.endpoint.publish(key, values);
      }
    } catch (e) {
      if (this.type === "parameter") {
        this.lastValue = undefined;
        this.endpoint.clear("value");
      }
      this.set({ issue: errorText(e) });
    }
  }
  private decide() {
    const before = this.state.decision;
    try {
      const fields: Record<string, number> = {};
      for (const [name, change] of Object.entries(this.state.inputs)) {
        if (change.status === "unlinked") continue;
        if (
          change.status !== "connected" ||
          typeof change.packet?.value !== "number"
        )
          throw Error(name.toUpperCase() + " · " + statusLabel[change.status]);
        fields[name] = change.packet.value;
      }
      const data = ade(this.item);
      const decision = evaluate(data?.decision, data?.values, fields);
      const action = decision.choice.action;
      if (decision.value !== before?.value)
        this.endpoint.publish("value", decision.value);
      if (before?.choice.action !== action) {
        this.endpoint.publish("state", action);
        if (before) this.endpoint.publish("change", decision.value);
      }
      this.set({ decision, issue: undefined });
    } catch (error) {
      this.endpoint.clear("value");
      this.endpoint.clear("state");
      this.set({ decision: undefined, issue: errorText(error) });
    }
  }
  generate(override?: ToolSpec) {
    const recipe = override ?? spec(ade(this.item));
    if (!recipe || this.closed) return;
    const generation = ++this.generation;
    const { inputs } = this.state;
    const capable = !["palette", "sprites", "manager"].includes(recipe.kind);
    const source = this.source;
    const done = (issue: string) => {
      if (capable) {
        this.endpoint.clear("series");
        this.endpoint.clear("last");
      }
      this.set({ issue, generated: undefined });
    };
    const unavailable = Object.values(inputs).find(
      (c) => c.status !== "connected" && c.status !== "unlinked",
    );
    if (unavailable) {
      done(statusLabel[unavailable.status]);
      return;
    }
    const column = String(ade(this.item)?.column ?? "");
    void Promise.all([
      import("../generator/compute"),
      import("../workflow/data"),
    ])
      .then(([tools, table]) => {
        if (this.closed || generation !== this.generation) return;
        const fields: Record<string, number> = {};
        for (const [name, change] of Object.entries(inputs)) {
          if (
            change.status === "connected" &&
            typeof change.packet?.value === "number"
          )
            fields[name] = change.packet.value;
        }
        const current = assign(recipe, fields);
        const sheet =
          source?.kind === "table" ? table.published(source) : undefined;
        const output = tools.compute(current, {
          x: inputs.x?.packet?.value as number[] | undefined,
          sheet,
          column,
        });
        if (capable && output.samples && output.last !== undefined) {
          this.endpoint.publish("series", output.samples);
          this.endpoint.publish("last", output.last);
        }
        this.set({ issue: undefined, generated: { spec: current, output } });
      })
      .catch((e) => {
        if (!this.closed && generation === this.generation) done(errorText(e));
      });
  }
  private draft?: Plan;
  plan(draft?: Plan) {
    this.draft = draft;
    try {
      const input = this.state.inputs[this.view ? "plan" : "height"];
      if (this.view && (!input || input.status === "unlinked"))
        throw Error("연결된 평면도가 없습니다.");
      const linked = input && input.status !== "unlinked";
      if (linked && (input.status !== "connected" || !input.packet))
        throw Error(
          (this.view ? "평면도" : "층고") + " · " + statusLabel[input.status],
        );
      let plan = floor(
        this.view ? input!.packet!.value : (draft ?? ade(this.item)?.plan),
      );
      if (!this.view) {
        if (linked) plan = floor({ ...plan, heightM: input.packet!.value });
        this.endpoint.publish("plan", plan);
        for (const [name, value] of Object.entries(measures(plan)))
          this.endpoint.publish(name, value);
      }
      this.set({ plan, issue: undefined });
    } catch (error) {
      if (!this.view)
        for (const name of ["plan", "area", "volume", "count"])
          this.endpoint.clear(name);
      this.set({ plan: undefined, issue: errorText(error) });
    }
  }
  private simulate() {
    const token = ++this.generation,
      data = ade(this.item);
    const { inputs } = this.state;
    const name = mode(this.scenario);
    const schema = definitions[name];
    void import("../scenarios/solve")
      .then(({ solve }) => {
        if (this.closed || token !== this.generation) return;
        const args: Record<string, number> = {};
        for (const [key, message] of Object.entries(inputs)) {
          if (message.status === "unlinked") continue;
          if (
            message.status !== "connected" ||
            typeof message.packet?.value !== "number"
          )
            throw Error(
              schema.inputs[key]?.title + " · " + statusLabel[message.status],
            );
          args[key] = message.packet.value;
        }
        const scenario = solve(name, data?.["settings_" + name], args);
        for (const [key, value] of Object.entries(scenario.values))
          this.endpoint.publish(key, value);
        this.set({ scenario, issue: undefined });
      })
      .catch((error) => {
        if (this.closed || token !== this.generation) return;
        for (const key of Object.keys(schema.outputs)) this.endpoint.clear(key);
        this.set({ scenario: undefined, issue: errorText(error) });
      });
  }
  private study() {
    const token = ++this.generation,
      settings = ade(this.item);
    const inputs = this.state.inputs as import("../laboratory/input").Signals;
    const linked = !!inputs.samples && inputs.samples.status !== "unlinked";
    const source = this.source;
    void import("../laboratory/input")
      .then(({ resolve, outputs }) => {
        if (this.closed || this.generation !== token) return;
        const study = resolve(
          inputs,
          source,
          settings?.recipe,
          linked,
          settings?.sourceId,
        );
        for (const [key, value] of Object.entries(outputs(study.study))) {
          if (value === undefined) this.endpoint.clear(key);
          else this.endpoint.publish(key, value);
        }
        this.set({ study, issue: study.error || undefined });
      })
      .catch((error) => {
        if (this.closed || this.generation !== token) return;
        for (const key of [
          "mean",
          "median",
          "count",
          "sd",
          "passed",
          "errors",
          "samples",
        ])
          this.endpoint.clear(key);
        this.set({ study: undefined, issue: errorText(error) });
      });
  }
  private estimate() {
    const token = ++this.generation,
      settings = ade(this.item);
    const { inputs } = this.state;
    void import("../planning/schedule")
      .then(({ forecast }) => {
        if (this.closed || token !== this.generation) return;
        const args: Record<string, number> = {};
        for (const [key, change] of Object.entries(inputs)) {
          if (change.status === "unlinked") continue;
          if (
            change.status !== "connected" ||
            typeof change.packet?.value !== "number"
          )
            throw Error(statusLabel[change.status]);
          args[key] = change.packet.value;
        }
        const estimate = forecast(
          {
            requirements: settings?.requirements,
            capacity: settings?.capacity,
          },
          args,
        );
        for (const name of ["days", "cost", "complete", "effort"] as const)
          this.endpoint.publish(name, estimate[name]);
        if (estimate.slots.length)
          this.endpoint.publish(
            "durations",
            estimate.slots.map((s) => s.duration),
          );
        else this.endpoint.clear("durations");
        this.set({ estimate, issue: undefined });
      })
      .catch((error) => {
        if (this.closed || token !== this.generation) return;
        for (const name of ["days", "cost", "complete", "effort", "durations"])
          this.endpoint.clear(name);
        this.set({ estimate: undefined, issue: errorText(error) });
      });
  }
  private clear() {
    for (const name of ["samples", "last", "peak"]) this.endpoint.clear(name);
  }
  private evaluate() {
    const generation = ++this.generation;
    const settings = (
      this.type === "math" ? calculatorSettings : formulaSettings
    ).safeParse(ade(this.item));
    const { inputs } = this.state;
    const blocked = Object.values(inputs).find(
      (c) => !["connected", "unlinked"].includes(c.status),
    );
    if (!settings.success || blocked) {
      this.clear();
      this.set({
        issue: blocked
          ? statusLabel[blocked.status]
          : "식과 범위를 확인하세요.",
        series: undefined,
      });
      return;
    }
    const { data: p } = settings;
    void import("../math/expression")
      .then(({ series }) => {
        if (this.closed || generation !== this.generation) return;
        const values = inputs.x?.packet?.value as number[] | undefined;
        const x =
          values ??
          Array.from(
            { length: p.count },
            (_, i) => p.from + ((p.to - p.from) * i) / (p.count - 1),
          );
        const vars =
          this.type === "math"
            ? calculatorSettings.parse(ade(this.item))
            : { a: 1, b: 0, c: 0 };
        const a = Number(inputs.a?.packet?.value ?? vars.a),
          b = Number(inputs.b?.packet?.value ?? vars.b);
        const out = series(
          p.formula,
          x,
          this.type === "math"
            ? { a, b, c: Number(inputs.c?.packet?.value ?? vars.c) }
            : { a, b },
        );
        this.endpoint.publish("samples", out);
        this.endpoint.publish("last", out.at(-1)!);
        this.endpoint.publish("peak", Math.max(...out));
        this.set({ issue: undefined, series: out });
      })
      .catch((e) => {
        if (this.closed || generation !== this.generation) return;
        this.clear();
        this.set({ issue: errorText(e), series: undefined });
      });
  }
  dispose() {
    this.closed = true;
    this.generation++;
    this.endpoint.dispose();
    this.change(this.item.id);
  }
}
