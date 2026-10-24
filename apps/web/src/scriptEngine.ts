import {
  SCRIPT_LIMITS,
  scriptInputs,
  scriptObjects,
  type ScriptSpec,
} from "./scriptRuntime";
import type { CanvasObject } from "./document";

let running = 0;
const waiting: Array<() => void> = [];
async function acquireWorker(signal?: AbortSignal): Promise<() => void> {
  if (waiting.length >= 128)
    throw new Error(
      "Script 실행 대기가 많습니다. 다른 생성이 끝난 뒤 다시 계산하세요.",
    );
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener("abort", cancel);
      running++;
      resolve();
    };
    const cancel = () => {
      const index = waiting.indexOf(start);
      if (index >= 0) waiting.splice(index, 1);
      reject(new Error("Script 실행이 취소되었습니다."));
    };
    if (signal?.aborted) {
      reject(new Error("Script 실행이 취소되었습니다."));
      return;
    }
    if (running < 4) start();
    else {
      waiting.push(start);
      signal?.addEventListener("abort", cancel, { once: true });
    }
  });
  return () => {
    running--;
    waiting.shift()?.();
  };
}

export function scriptSpec(object: CanvasObject): ScriptSpec | undefined {
  const spec = object.data.script as ScriptSpec | undefined;
  if (
    object.kind !== "script" ||
    spec?.namespace !== "workanything.script.v1" ||
    !spec.inputs ||
    typeof spec.inputs !== "object" ||
    Array.isArray(spec.inputs) ||
    !spec.values ||
    typeof spec.values !== "object" ||
    Array.isArray(spec.values)
  )
    return undefined;
  if (
    Object.keys(spec.inputs).length > 32 ||
    !Object.values(spec.inputs).every(
      (input) =>
        input &&
        typeof input === "object" &&
        typeof input.id === "string" &&
        typeof input.label === "string" &&
        input.label.length <= 128 &&
        ["number", "string", "boolean", "color", "select"].includes(
          input.type,
        ) &&
        ["string", "number", "boolean"].includes(typeof input.default) &&
        (input.options === undefined ||
          (Array.isArray(input.options) &&
            input.options.length <= 32 &&
            input.options.every(
              (value) => typeof value === "string" && value.length <= 256,
            ))),
    )
  )
    return undefined;
  return spec;
}
export async function generateScript(
  object: CanvasObject,
  signal?: AbortSignal,
): Promise<CanvasObject[]> {
  const spec = scriptSpec(object);
  if (!spec)
    throw new Error("지원하지 않는 Script 오브젝트입니다. 원문은 보존됩니다.");
  const inputs = scriptInputs(spec);
  if (signal?.aborted) throw new Error("Script 실행이 취소되었습니다.");
  const release = await acquireWorker(signal);
  try {
    if (signal?.aborted) throw new Error("Script 실행이 취소되었습니다.");
    const worker = new Worker(new URL("./script.worker.ts", import.meta.url), {
      type: "module",
    });
    return await new Promise<CanvasObject[]>((resolve, reject) => {
      let done = false;
      const finish = (error?: Error, nodes?: CanvasObject[]) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        worker.terminate();
        if (error) reject(error);
        else resolve(nodes ?? []);
      };
      const cancel = () => finish(new Error("Script 실행이 취소되었습니다."));
      const timer = setTimeout(
        () => finish(new Error("Script 실행 시간 제한을 초과했습니다.")),
        SCRIPT_LIMITS.workerMs,
      );
      signal?.addEventListener("abort", cancel, { once: true });
      worker.onmessage = (event) => {
        try {
          if (!event.data.ok) throw new Error(String(event.data.error));
          finish(undefined, scriptObjects(object, event.data.output));
        } catch (error) {
          finish(
            error instanceof Error ? error : new Error("Script 결과 형식 오류"),
          );
        }
      };
      worker.onerror = () =>
        finish(
          new Error(
            "Script 실행기를 불러오지 못했습니다. 자체 서버의 WASM 자산을 확인하세요.",
          ),
        );
      worker.postMessage({
        source: object.text,
        inputs,
        width: object.width,
        height: object.height,
      });
    });
  } finally {
    release();
  }
}

export const DEFAULT_SCRIPT = `function generate(input, canvas) {
  const nodes = [];
  for (let i = 0; i < input.count; i++) {
    nodes.push({ id: "card-" + i, kind: "shape", x: i * 130, y: 12,
      width: 116, height: 76, color: input.color,
      text: input.label + " " + (i + 1), data: { design: { radius: 8 } } });
  }
  return nodes;
}`;
export const DEFAULT_SCRIPT_SPEC: ScriptSpec = {
  namespace: "workanything.script.v1",
  inputs: {
    count: {
      id: "count",
      label: "개수",
      type: "number",
      default: 3,
      min: 1,
      max: 12,
    },
    label: { id: "label", label: "문구", type: "string", default: "아이디어" },
    color: { id: "color", label: "색", type: "color", default: "#dce9ff" },
  },
  values: {},
};

export async function materializeScripts(
  objects: CanvasObject[],
  selected: Set<string>,
  signal?: AbortSignal,
): Promise<{ objects: CanvasObject[]; warnings: string[] }> {
  const expanded: CanvasObject[] = [],
    warnings: string[] = [];
  let attempts = 0;
  for (const object of objects) {
    if (object.kind !== "script" || !selected.has(object.id)) {
      expanded.push(object);
      continue;
    }
    let nodes: CanvasObject[] = [],
      error = "";
    try {
      if (attempts++ >= 8)
        throw new Error(
          "한 번에 내보내는 Script는 최대 8개입니다. 범위를 나누어 내보내세요.",
        );
      nodes = await generateScript(object, signal);
    } catch (reason) {
      if (signal?.aborted) throw reason;
      error = reason instanceof Error ? reason.message : "Script 생성 실패";
      warnings.push(`${object.title}: ${error}`);
    }
    expanded.push(
      {
        ...object,
        kind: "frame",
        text: error ? `Script 생성 오류: ${error}` : "",
        data: {
          ...object.data,
          design: { layout: { direction: "none", clip: true } },
        },
      },
      ...nodes,
    );
    warnings.push(
      `${object.title}: 원문과 입력으로 계산한 정적 레이어를 내보냅니다. 출력 HTML에서 Script를 실행하지 않습니다.`,
    );
  }
  return { objects: expanded, warnings };
}
