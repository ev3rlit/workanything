/** Portable contract. No DOM access, global registry, renderer or app dependencies. */
export type Mode = "state" | "event" | "command";
export type Status =
  | "unlinked"
  | "waiting"
  | "connected"
  | "stale"
  | "denied"
  | "incompatible"
  | "conflict"
  | "cycle"
  | "closed"
  | "invalid";
export type Reader<T> = { parse(value: unknown): T };
export type NumericControl = Readonly<{
  min: number;
  max: number;
  step: number;
  value: number;
  title?: string;
  unit?: string;
}>;
export type Port<M extends Mode = Mode, T = unknown, R = unknown> = Readonly<{
  mode: M;
  contract: string;
  data: Reader<T>;
  reply?: Reader<R>;
  ttlMs?: number;
  title?: string;
  unit?: string;
  control?: NumericControl;
}>;
export type Ports = Readonly<Record<string, Port>>;
export type Definition<
  I extends Ports = Ports,
  O extends Ports = Ports,
> = Readonly<{ inputs: I; outputs: O }>;
export type DataOf<P extends Port> =
  P extends Port<Mode, infer T, unknown> ? T : never;
export type ReplyOf<P extends Port> =
  P extends Port<Mode, unknown, infer R> ? R : never;
export type Keys<P extends Ports, M extends Mode> = {
  [K in keyof P]: Extract<P[K]["mode"], M> extends never ? never : K;
}[keyof P] &
  string;
export type Change<T> = {
  status: Status;
  packet?: {
    value: T;
    sequence: number;
    time: number;
    stream: string;
    /** Wall time in ms for receivers running in another frame. */ expiresAt?: number;
  };
};
export type Link = Readonly<{
  id: string;
  source: string;
  output: string;
  target: string;
  input: string;
  mode: Mode;
  contract: string;
}>;
export type RequestOptions = {
  id?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};
export type CommandContext = Readonly<{
  id: string;
  /** Epoch milliseconds, including time spent waiting for a frame to resume. */
  deadline: number;
  signal: AbortSignal;
  assertCurrent: () => void;
}>;
export type Endpoint<D extends Definition> = Readonly<{
  publish<K extends Keys<D["outputs"], "state" | "event">>(
    name: K,
    value: DataOf<D["outputs"][K]>,
  ): void;
  clear<K extends Keys<D["outputs"], "state">>(name: K): void;
  subscribe<K extends keyof D["inputs"] & string>(
    name: K,
    callback: (change: Change<DataOf<D["inputs"][K]>>) => void,
  ): () => void;
  request<K extends Keys<D["inputs"], "command">>(
    name: K,
    value: DataOf<D["inputs"][K]>,
    options?: RequestOptions,
  ): Promise<ReplyOf<D["inputs"][K]>>;
  handle<K extends Keys<D["outputs"], "command">>(
    name: K,
    handler: (
      value: DataOf<D["outputs"][K]>,
      ctx: CommandContext,
    ) => ReplyOf<D["outputs"][K]> | Promise<ReplyOf<D["outputs"][K]>>,
  ): () => void;
  dispose(): void;
}>;
export type Code =
  | "BAD_CONTRACT"
  | "BAD_PORT"
  | "BAD_VALUE"
  | "CLOSED"
  | "NOT_CONNECTED"
  | "DENIED"
  | "CANCELLED"
  | "TIMEOUT"
  | "DUPLICATE"
  | "LIMIT"
  | "HANDLER_FAILED";
export class ChannelError extends Error {
  readonly code: Code;
  constructor(code: Code, detail?: string) {
    super(detail ?? code);
    this.code = code;
    this.name = "ChannelError";
  }
}
export function validPortName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    /^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(name) &&
    !Object.hasOwn(Object.prototype, name) &&
    name !== "prototype"
  );
}
export function validContract(name: unknown): name is string {
  return (
    typeof name === "string" &&
    /^[a-z][a-z0-9._-]{0,110}\/v[1-9][0-9]{0,5}$/.test(name)
  );
}
export function checkPort(p: Port) {
  if (
    !p ||
    !validContract(p.contract) ||
    !["state", "event", "command"].includes(p.mode) ||
    typeof p.data?.parse !== "function" ||
    (p.mode === "command" && typeof p.reply?.parse !== "function") ||
    (p.ttlMs !== undefined &&
      (p.mode !== "state" ||
        !Number.isSafeInteger(p.ttlMs) ||
        p.ttlMs < 1 ||
        p.ttlMs > 86400000))
  )
    throw new ChannelError("BAD_CONTRACT");
}
export type Presentation = { title?: string; unit?: string };
export function state<T>(
  contract: string,
  data: Reader<T>,
  options: Presentation & { ttlMs?: number } = {},
): Port<"state", T, never> {
  const p = Object.freeze({
    ...options,
    mode: "state" as const,
    contract,
    data,
  });
  checkPort(p);
  return p;
}
export function event<T>(
  contract: string,
  data: Reader<T>,
  options: Presentation = {},
): Port<"event", T, never> {
  const p = Object.freeze({
    ...options,
    mode: "event" as const,
    contract,
    data,
  });
  checkPort(p);
  return p;
}
export function command<T, R>(
  contract: string,
  data: Reader<T>,
  reply: Reader<R>,
  options: Presentation = {},
): Port<"command", T, R> {
  const p = Object.freeze({
    ...options,
    mode: "command" as const,
    contract,
    data,
    reply,
  });
  checkPort(p);
  return p;
}
export function definePorts<const I extends Ports, const O extends Ports>({
  inputs,
  outputs,
}: Definition<I, O>): Definition<I, O> {
  for (const ports of [inputs, outputs]) {
    if (Object.keys(ports).length > 64) throw new ChannelError("LIMIT");
    for (const [key, port] of Object.entries(ports)) {
      if (!validPortName(key)) throw new ChannelError("BAD_PORT");
      checkPort(port);
    }
  }
  return Object.freeze({
    inputs: Object.freeze({ ...inputs }),
    outputs: Object.freeze({ ...outputs }),
  });
}
export const matches = (a: Port | undefined, b: Port | undefined) =>
  !!a && !!b && a.mode === b.mode && a.contract === b.contract;
export const finite: Reader<number> = {
  parse(x) {
    if (typeof x !== "number" || !Number.isFinite(x))
      throw new ChannelError("BAD_VALUE");
    return x;
  },
};
/** A preferred slider and a receiving boundary. Continuous values between the
 * ticks remain valid; step is the user's editing increment. */
export function numericInput(
  options: NumericControl,
): Port<"state", number, never> {
  const bad = () => {
    throw new ChannelError("BAD_CONTRACT");
  };
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some(
      (k) => !["min", "max", "value", "step", "unit", "title"].includes(k),
    ) ||
    !["min", "max", "value", "step"].every((k) => Object.hasOwn(options, k))
  )
    return bad();
  const { min, max, value, step, unit, title } = options;
  const ticks = (value - min) / step;
  const label = (s: string | undefined, n: number) =>
    s === undefined ||
    (typeof s === "string" &&
      s.length <= n &&
      !/[\u0000-\u001f\u007f-\u009f]/.test(s));
  if (
    ![min, max, step, value, max - min, ticks].every(Number.isFinite) ||
    min >= max ||
    value < min ||
    value > max ||
    step < (max - min) * 1e-7 ||
    step > max - min ||
    Math.abs(ticks - Math.round(ticks)) >= 1e-6 ||
    !label(unit, 16) ||
    !label(title, 80)
  )
    return bad();
  const reader: Reader<number> = {
    parse(raw) {
      const v = finite.parse(raw);
      if (v < min || v > max) throw new ChannelError("BAD_VALUE");
      return v;
    },
  };
  return Object.freeze({
    ...state("wa.number/v1", reader, { title, unit }),
    control: Object.freeze({ ...options }),
  });
}
export const text: Reader<string> = {
  parse(x) {
    if (typeof x !== "string") throw new ChannelError("BAD_VALUE");
    return x;
  },
};
export const flag: Reader<boolean> = {
  parse(x) {
    if (typeof x !== "boolean") throw new ChannelError("BAD_VALUE");
    return x;
  },
};
export const numbers: Reader<number[]> = {
  parse(x) {
    if (!Array.isArray(x) || x.length > 4096)
      throw new ChannelError("BAD_VALUE");
    return x.map(finite.parse);
  },
};
/** Consecutive samples from one run. Durations are in ms, heap in MiB.
 * Omit an unavailable counter rather than sending zero. */
export type FrameReading = {
  ms: number;
  cpu?: number;
  gpu?: number;
  memory?: number;
};
export type FrameBatch = { run: string; first: number; frames: FrameReading[] };
export const frameBatch: Reader<FrameBatch> = {
  parse(input) {
    const bad = () => {
      throw new ChannelError("BAD_VALUE");
    };
    if (!input || typeof input !== "object" || Array.isArray(input))
      return bad();
    const value = input as FrameBatch;
    if (
      typeof value.run !== "string" ||
      !/^[a-zA-Z0-9_.-]{1,96}$/.test(value.run) ||
      !Number.isSafeInteger(value.first) ||
      value.first < 0 ||
      !Array.isArray(value.frames) ||
      !value.frames.length ||
      value.frames.length > 120 ||
      !Number.isSafeInteger(value.first + value.frames.length) ||
      Object.keys(value).some(
        (key) => !["run", "first", "frames"].includes(key),
      )
    )
      return bad();
    for (const sample of value.frames) {
      if (
        !sample ||
        typeof sample !== "object" ||
        Array.isArray(sample) ||
        !Object.hasOwn(sample, "ms") ||
        Object.entries(sample).some(
          ([key, n]) =>
            !["ms", "cpu", "gpu", "memory"].includes(key) ||
            typeof n !== "number" ||
            !Number.isFinite(n) ||
            n < 0 ||
            n > 1e9,
        )
      )
        return bad();
    }
    return value;
  },
};
export const standard = {
  number: state("wa.number/v1", finite),
  series: state("wa.series/v1", numbers),
  text: state("wa.text/v1", text),
  flag: state("wa.flag/v1", flag),
  pulse: event("wa.pulse/v1", finite),
  profile: state("wa.profile/v1", frameBatch, { ttlMs: 1500 }),
  setNumber: command("wa.set-number/v1", finite, finite),
} as const;
export type StandardPort = keyof typeof standard;
export type ChannelManifest = {
  version: 1;
  inputs?: Record<string, StandardPort>;
  controls?: Record<string, NumericControl>;
  outputs?: Record<string, StandardPort>;
};
export function manifestPorts(raw: unknown): Definition {
  const m = raw as ChannelManifest;
  if (
    !m ||
    m.version !== 1 ||
    Object.keys(m).some(
      (k) => !["inputs", "outputs", "version", "controls"].includes(k),
    )
  )
    throw new ChannelError("BAD_CONTRACT");
  const toPorts = (ports: ChannelManifest["inputs"] = {}) => {
    if (!ports || Array.isArray(ports) || typeof ports !== "object")
      throw new ChannelError("BAD_CONTRACT");
    return Object.fromEntries(
      Object.entries(ports).map(([key, kind]) => {
        if (typeof kind !== "string" || !Object.hasOwn(standard, kind))
          throw new ChannelError("BAD_CONTRACT");
        return [key, standard[kind]];
      }),
    );
  };
  const inputs: Record<string, Port> = toPorts(m.inputs);
  if (m.controls !== undefined) {
    if (
      !m.controls ||
      typeof m.controls !== "object" ||
      Array.isArray(m.controls)
    )
      throw new ChannelError("BAD_CONTRACT");
    for (const [key, options] of Object.entries(m.controls)) {
      if (
        !validPortName(key) ||
        !Object.hasOwn(inputs, key) ||
        inputs[key] !== standard.number
      )
        throw new ChannelError("BAD_CONTRACT");
      inputs[key] = numericInput(options);
    }
  }
  return definePorts({ inputs, outputs: toPorts(m.outputs) });
}
