import { useSyncExternalStore } from "react";
import { z } from "zod";
import {
  capabilities,
  pulse,
  history,
  job,
  request,
  output,
  ticket,
  type Batch,
  type TaskInput,
  type Job,
  type Output,
  type Capability,
} from "../../../../compute-host/protocol";
import type { DocumentSession } from "../../document";
import { assertExecution, sha256 } from "../model";
export type {
  Batch,
  Capability,
  Job,
  Output,
  TaskInput,
  Render,
  Picture,
  Simulation,
  Receipt,
} from "../../../../compute-host/protocol";

export function pairing(code: string) {
  const [origin, key, extra] = code.trim().split("#");
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw Error("연결 코드를 확인하세요.");
  }
  if (
    url.origin !== origin ||
    extra !== undefined ||
    !key ||
    !/^[-\w]{43}$/.test(key) ||
    (url.protocol !== "https:" &&
      (url.protocol !== "http:" ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw Error("연결 코드를 확인하세요.");
  return { origin, key };
}
export class DeviceFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const messages: Record<number, string> = {
  400: "작업 조건을 확인하세요.",
  401: "연결 키가 만료되었습니다.",
  403: "이 기기에서 허용하지 않은 작업입니다.",
  404: "기기에 저장된 작업이 없습니다.",
  409: "작업 번호가 다른 조건에 이미 쓰였습니다.",
  413: "입력 파일이 너무 큽니다.",
  429: "대기열이 가득 찼습니다.",
  507: "기기의 결과 저장 공간이 부족합니다.",
};
const codes: Record<string, string> = {
  TIMEOUT: "제한 시간 초과",
  SOURCE_CHANGED: "원본 버전 변경",
  RENDER: "렌더 실패",
  IMAGE: "이미지 처리 실패",
  OUTPUT: "결과 형식 오류",
  WORKER: "계산 실패",
  INTERRUPTED: "실행 중단",
  REVOKED: "승인 회수",
};
export const failure = (row: Job) =>
  row.code
    ? codes[row.code]
    : row.status === "cancelled"
      ? "취소됨"
      : "실행 실패";
async function readLimited(response: Response, limit: number) {
  const stream = response.body?.getReader();
  if (!stream) throw Error("기기 응답이 비었습니다.");
  const decoder = new TextDecoder();
  let length = 0,
    value = "";
  for (;;) {
    const next = await stream.read();
    if (next.done) return JSON.parse(value + decoder.decode()) as unknown;
    length += next.value.byteLength;
    if (length > limit) {
      await stream.cancel();
      throw Error("응답 한도를 초과했습니다.");
    }
    value += decoder.decode(next.value, { stream: true });
  }
}
async function call<T>(
  auth: ReturnType<typeof pairing>,
  path: string,
  schema: z.ZodType<T>,
  params: {
    input?: TaskInput;
    batch?: Batch;
    signal: AbortSignal;
    cancel?: boolean;
    large?: boolean;
  },
) {
  const { input, batch, signal, cancel, large } = params;
  const headers = new Headers({
    Authorization: "Bearer " + auth.key,
    "X-WA-Compute": "1",
  });
  if (input) headers.set("Content-Type", "application/json");
  if (batch) headers.set("X-WA-Batch", JSON.stringify(batch));
  const timeout = AbortSignal.timeout(
    large || input?.kind === "image" ? 60000 : 15000,
  );
  try {
    const response = await fetch(auth.origin + "/v1/" + path, {
      method: cancel ? "DELETE" : input ? "PUT" : "GET",
      body: input ? JSON.stringify(input) : undefined,
      headers,
      signal: AbortSignal.any([signal, timeout]),
      referrerPolicy: "no-referrer",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok)
      throw new DeviceFailure(
        response.status,
        messages[response.status] ?? "기기가 작업을 받지 못했습니다.",
      );
    const data = schema.safeParse(
      await readLimited(response, large ? 13 * 1024 * 1024 : 512 * 1024),
    );
    if (!data.success)
      throw new DeviceFailure(422, "기기 응답 형식을 확인하세요.");
    return data.data;
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof DeviceFailure) throw e;
    throw new DeviceFailure(0, "연결이 끊겼습니다. 기기 상태를 확인하세요.");
  }
}
export async function inputHash(input: TaskInput) {
  return sha256(JSON.stringify(request.parse(input)));
}

export function corresponds(task: TaskInput, result: Output) {
  if (task.kind === "render" && result.kind === "render")
    return (
      task.revision === result.revision &&
      task.frame === result.frame &&
      task.engine === result.engine
    );
  if (task.kind === "image" && result.kind === "image")
    return (
      task.recipe === result.recipe &&
      result.image.width === task.side &&
      result.image.height === task.side
    );
  return (
    task.kind === "simulation" &&
    result.kind === "simulation" &&
    task.samples === result.samples &&
    result.min <= result.max
  );
}
function decode(bytes: string) {
  return Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
}
export type Result =
  | Exclude<Output, { kind: "render" | "image" }>
  | (Omit<Extract<Output, { kind: "render" }>, "image"> & {
      file: Blob;
      sha256: string;
    })
  | (Omit<Extract<Output, { kind: "image" }>, "image"> & {
      file: Blob;
      sha256: string;
    });
export class Device {
  readonly #auth: ReturnType<typeof pairing>;
  readonly #end = new AbortController();
  #caps: Capability;
  get info() {
    return this.#caps;
  }
  get signal() {
    return this.#end.signal;
  }
  constructor(auth: ReturnType<typeof pairing>, caps: Capability) {
    this.#auth = auth;
    this.#caps = caps;
  }
  close() {
    this.#end.abort();
  }
  async pulse() {
    const { busy, pending, device } = await call(this.#auth, "pulse", pulse, {
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(2300)]),
    });
    if (device !== this.info.device)
      throw new DeviceFailure(401, "연결한 기기가 바뀌었습니다.");
    if (busy === this.info.busy && pending === this.info.pending) return false;
    this.#caps = { ...this.#caps, busy, pending };
    return true;
  }
  async refresh() {
    const latest = await call(this.#auth, "capabilities", capabilities, {
      signal: this.signal,
    });
    if (latest.device !== this.info.device)
      throw Error("연결한 기기가 바뀌었습니다.");
    this.#caps = latest;
    return latest;
  }
  list(scope: string) {
    return call(this.#auth, "history/" + scope, history, {
      signal: this.signal,
    });
  }
  async status(
    id: string,
    input?: TaskInput,
    batch?: Batch,
    cancel = false,
    signal = this.signal,
  ) {
    const validated = input ? request.parse(input) : undefined;
    const row = await call(this.#auth, "jobs/" + ticket.parse(id), job, {
      signal: AbortSignal.any([signal, this.signal]),
      input: validated,
      batch,
      cancel,
    });
    if (
      row.id !== id ||
      (input &&
        (row.kind !== input.kind || row.digest !== (await inputHash(input))))
    )
      throw Error("기기에서 다른 조건을 반환했습니다.");
    return row;
  }
  async result(
    row: Job,
    input: TaskInput,
    signal = this.signal,
  ): Promise<Result> {
    if (row.status !== "done" || row.digest !== (await inputHash(input)))
      throw Error("작업 조건이 바뀌었습니다.");
    const data = await call(
      this.#auth,
      "jobs/" + ticket.parse(row.id) + "/result",
      output,
      { large: true, signal: AbortSignal.any([this.signal, signal]) },
    );
    if (!corresponds(input, data))
      throw Error("결과와 입력이 일치하지 않습니다.");
    if (data.kind === "simulation") return data;
    const png = decode(data.image.bytes);
    if ((await sha256(png)) !== data.image.sha256)
      throw Error("이미지 무결성 오류");
    if (input.kind === "image" && data.kind === "image") {
      for (const key of ["source", "reference"] as const) {
        const raw = input[key];
        if ((raw ? await sha256(decode(raw)) : undefined) !== data[key])
          throw Error("처리한 원본이 다릅니다.");
      }
    }
    const { image, ...meta } = data;
    signal.throwIfAborted();
    this.signal.throwIfAborted();
    return {
      ...meta,
      file: new Blob([png], { type: "image/png" }),
      sha256: image.sha256,
    };
  }
}

/** Pairing is a local, ephemeral grant. It never becomes a canvas or extension field. */
export class Registry {
  #session: DocumentSession;
  #actor: string;
  #devices: Device[] = [];
  #listeners = new Set<() => void>();
  #ended = new AbortController();
  #unwatch: () => void;
  constructor(session: DocumentSession) {
    this.#session = session;
    this.#actor = session.auth.user.id;
    this.#unwatch = session.subscribe(() => {
      if (!this.allowed() && (this.#devices.length || this.#pending))
        this.clear();
    });
    session.doc.once("destroy", () => {
      this.#unwatch();
      this.clear();
      this.#ended.abort();
      this.#listeners.clear();
    });
  }
  #pending = 0;
  private allowed() {
    const s = this.#session;
    return (
      this.#actor === s.auth.user.id &&
      s.editable &&
      !s.viewOnly &&
      (s.personal
        ? s.snapshot().connection !== "denied"
        : s.snapshot().connection === "online")
    );
  }
  #pulses = new Map<Device, number>();
  private monitor(device: Device) {
    let losses = 0;
    const check = async () => {
      try {
        const changed = await device.pulse();
        if (device.signal.aborted) return;
        losses = 0;
        if (changed) {
          this.#devices = this.#devices.slice();
          this.notify();
        }
      } catch (e) {
        if (device.signal.aborted) return;
        if ((e instanceof DeviceFailure && e.status === 401) || ++losses >= 2) {
          this.remove(device.info.device);
          return;
        }
      }
      if (!device.signal.aborted)
        this.#pulses.set(device, window.setTimeout(check, 2300));
    };
    this.#pulses.set(device, window.setTimeout(check, 2300));
  }
  private clear() {
    for (const timer of this.#pulses.values()) clearTimeout(timer);
    this.#pulses.clear();
    this.#ended.abort();
    this.#ended = new AbortController();
    for (const d of this.#devices) d.close();
    this.#devices = [];
    this.notify();
  }
  private notify() {
    for (const fn of this.#listeners) fn();
  }
  subscribe = (fn: () => void) => {
    this.#listeners.add(fn);
    return () => {
      this.#listeners.delete(fn);
    };
  };
  list = () => this.#devices;
  async pair(code: string, objectId: string) {
    assertExecution(this.#session, objectId);
    if (!this.allowed() || this.#devices.length >= 8)
      throw Error("작업 권한과 기기 수를 확인하세요.");
    const auth = pairing(code);
    const signal = this.#ended.signal;
    this.#pending++;
    try {
      const info = await call(auth, "capabilities", capabilities, { signal });
      signal.throwIfAborted();
      assertExecution(this.#session, objectId);
      if (!this.allowed()) throw Error("실행 권한을 확인하세요.");
      const device = new Device(auth, info);
      this.remove(info.device);
      this.#devices = [...this.#devices, device];
      this.monitor(device);
      this.notify();
      return device;
    } finally {
      this.#pending--;
    }
  }
  remove(id: string) {
    const found = this.#devices.find((d) => d.info.device === id);
    if (!found) return;
    clearTimeout(this.#pulses.get(found));
    this.#pulses.delete(found);
    found.close();
    this.#devices = this.#devices.filter((d) => d !== found);
    this.notify();
  }
  async refresh(device: Device) {
    await device.refresh();
    if (!this.#devices.includes(device)) return;
    this.#devices = this.#devices.slice();
    this.notify();
  }
}
const sessions = new WeakMap<DocumentSession, Registry>();
export function registry(session: DocumentSession) {
  let current = sessions.get(session);
  if (!current) {
    current = new Registry(session);
    sessions.set(session, current);
  }
  return current;
}
export function useDevices(session: DocumentSession) {
  const store = registry(session);
  return useSyncExternalStore(store.subscribe, store.list);
}
