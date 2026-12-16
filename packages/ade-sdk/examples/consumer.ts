import { compileDecision } from "@workanything/ade-sdk/decision";
const thermostat = compileDecision(
  {
    rules: [
      {
        id: "cold",
        all: [{ field: "temperature", op: "lt", value: 18 }],
        then: "heat",
      },
    ],
    otherwise: "off",
  },
  { actions: ["off", "heat"], fields: { temperature: [-40, 60] } },
);
if (thermostat.decide({ temperature: 16 }).action !== "heat")
  throw Error("Unexpected transition");
import { compileScalarGraph } from "@workanything/ade-sdk/graph";
const sample = compileScalarGraph(
  {
    nodes: [
      { id: "axis", op: "v" },
      { id: "bands", op: "wave", inputs: ["axis"] },
    ],
    output: "bands",
  },
  4,
);
if (Math.abs(sample.sample(0, 1 / 16) - 1) > 1e-10)
  throw Error("Invalid scalar field");
import { definePackage, packageFile } from "@workanything/ade-sdk/catalog";
const scale = definePackage({
  id: "sample.scale",
  version: "1.2.0",
  title: "Motion",
  component: { kind: "integration", scale: 2, offset: 0.2 },
});
const publication = await packageFile(scale);
if (!/^[a-f0-9]{64}$/.test(publication.digest)) throw Error("Invalid hash");
if (scale.component.kind !== "integration" || scale.component.offset !== 0.2)
  throw Error("Invalid catalog");
import {
  definePorts,
  standard,
  manifestPorts,
  numericInput,
} from "@workanything/ade-sdk";
import { ChannelHost, type Activity } from "@workanything/ade-sdk/host";
import { create } from "./meter.js";
import { defineTool, experienceCurve } from "@workanything/ade-sdk/tool";
const recipe = defineTool("experience", "Progression", {
  values: { levels: 4 },
});
const experience = experienceCurve(recipe).map((row) => row.required);
if (false) {
  // @ts-expect-error experience tools have no image dimensions
  defineTool("experience", "Invalid", { values: { columns: 2 } });
}
const host = new ChannelHost({
  allow: (link) => link.source === "speed" && link.target === "instrument",
});
const speed = host.mount(
  "speed",
  definePorts({
    inputs: {},
    outputs: { value: standard.number, set: standard.setNumber },
  }),
);
const instrument = host.mount(
  "instrument",
  definePorts({
    inputs: {
      value: numericInput({ min: 0, max: 20, step: 0.5, value: 4 }),
      apply: standard.setNumber,
    },
    outputs: {},
  }),
);
const value = {
  source: "speed",
  target: "instrument",
  output: "value",
  input: "value",
  id: "wire",
  mode: "state",
  contract: "wa.number/v1",
} as const;
speed.handle("set", (n, c) => {
  c.assertCurrent();
  speed.publish("value", n);
  return n;
});
host.configure([
  value,
  {
    ...value,
    id: "adjust",
    output: "set",
    input: "apply",
    mode: "command",
    contract: "wa.set-number/v1",
  },
]);
const activity: Activity[] = [];
const stop = ["wire", "adjust"].map((id) =>
  host.watchActivity(id, (kind) => activity.push(kind)),
);
speed.publish("value", 12.5);
const log: number[] = [];
instrument.subscribe("value", (c) => {
  if (c.packet) log.push(c.packet.value);
});
if (
  (await instrument.request("apply", 18)) !== 18 ||
  log.join(",") !== "12.5,18"
)
  throw Error("Wrong sample");
const contract = manifestPorts(create("").channels);
if (!contract.outputs.scaled || contract.inputs.reading.control?.value !== 1.25)
  throw Error("Missing plugin input/output");
const statuses: string[] = [];
instrument.subscribe("value", (c) => statuses.push(c.status));
speed.publish("value", 22);
if (activity.join(",") !== "request,state,reply") throw Error("Wrong activity");
for (const off of stop) off();
if (statuses.at(-1) !== "invalid" || log.length !== 2)
  throw Error("The receiver accepted an invalid value");
const runner = host.mount(
  "runner",
  definePorts({ inputs: {}, outputs: { profile: standard.profile } }),
);
runner.publish("profile", {
  run: "independent",
  first: 0,
  frames: [{ ms: 17.2, cpu: 2.2, gpu: 0.3 }, { ms: 15.9 }],
});
if (false) {
  // @ts-expect-error frame duration is required even when CPU duration is provided
  runner.publish("profile", { run: "test", first: 0, frames: [{ cpu: 1 }] });
}
host.dispose();
console.log(
  JSON.stringify({
    publication,
    experience,
    readings: log,
    activity,
    remaining: host.size,
  }),
);
