import type { CanvasObject } from "./document";
import { resolvedConnectorChildren } from "./figjamDrawing";
import {
  designOf,
  documentTheme,
  ordered,
  resolveVariable,
  type Paint,
  type ThemeValues,
} from "./design";
import { stopsOf, type RGBA } from "./paint";
import {
  MATERIAL_LIMITS,
  materialDimensions,
  validateShader,
} from "./shaderPolicy";
import type { MaterialInput } from "./material.worker";
export type ShaderUniform = {
  id: string;
  name: string;
  type: "number" | "color" | "boolean";
  value: string | number | boolean;
  variableId?: string;
};
export type ShaderSpec = {
  namespace: "workanything.shader.v1";
  uniforms: Record<string, ShaderUniform>;
};
export const DEFAULT_SHADER_SPEC: ShaderSpec = {
  namespace: "workanything.shader.v1",
  uniforms: {},
};
export const isRasterPaint = (paint: Paint) =>
  ["angular", "mesh", "shader"].includes(paint.type);
export function colorValue(color: string, opacity = 1): RGBA {
  if (!CSS.supports("color", color))
    throw new Error(`색을 해석할 수 없습니다: ${color}`);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const c = context.getImageData(0, 0, 1, 1).data;
  return [
    c[0] / 255,
    c[1] / 255,
    c[2] / 255,
    (c[3] / 255) * Math.max(0, Math.min(1, opacity)),
  ];
}
export function materialInput(
  paint: Paint,
  object: CanvasObject,
  objects: CanvasObject[],
  time = 0,
  pointer: [number, number] = [0.5, 0.5],
): MaterialInput {
  const colors: Record<string, RGBA> = {};
  for (const stop of stopsOf(paint))
    colors[stop.id] = colorValue(stop.color, stop.opacity ?? 1);
  for (const point of Object.values(paint.mesh?.points ?? {}))
    colors[point.id] = colorValue(point.color, point.opacity ?? 1);
  const input: MaterialInput = {
    paint,
    width: object.width,
    height: object.height,
    colors,
    time,
    pointer,
  };
  if (paint.type === "shader") {
    const shader = objects.find(
        (item) => item.id === paint.shaderId && item.kind === "shader",
      ),
      spec = shader?.data.shader as ShaderSpec | undefined;
    if (!shader || spec?.namespace !== "workanything.shader.v1")
      throw new Error(
        "Shader 원본이 없습니다. 원본 연결 또는 정적 캡처를 확인하세요.",
      );
    const uniforms: Record<string, number | boolean | RGBA> = {};
    for (const item of Object.values(spec.uniforms ?? {})) {
      const resolved = item.variableId
        ? resolveVariable(
            objects,
            item.variableId,
            (object.data.__resolvedTheme as ThemeValues | undefined) ??
              documentTheme(objects),
            item.type,
          )
        : { value: item.value, issues: [] };
      if (resolved.issues.length) throw new Error(resolved.issues.join(" · "));
      if (item.type === "color")
        uniforms[item.name] = colorValue(String(resolved.value));
      else if (item.type === "boolean")
        uniforms[item.name] = Boolean(resolved.value);
      else {
        const value = Number(resolved.value);
        if (!Number.isFinite(value))
          throw new Error(`입력 ${item.name}은 유한한 숫자여야 합니다.`);
        uniforms[item.name] = value;
      }
    }
    validateShader(shader.text, Object.keys(uniforms));
    input.source = shader.text;
    input.uniforms = uniforms;
  }
  return input;
}
type Job = {
  id: number;
  input: MaterialInput;
  resolve: (bitmap: ImageBitmap) => void;
  reject: (error: Error) => void;
};
let worker: Worker | undefined,
  current: Job | undefined,
  timer: ReturnType<typeof setTimeout> | undefined,
  sequence = 0,
  broken = "",
  lastStarted = 0,
  workerStartedAt = 0,
  workerReadyAt = 0;
const queue: Job[] = [];
const leases = new Set<symbol>();
export function acquireMaterialLease() {
  if (leases.size >= MATERIAL_LIMITS.maxActive)
    throw new Error(
      "동시에 표시하는 효과는 8개 오브젝트까지입니다. 다른 효과를 화면 밖으로 이동하세요.",
    );
  const lease = Symbol();
  leases.add(lease);
  return () => leases.delete(lease);
}
export const materialMetrics = {
  renders: 0,
  errors: 0,
  workerRestarts: 0,
  workerStarts: 0,
  lastStartupMs: 0,
  maxStartupMs: 0,
  totalStartupMs: 0,
  lastRenderMs: 0,
  maxRenderMs: 0,
  totalRenderMs: 0,
  bootstrapTimeouts: 0,
  renderTimeouts: 0,
  totalMs: 0,
  maxMs: 0,
  queuePeak: 0,
  embeddedFontBytes: 0,
  captures: 0,
  captureTotalMs: 0,
  captureMaxMs: 0,
  encodeTotalMs: 0,
  encodeMaxMs: 0,
  encodedBytes: 0,
};
function fail(message: string) {
  broken = message;
  worker?.terminate();
  worker = undefined;
  clearTimeout(timer);
  current?.reject(new Error(message));
  current = undefined;
  for (const job of queue.splice(0)) {
    job.input.content?.close();
    job.reject(new Error(message));
  }
  materialMetrics.errors++;
  window.dispatchEvent(
    new CustomEvent("workanything:material-metrics", {
      detail: { ...materialMetrics },
    }),
  );
}
function drain() {
  if (current || !queue.length || document.visibilityState !== "visible")
    return;
  if (broken) {
    fail(broken);
    return;
  }
  const delay = 1000 / MATERIAL_LIMITS.fps - (performance.now() - lastStarted);
  if (delay > 0) {
    clearTimeout(timer);
    timer = setTimeout(drain, delay);
    return;
  }
  if (!worker) {
    workerStartedAt = performance.now();
    workerReadyAt = 0;
    materialMetrics.workerStarts++;
    worker = new Worker(new URL("./material.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onerror = () =>
      fail("효과 Worker를 실행할 수 없습니다. 정적 캡처는 보존됩니다.");
    worker.onmessage = (
      event: MessageEvent<{
        id?: number;
        ready?: boolean;
        bitmap?: ImageBitmap;
        error?: string;
      }>,
    ) => {
      if (event.data.ready) {
        workerReadyAt = performance.now();
        const startupMs = workerReadyAt - workerStartedAt;
        materialMetrics.lastStartupMs = startupMs;
        materialMetrics.maxStartupMs = Math.max(
          materialMetrics.maxStartupMs,
          startupMs,
        );
        materialMetrics.totalStartupMs += startupMs;
        window.dispatchEvent(
          new CustomEvent("workanything:material-metrics", {
            detail: { ...materialMetrics },
          }),
        );
        return;
      }
      const job = current;
      if (!job || job.id !== event.data.id) {
        event.data.bitmap?.close();
        return;
      }
      clearTimeout(timer);
      current = undefined;
      const elapsed = performance.now() - lastStarted;
      const renderMs = performance.now() - Math.max(lastStarted, workerReadyAt);
      materialMetrics.lastRenderMs = renderMs;
      materialMetrics.maxRenderMs = Math.max(
        materialMetrics.maxRenderMs,
        renderMs,
      );
      materialMetrics.totalRenderMs += renderMs;
      materialMetrics.totalMs += elapsed;
      materialMetrics.maxMs = Math.max(materialMetrics.maxMs, elapsed);
      if (event.data.error) {
        materialMetrics.errors++;
        job.reject(new Error(event.data.error));
      } else if (event.data.bitmap) {
        materialMetrics.renders++;
        window.dispatchEvent(
          new CustomEvent("workanything:material-metrics", {
            detail: { ...materialMetrics },
          }),
        );
        job.resolve(event.data.bitmap);
      } else job.reject(new Error("효과 응답이 비어 있습니다."));
      drain();
    };
  }
  current = queue.shift()!;
  lastStarted = performance.now();
  timer = setTimeout(() => {
    if (document.visibilityState !== "visible") return;
    if (workerReadyAt) materialMetrics.renderTimeouts++;
    else materialMetrics.bootstrapTimeouts++;
    fail(
      "효과가 3초 제한을 초과했습니다. GPU Worker를 중지했습니다. 원문을 수정한 후 다시 시도하세요.",
    );
  }, MATERIAL_LIMITS.deadlineMs);
  worker.postMessage(
    { id: current.id, input: current.input },
    current.input.content ? [current.input.content] : [],
  );
}
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    if (document.visibilityState === "visible") {
      if (current)
        timer = setTimeout(
          () =>
            fail(
              "효과가 활성 상태의 3초 제한을 초과했습니다. 원문과 저장 캡처는 보존됩니다.",
            ),
          MATERIAL_LIMITS.deadlineMs,
        );
      else drain();
    }
  });
export function resetMaterials() {
  if (current || queue.length) fail("효과를 다시 시작했습니다.");
  worker?.terminate();
  worker = undefined;
  broken = "";
  materialMetrics.workerRestarts++;
}
export function renderMaterial(input: MaterialInput): Promise<ImageBitmap> {
  materialDimensions(input.width, input.height);
  if (broken) {
    input.content?.close();
    return Promise.reject(new Error(broken));
  }
  if (queue.length >= MATERIAL_LIMITS.maxQueue) {
    input.content?.close();
    return Promise.reject(
      new Error("효과 대기열이 가득 찼습니다. 최대 32개씩 처리합니다."),
    );
  }
  return new Promise((resolve, reject) => {
    queue.push({ id: ++sequence, input, resolve, reject });
    materialMetrics.queuePeak = Math.max(
      materialMetrics.queuePeak,
      queue.length,
    );
    drain();
  });
}
export function bitmapPng(bitmap: ImageBitmap): string {
  const started = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const encoded = canvas.toDataURL("image/png"),
    elapsed = performance.now() - started;
  materialMetrics.encodeTotalMs += elapsed;
  materialMetrics.encodeMaxMs = Math.max(materialMetrics.encodeMaxMs, elapsed);
  materialMetrics.encodedBytes += encoded.length;
  return encoded;
}
/** Finite frame for HTML/SVG/PDF exporters; never mutates shared state. Caller owns resulting data URIs. */
export async function materializePaints(
  objects: CanvasObject[],
  options: {
    sourceObjects?: CanvasObject[];
    time?: number;
    pointer?: [number, number];
    signal?: AbortSignal;
    loadAsset?: (url: string) => Promise<unknown>;
  } = {},
) {
  const warnings: string[] = [],
    all = options.sourceObjects ?? objects;
  let exportCount = 0;
  const visit = async (object: CanvasObject): Promise<CanvasObject> => {
    if (object.kind.startsWith("plugin:")) return object;
    options.signal?.throwIfAborted();
    const images: Record<string, string> = {};
    for (const paint of ordered(designOf(object).fills))
      if (isRasterPaint(paint)) {
        if (exportCount++ >= MATERIAL_LIMITS.maxExportPaints) {
          if (exportCount === MATERIAL_LIMITS.maxExportPaints + 1)
            warnings.push(
              "정적 출력의 고급 채우기는 64개 이내입니다. 나머지 원문은 문서에 보존됩니다.",
            );
          continue;
        }
        try {
          images[paint.id] = bitmapPng(
            await renderMaterial(
              materialInput(
                paint,
                object,
                all,
                options.time ?? 0,
                options.pointer ?? [0.5, 0.5],
              ),
            ),
          );
        } catch (error) {
          warnings.push(
            `${object.title}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    const resolvedChildren = Array.isArray(object.data.__resolvedChildren)
      ? object.data.__resolvedChildren
      : undefined;
    const rawChildren = (object as { children?: unknown }).children;
    const nodeChildren = Array.isArray(rawChildren) ? rawChildren : undefined;
    const children = resolvedConnectorChildren(object);
    const materializedChildren = children
      ? await Promise.all(children.map(visit))
      : undefined;
    return {
      ...object,
      ...(nodeChildren ? { children: materializedChildren } : {}),
      data: {
        ...object.data,
        __materializedPaints: images,
        ...(resolvedChildren
          ? { __resolvedChildren: materializedChildren }
          : {}),
      },
    };
  };
  return { objects: await Promise.all(objects.map(visit)), warnings };
}
