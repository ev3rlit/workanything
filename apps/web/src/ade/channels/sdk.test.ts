import { afterEach, describe, expect, it, vi } from "vitest";
import {
  command,
  definePorts,
  event,
  finite,
  manifestPorts,
  numericInput,
  numbers,
  standard,
  state,
  text,
  type Change,
  type CommandContext,
  type Link,
} from "@workanything/ade-sdk";
import { ChannelHost, validateLinks } from "@workanything/ade-sdk/host";
const spec = definePorts({
  inputs: {},
  outputs: {
    speed: state("wa.number/v1", finite, { ttlMs: 1000 }),
    rows: state("wa.series/v1", numbers),
    mark: event("wa.pulse/v1", finite),
    set: command("wa.set-number/v1", finite, finite),
  },
});
const view = definePorts({
  inputs: {
    value: standard.number,
    chart: standard.series,
    pressed: standard.pulse,
    change: standard.setNumber,
  },
  outputs: {},
});
const connect = (
  output: keyof typeof spec.outputs,
  input: keyof typeof view.inputs,
  target = "b",
  source = "a",
): Link => ({
  id: target + "." + input,
  source,
  output,
  target,
  input,
  mode: spec.outputs[output].mode,
  contract: spec.outputs[output].contract,
});
const links = [
  connect("speed", "value"),
  connect("rows", "chart"),
  connect("mark", "pressed"),
  connect("set", "change"),
];
function graph() {
  let allowed = true;
  const errors: unknown[] = [];
  const host = new ChannelHost({
    allow: () => allowed,
    onError: (e) => errors.push(e),
  });
  host.configure(links);
  const source = host.mount("a", spec);
  const meter = host.mount("b", view);
  return {
    host,
    source,
    meter,
    errors,
    revoke: () => {
      allowed = false;
      host.refresh();
    },
  };
}
afterEach(() => vi.useRealTimers());
describe("runtime channel contract", () => {
  it("reports only the kind of a real delivery once per wire, including command direction", async () => {
    const { host, source, meter, revoke, errors } = graph();
    const activity = vi.fn();
    const stop = links.map((l) => host.watchActivity(l.id, activity));
    const fail = host.watchActivity(links[0].id, () => {
      throw Error("indicator");
    });
    source.publish("speed", 1);
    source.publish("mark", 70);
    const values: number[] = [];
    meter.subscribe("value", (c) => {
      if (c.packet) values.push(c.packet.value);
    });
    meter.subscribe("value", () => {});
    meter.subscribe("pressed", () => {});
    expect(activity).not.toHaveBeenCalled();
    source.publish("speed", 42);
    source.publish("mark", 101);
    expect(values).toEqual([1, 42]);
    expect(errors).toHaveLength(1);
    fail();
    source.handle("set", (value) => (value === 0 ? NaN : value));
    await expect(meter.request("change", 8)).resolves.toBe(8);
    await expect(meter.request("change", 0)).rejects.toThrow("BAD_VALUE");
    expect(activity.mock.calls).toEqual([
      ["state"],
      ["event"],
      ["request"],
      ["reply"],
      ["request"],
    ]);
    activity.mockClear();
    stop[0]();
    stop[0]();
    source.publish("speed", 88);
    revoke();
    source.publish("mark", 70);
    await expect(meter.request("change", 8)).rejects.toThrow("DENIED");
    expect(activity).not.toHaveBeenCalled();
    for (const cancel of stop) cancel();
    host.dispose();
    expect(() => host.watchActivity("x", activity)).toThrow("CLOSED");
  });
  it("allows cancellation from the host before invoking a command handler", async () => {
    const { host, source, meter, revoke } = graph();
    const run = vi.fn((v: number) => v);
    source.handle("set", run);
    host.watchActivity(links[3].id, (kind) => {
      if (kind === "request") revoke();
    });
    await expect(meter.request("change", 8)).rejects.toThrow("DENIED");
    expect(run).not.toHaveBeenCalled();
    expect(host.size.inFlight).toBe(0);
    host.dispose();
  });
  it("delivers latest state, ordered new events only, no cross-session reads or writes", () => {
    const first = graph(),
      second = graph();
    first.source.publish("speed", 3.2);
    first.source.publish("mark", 0);
    const values: number[] = [],
      events: number[] = [],
      other: number[] = [];
    first.meter.subscribe("value", (c) => {
      if (c.packet) values.push(c.packet.value);
    });
    second.meter.subscribe("value", (c) => {
      if (c.packet) other.push(c.packet.value);
    });
    const off = first.meter.subscribe("pressed", (c) => {
      if (c.packet) events.push(c.packet.value);
    });
    first.source.publish("mark", 1);
    first.source.publish("mark", 2);
    off();
    first.source.publish("mark", 3);
    expect(values).toEqual([3.2]);
    expect(events).toEqual([1, 2]);
    expect(other).toEqual([]);
    first.host.dispose();
    second.host.dispose();
  });
  it("clones per subscriber, isolates callback failure and validates both ends", () => {
    const { host, source, meter, errors } = graph();
    const arrays: number[][] = [];
    meter.subscribe("chart", (m) => {
      if (m.packet) {
        m.packet.value[0] = 13;
        throw Error("bad subscriber");
      }
    });
    meter.subscribe("chart", (m) => {
      if (m.packet) arrays.push(m.packet.value);
    });
    const v = [2, 4];
    source.publish("rows", v);
    v[0] = 9;
    meter.subscribe("chart", (m) => {
      if (m.packet) arrays.push(m.packet.value);
    });
    expect(arrays).toEqual([
      [2, 4],
      [2, 4],
    ]);
    expect(errors).toHaveLength(1);
    expect(() => source.publish("speed", NaN)).toThrow("BAD_VALUE");
    expect(() => source.publish("rows", new Array(5000).fill(0))).toThrow(
      "BAD_VALUE",
    );
    expect(() =>
      source.publish("rows", [undefined as unknown as number]),
    ).toThrow();
    const strict = host.mount(
      "c",
      definePorts({
        inputs: { value: state("wa.number/v1", text) },
        outputs: {},
      }),
    );
    host.configure([...links, connect("speed", "value", "c")]);
    const statuses: string[] = [];
    strict.subscribe("value", (c) => statuses.push(c.status));
    source.publish("speed", 4);
    expect(statuses.at(-1)).toEqual("invalid");
    expect(host.status(connect("speed", "value", "c").id)).toBe("invalid");
    host.dispose();
  });
  it("queues reentrant fan-out in order, including the first and subsequent deliveries", () => {
    const { host, source, meter } = graph();
    const other = host.mount("c", view);
    host.configure([
      ...links,
      connect("speed", "value", "c"),
      connect("mark", "pressed", "c"),
    ]);
    const log: string[] = [];
    for (const [name, output] of [
      ["value", "speed"],
      ["pressed", "mark"],
    ] as const) {
      meter.subscribe(name, (c) => {
        if (c.packet?.value === 1 || c.packet?.value === 3)
          source.publish(output, c.packet.value + 1);
      });
      other.subscribe(name, (c) => {
        if (c.packet) log.push(name + c.packet.value);
      });
      source.publish(output, 1);
      source.publish(output, 3);
    }
    expect(log).toEqual([
      "value1",
      "value2",
      "value3",
      "value4",
      "pressed1",
      "pressed2",
      "pressed3",
      "pressed4",
    ]);
    host.dispose();
  });
  it("never calls hidden toJSON methods, accessors or exotic array prototypes", () => {
    const { host, source } = graph();
    const hook = vi.fn(() => [42]);
    expect(() =>
      source.publish(
        "rows",
        Object.defineProperty([1], "toJSON", { value: hook }),
      ),
    ).toThrow("BAD_VALUE");
    expect(() =>
      source.publish("rows", Object.defineProperty([1], "0", { get: hook })),
    ).toThrow("BAD_VALUE");
    class Mutable extends Array<number> {
      toJSON = hook;
    }
    expect(() => source.publish("rows", new Mutable())).toThrow();
    expect(hook).not.toHaveBeenCalled();
    host.dispose();
  });
  it("reports stale state, clears on disconnect and waits for a fresh producer", () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph(),
      all: Change<number>[] = [];
    meter.subscribe("value", (m) => all.push(m));
    source.publish("speed", 1);
    source.publish("speed", 2);
    vi.advanceTimersByTime(1000);
    expect(all.at(-1)).toEqual({ status: "stale" });
    source.publish("speed", 0);
    expect(all.at(-1)?.packet?.value).toBe(0);
    source.clear("speed");
    source.dispose();
    expect(all.at(-1)).toEqual({ status: "waiting" });
    expect(() => source.publish("speed", 5)).toThrow("CLOSED");
    const again = host.mount("a", spec);
    expect(all.at(-1)?.packet).toBeUndefined();
    again.publish("speed", 7);
    expect(all.at(-1)?.packet?.stream).not.toEqual(all[1].packet?.stream);
    host.configure([]);
    expect(all.at(-1)?.status).toEqual("unlinked");
    host.dispose();
    expect(all.at(-1)).toEqual({ status: "closed" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps expired readings out of a newly opened meter before suspended timers wake", () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    const old = vi.fn(),
      fresh = vi.fn();
    meter.subscribe("value", old);
    source.publish("speed", 42);
    vi.setSystemTime(Date.now() + 1000);
    expect(host.status("b.value")).toBe("stale");
    meter.subscribe("value", fresh);
    expect(fresh.mock.calls).toEqual([[{ status: "stale" }]]);
    host.refresh();
    expect(old).toHaveBeenLastCalledWith({ status: "stale" });
    source.publish("speed", 43);
    expect(fresh.mock.calls.map(([v]) => v.packet?.value)).toEqual([
      undefined,
      43,
    ]);
    vi.advanceTimersByTime(999);
    expect(host.status("b.value")).toBe("connected");
    host.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stops fan-out if the first receiver stalls past the value lifetime", () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    const other = vi.fn();
    meter.subscribe("value", ({ packet }) => {
      if (packet) vi.setSystemTime(Date.now() + 1200);
    });
    meter.subscribe("value", other);
    source.publish("speed", 2);
    expect(other.mock.calls).toEqual([
      [{ status: "waiting" }],
      [{ status: "stale" }],
    ]);
    host.dispose();
  });
  it("prevents late command commits before the timeout callback can run", async () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    const write = vi.fn();
    let active: CommandContext | undefined;
    source.handle("set", (value, ctx) => {
      active = ctx;
      vi.setSystemTime(Date.now() + 60);
      ctx.assertCurrent();
      write(value);
      return value;
    });
    await expect(meter.request("change", 2, { timeoutMs: 60 })).rejects.toThrow(
      "TIMEOUT",
    );
    expect(write).not.toHaveBeenCalled();
    expect(active?.signal.reason).toMatchObject({ code: "TIMEOUT" });
    expect(host.size.inFlight).toBe(0);
    host.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("drops delayed replies even when a handler does not check the deadline", async () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    const trace = vi.fn();
    host.watchActivity("b.change", trace);
    source.handle("set", (n) => {
      vi.setSystemTime(Date.now() + 101);
      return n;
    });
    await expect(
      meter.request("change", 3, { timeoutMs: 100 }),
    ).rejects.toThrow("TIMEOUT");
    expect(trace.mock.calls).toEqual([["request"]]);
    host.dispose();
  });
  it("expires a pending request immediately on resume and keeps its id consumed", async () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    const work = vi.fn(() => new Promise<number>(() => {}));
    source.handle("set", work);
    const opts = { id: "only-once", timeoutMs: 70 };
    const result = meter.request("change", 0, opts);
    const done = expect(result).rejects.toThrow("TIMEOUT");
    await Promise.resolve();
    expect(work).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 80);
    host.refresh();
    await done;
    expect(host.size.inFlight).toBe(0);
    await expect(meter.request("change", 0, opts)).rejects.toThrow("DUPLICATE");
    expect(work).toHaveBeenCalledOnce();
    host.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("denies in-flight work on revocation before its commit and blocks stale endpoints", async () => {
    const { source, meter, revoke, host } = graph();
    let resume!: () => void;
    const barrier = new Promise<void>((r) => (resume = r));
    let changed = false;
    source.handle("set", async (n, ctx) => {
      await barrier;
      ctx.assertCurrent();
      changed = true;
      return n;
    });
    const job = meter.request("change", 11);
    await Promise.resolve();
    revoke();
    resume();
    await expect(job).rejects.toMatchObject({ code: "DENIED" });
    expect(changed).toBe(false);
    expect(host.size.inFlight).toBe(0);
    await expect(meter.request("change", 3)).rejects.toMatchObject({
      code: "DENIED",
    });
    host.dispose();
  });
  it("checks requests, replies, duplicate IDs, cancellation and deadlines", async () => {
    vi.useFakeTimers();
    const { host, source, meter } = graph();
    let calls = 0;
    const stop = source.handle("set", (n, ctx) => {
      ctx.assertCurrent();
      calls++;
      return n === 10 ? NaN : n + 1;
    });
    expect(await meter.request("change", 0, { id: "x" })).toBe(1);
    await expect(meter.request("change", 0, { id: "x" })).rejects.toThrow(
      "DUPLICATE",
    );
    expect(calls).toBe(1);
    await expect(meter.request("change", 10)).rejects.toThrow("BAD_VALUE");
    stop();
    const waiting: CommandContext[] = [];
    source.handle(
      "set",
      (_, ctx) =>
        new Promise<number>(() => {
          waiting.push(ctx);
        }),
    );
    const cancel = new AbortController();
    const first = meter.request("change", 4, { signal: cancel.signal });
    const second = meter.request("change", 2, { timeoutMs: 150 });
    const done = Promise.all([
      expect(first).rejects.toThrow("CANCELLED"),
      expect(second).rejects.toThrow("TIMEOUT"),
    ]);
    await Promise.resolve();
    cancel.abort();
    await vi.advanceTimersByTimeAsync(151);
    await done;
    expect(waiting.length).toBe(2);
    expect(waiting.every((c) => c.signal.aborted)).toBe(true);
    host.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("blocks conflicts, feedback cycles, wrong versions and invalid field names", () => {
    const { host } = graph();
    host.configure([{ ...links[0], contract: "wa.number/v2" }]);
    expect(host.status(links[0].id)).toBe("incompatible");
    const dupe = { ...links[0], id: "extra" };
    host.configure([links[0], dupe]);
    expect(host.status("extra")).toBe("conflict");
    const inverse = connect("speed", "value", "a", "b");
    const third = connect("speed", "value", "third", "b");
    host.configure([links[0], inverse, third]);
    expect(host.status(inverse.id)).toBe("cycle");
    expect(host.status(third.id)).toBe("waiting");
    expect(() => host.configure([links[0], links[0]])).toThrow("BAD_CONTRACT");
    expect(() =>
      manifestPorts({ version: 1, outputs: { constructor: "number" } }),
    ).toThrow("BAD_PORT");
    expect(() =>
      manifestPorts({ version: 1, inputs: { ip: "network" } }),
    ).toThrow("BAD_CONTRACT");
    expect(() => validateLinks([{ ...links[0], id: "" }])).toThrow();
    expect(() => host.mount("a", spec)).toThrow("DUPLICATE");
    if (false) {
      // @ts-expect-error Commands cannot be emitted as state.
      host.mount("x", spec).publish("set", 5);
      // @ts-expect-error Wrong value type.
      host.mount("x", spec).publish("speed", "3");
      // @ts-expect-error Consumers have no publish method for another object's output.
      host.mount("y", view).publish("speed", 3);
    }
    host.dispose();
  });
});

describe("numeric controls in the public receiver contract", () => {
  const hint = {
    min: 0.1,
    max: 8,
    value: 3.2,
    step: 0.05,
    title: "속도",
    unit: "m/s",
  };
  it("publishes a frozen editing increment and distinguishes invalid delivery from disconnection", () => {
    const host = new ChannelHost({ allow: () => true });
    const src = host.mount("a", spec);
    const input = numericInput(hint);
    const dst = host.mount(
      "b",
      definePorts({ inputs: { value: input }, outputs: {} }),
    );
    host.configure([links[0]]);
    const readings: (string | number)[] = [];
    dst.subscribe("value", (c) => readings.push(c.packet?.value ?? c.status));
    expect(Object.isFrozen(input.control)).toBe(true);
    src.publish("speed", 3.213);
    src.publish("speed", 8.01);
    expect(host.status(links[0].id)).toBe("invalid");
    src.publish("speed", 8);
    expect(host.status(links[0].id)).toBe("connected");
    host.configure([]);
    expect(readings).toEqual(["waiting", 3.213, "invalid", 8, "unlinked"]);
    host.dispose();
  });
  it("allows only existing numeric inputs and aligned, bounded slider defaults", () => {
    const base = {
      inputs: { speed: "number", mark: "pulse" },
      outputs: { response: "number" },
      version: 1,
    };
    expect(
      manifestPorts({ ...base, controls: { speed: hint } }).inputs.speed
        .control,
    ).toEqual(hint);
    for (const key of ["mark", "response", "OTHER", "constructor"])
      expect(() =>
        manifestPorts({ ...base, controls: { [key]: hint } }),
      ).toThrow("BAD_CONTRACT");
    for (const patch of [
      { step: 0 },
      { step: 1e-9 },
      { title: "a\nb" },
      { unit: "u".repeat(17) },
      { value: 3.21 },
      { step: 10 },
      { port: 1234 },
      { min: -Infinity },
      { unit: null },
    ]) {
      expect(() =>
        manifestPorts({ ...base, controls: { speed: { ...hint, ...patch } } }),
      ).toThrow("BAD_CONTRACT");
    }
  });
});
