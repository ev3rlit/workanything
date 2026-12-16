import type { MeterApi } from "./meter.js";
const api = (window as Window & { workAnything?: MeterApi }).workAnything!;
const output = document.querySelector("output")!;
const preview = document.querySelector("b")!;
const factor = document.querySelector("input")!;
const error = document.querySelector("small")!;
const apply = document.querySelector("button")!;
let reading: number | undefined,
  enabled = false,
  canWrite = false,
  editing = false;
let published: number | undefined;
const report = (cause: unknown) => {
  error.textContent = String((cause as Error).message);
};
async function update() {
  const result =
    reading === undefined
      ? undefined
      : Number((reading * factor.valueAsNumber).toFixed(4));
  preview.hidden = editing;
  preview.textContent = "× " + factor.value;
  output.hidden = !editing;
  output.value = result === undefined ? "—" : String(result);
  apply.hidden = !editing || !enabled || !canWrite || result === undefined;
  if (published === result) return;
  published = result;
  if (result === undefined) await api.channels.clear("scaled");
  else await api.channels.publish("scaled", result);
}
await api.ready;
api.onState((state) => {
  editing = state.editing;
  factor.closest("label")!.hidden = !editing;
  factor.value = String(state.object.data.factor);
  factor.disabled = state.readOnly;
  canWrite = !state.readOnly;
  void update().catch(report);
});
api.channels.subscribe("reading", (c) => {
  reading = c.packet?.value;
  void update().catch(report);
});
api.channels.subscribe("apply", (c) => {
  enabled = c.status === "connected";
  void update().catch(report);
});
api.channels.subscribe("confirmed", (c) => {
  if (c.packet) output.dataset.confirmed = String(c.packet.value);
});
factor.onchange = async () => {
  const snapshot = await api.read();
  try {
    error.textContent = "";
    await api.patch({ factor: factor.valueAsNumber }, snapshot.revision);
  } catch (e) {
    factor.value = String(snapshot.object.data.factor);
    report(e);
  }
};
apply.onclick = async () => {
  try {
    error.textContent = "";
    await api.channels.request("apply", Number(output.value));
  } catch (e) {
    report(e);
  }
};
// A command returns a computation. Persisted edits use patch with their own revision guard.
await api.channels.handle("scale", (n, ctx) => {
  ctx.assertCurrent();
  return n * factor.valueAsNumber;
});
if (false) {
  // @ts-expect-error numeric readings cannot be published as strings
  await api.channels.publish("scaled", "2");
  // @ts-expect-error the input belongs to the connected producer
  await api.channels.publish("reading", 1);
  // @ts-expect-error undeclared fields have no editing API
  await api.patch({ secret: "x" }, "x");
}
