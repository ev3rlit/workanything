import { z } from "zod";
import { useSyncExternalStore } from "react";
import type { CanvasObject, DocumentSession } from "../../document";
import type { SurfaceProps } from "../types";
import { errorText, ade } from "../model";
import { fingerprint, referenceIndex } from "../versions";
import { readForRelease } from "../agent/sources";
import {
  failure,
  DeviceFailure,
  inputHash,
  type Device,
  type Picture,
  type Result,
} from "../devices/client";
import { picture } from "../../../../compute-host/protocol";
import { asBlob, drawPixels, readPixels, surface } from "./pixels";
import { guideSchema, guidePrompt } from "./style";
import { derived, prepare } from "./store";

export const recipes = {
  generate: "텍스트로 생성",
  variation: "기준으로 생성",
  blend: "두 이미지 혼합",
  tint: "팔레트 색조",
  blur: "흐림",
  quantize: "색상 수 제한",
  invert: "반전",
} as const;
export type Options = Pick<
  Picture,
  | "recipe"
  | "side"
  | "amount"
  | "color"
  | "prompt"
  | "negative"
  | "steps"
  | "seed"
>;
const saved = z.object({
  engine: z.literal("ComfyUI"),
  recipe: picture.shape.recipe,
  side: picture.shape.side,
  amount: picture.shape.amount,
  color: picture.shape.color,
  negative: picture.shape.negative,
  steps: picture.shape.steps,
  seed: picture.shape.seed,
  model: picture.shape.model,
  version: z.string().max(24),
  guide: z.string().max(180).nullable(),
  baseLength: z.int().min(0).max(2000).optional(),
  workflow: z.array(z.string().max(80)).max(32),
});
export function previous(item: CanvasObject) {
  const data = ade(item);
  const config = saved.safeParse(data?.conditions).data;
  if (!config || typeof data?.prompt !== "string") return;
  const { recipe, amount, side, negative, steps, seed, color, baseLength } =
    config;
  const prompt = data.prompt
    .slice(0, baseLength ?? data.prompt.length)
    .slice(0, 1800);
  const options: Options = {
    recipe,
    amount,
    side,
    negative,
    steps,
    seed,
    color,
    prompt,
  };
  return {
    options,
    ref: config.guide ?? "",
    model: config.model,
    version: config.version,
    workflow: config.workflow,
  };
}
export type Recall = NonNullable<ReturnType<typeof previous>>;
export function taskOptions(
  options: Options,
  device: Device,
  reference?: CanvasObject,
) {
  const { recipe } = options;
  const guide = guideSchema.safeParse(ade(reference)?.guide).data;
  const inference = recipe === "generate" || recipe === "variation";
  const guideText = inference && guide ? guidePrompt(guide) : "";
  const prompt = inference
    ? [options.prompt.trim(), guideText].filter(Boolean).join("\n")
    : "";
  if (prompt.length > 2000)
    throw Error("기준을 포함해 2,000자까지 생성할 수 있습니다.");
  if (inference && (!device.info.images?.model || !prompt))
    throw Error("모델과 프롬프트를 확인하세요.");
  if (recipe === "blend" && !reference)
    throw Error("혼합할 이미지를 선택하세요.");
  if (recipe === "variation" && !guide)
    throw Error("얼굴 영역이 있는 스타일 기준을 선택하세요.");
  return {
    ...options,
    prompt,
    ...(inference
      ? { model: device.info.images?.model }
      : { negative: "", steps: 1, seed: 0 }),
  };
}
async function encode(
  session: DocumentSession,
  item: CanvasObject,
  limit: number,
  signal: AbortSignal,
  keep?: Picture["keep"],
) {
  const { pixels } = await readPixels(session, item, signal);
  const scale = Math.min(1, limit / Math.max(pixels.width, pixels.height));
  const w = Math.max(1, Math.round(pixels.width * scale)),
    h = Math.max(1, Math.round(pixels.height * scale));
  const side = Math.max(w, h);
  const ctx = keep ? surface(side, side) : surface(w, h);
  const x = (ctx.canvas.width - w) / 2,
    y = (ctx.canvas.height - h) / 2;
  if (keep) {
    ctx.fillStyle = "#e3e7ec";
    ctx.fillRect(0, 0, side, side);
  }
  ctx.drawImage(drawPixels(pixels), x, y, w, h);
  const area: Picture["keep"] = keep
    ? [
        (x + keep[0] * w) / side,
        (y + keep[1] * h) / side,
        (x + keep[2] * w) / side,
        (y + keep[3] * h) / side,
      ]
    : undefined;
  const file = await asBlob(ctx.canvas);
  if (file.size > 9 * 1024 * 1024)
    throw Error("이미지를 줄인 다음 다시 시도하세요.");
  signal.throwIfAborted();
  const bytes = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("이미지를 변환하지 못했습니다."));
    reader.readAsDataURL(file);
  });
  return { bytes, area };
}
type Product = Extract<Result, { kind: "image" }>;
type Ready = {
  product: Product;
  save: (signal: AbortSignal) => Promise<CanvasObject>;
  prompt: string;
  recipe: Options["recipe"];
};
type State = {
  status:
    | "idle"
    | "preparing"
    | "queued"
    | "running"
    | "receiving"
    | "cancelled"
    | "failed"
    | "done";
  issue?: string;
  ready?: Ready;
};
export const working = (s: State) =>
  ["preparing", "queued", "running", "receiving"].includes(s.status);
function delay(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 500);
    signal.addEventListener("abort", stop, { once: true });
  });
}

class ImageJob {
  private state: State = { status: "idle" };
  private current?: AbortController;
  private listeners = new Set<() => void>();
  private observe?: () => void;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  read = () => this.state;
  private emit(next: State) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
  cancel = () => this.current?.abort();
  clear = () => {
    this.observe?.();
    this.observe = undefined;
    this.cancel();
    this.current = undefined;
    this.emit({ status: "idle" });
  };
  async run(
    props: SurfaceProps,
    device: Device,
    options: Options,
    reference?: CanvasObject,
  ) {
    if (working(this.state)) return;
    this.clear();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, device.signal]);
    this.current = controller;
    this.emit({ status: "preparing" });
    let submitted = false;
    const id = crypto.randomUUID();
    const { session, object } = props;
    try {
      const { check, captured } = prepare(props, reference ? [reference] : []);
      let seen = session.snapshot().objects;
      this.observe = session.subscribe(() => {
        if (
          session.snapshot().objects === seen &&
          session.editable &&
          !session.viewOnly &&
          (session.personal || session.snapshot().connection === "online")
        )
          return;
        seen = session.snapshot().objects;
        try {
          check();
        } catch {
          this.clear();
          this.emit({
            status: "failed",
            issue: "원본 또는 접근 권한이 변경됐습니다.",
          });
        }
      });
      const allowed = async () => {
        const now = referenceIndex((await readForRelease(session)).objects);
        check();
        signal.throwIfAborted();
        if (
          captured.some(
            (o) =>
              !now.has(o.id) || fingerprint(o) !== fingerprint(now.get(o.id)!),
          )
        )
          throw Error("전송 전 원본이 바뀌었습니다.");
      };
      const { recipe } = options;
      const max = device.info.images?.maxSide;
      if (!max || options.side > max)
        throw Error("허용한 이미지 크기를 확인하세요.");
      const config = taskOptions(options, device, reference);
      const source =
        recipe !== "generate" && recipe !== "variation"
          ? await encode(session, object, max, signal)
          : undefined;
      const keep =
        recipe === "variation"
          ? guideSchema.parse(ade(reference)?.guide).portrait
          : undefined;
      const guideFile =
        (recipe === "blend" || recipe === "variation") && reference
          ? await encode(session, reference, max, signal, keep)
          : undefined;
      const input = picture.safeParse({
        kind: "image",
        ...config,
        source: source?.bytes,
        reference: guideFile?.bytes,
        keep: guideFile?.area,
      });
      if (!input.success) throw Error("크기와 생성 조건을 확인하세요.");
      const digest = await inputHash(input.data);
      await allowed();
      submitted = true;
      let row = await device.status(id, input.data, undefined, false, signal);
      while (row.status === "running" || row.status === "queued") {
        if (this.state.status !== row.status) this.emit({ status: row.status });
        await delay(signal);
        row = await device.status(id, undefined, undefined, false, signal);
      }
      submitted = false;
      if (row.status !== "done") throw Error(failure(row));
      this.emit({ status: "receiving" });
      const product = await device.result(row, input.data, signal);
      if (product.kind !== "image") throw Error("이미지 결과가 없습니다.");
      await allowed();
      const elapsedMs =
        row.ended && row.started ? row.ended - row.started : undefined;
      const save = async (abort: AbortSignal) => {
        check();
        abort.throwIfAborted();
        if (
          this.current !== controller ||
          this.state.ready?.product !== product
        )
          throw Error("요청이 변경되었습니다.");
        const validate = () => {
          check();
          abort.throwIfAborted();
          if (
            this.current !== controller ||
            session
              .snapshot()
              .objects.some(
                (o) =>
                  ade(o)?.sourceId === object.id &&
                  ade(o)?.generation === digest,
              )
          )
            throw Error("이미 저장했거나 변경된 요청입니다.");
        };
        validate();
        const { prompt, ...controls } = config;
        const conditions = {
          ...controls,
          baseLength: options.prompt.trim().length,
          engine: "ComfyUI",
          version: product.version,
          workflow: product.workflow,
          source: product.source ?? null,
          reference: product.reference ?? null,
          keep: guideFile?.area ?? null,
          result: product.sha256,
          elapsedMs,
          guide: reference?.id ?? null,
        };
        const result = await derived(props, product.file, {
          title: object.title + " · " + recipes[recipe],
          kind: "generated-art",
          inputs: reference ? [reference] : [],
          signal: abort,
          validate,
          fields: { conditions, prompt, generation: digest },
        });
        this.clear();
        return result;
      };
      this.emit({
        status: "done",
        ready: { product, save, prompt: config.prompt, recipe },
      });
    } catch (e) {
      if (submitted && signal.aborted && !device.signal.aborted)
        void device.status(id, undefined, undefined, true).catch(() => {});
      if (this.current !== controller) return;
      this.observe?.();
      this.observe = undefined;
      if (controller.signal.aborted) this.emit({ status: "cancelled" });
      else
        this.emit({
          status: "failed",
          issue: device.signal.aborted
            ? "기기 연결 해제"
            : e instanceof DeviceFailure && e.status === 0
              ? "연결 끊김 · 기기에서 실행 상태를 확인하세요."
              : errorText(e),
        });
    }
  }
}
const jobs = new WeakMap<DocumentSession, Map<string, ImageJob>>();
export function useImageJob({ session, object }: SurfaceProps) {
  let map = jobs.get(session);
  if (!map) {
    map = new Map();
    jobs.set(session, map);
  }
  let job = map.get(object.id);
  if (!job) {
    job = new ImageJob();
    map.set(object.id, job);
    session.doc.once("destroy", job.clear);
  }
  const state = useSyncExternalStore(job.subscribe, job.read);
  return { job, state };
}
