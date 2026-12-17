import { SCRIPT_LIMITS, type ScriptRequest } from "../scriptRuntime";
import { sha256 } from "./model";

export function isolated<T>(
  worker: Worker,
  input: unknown,
  signal?: AbortSignal,
  timeout = 15_000,
  progress?: (value: number) => void,
) {
  return new Promise<T>((resolve, reject) => {
    function close() {
      worker.terminate();
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
    const cancel = () => {
      close();
      reject(new DOMException("실행을 취소했습니다.", "AbortError"));
    };
    const timer = setTimeout(() => {
      close();
      reject(Error("실행 시간 한도를 초과했습니다."));
    }, timeout);
    if (signal?.aborted) {
      cancel();
      return;
    }
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (
      e: MessageEvent<{
        ok: boolean;
        output: T;
        error: string;
        progress?: number;
      }>,
    ) => {
      if (e.data.progress !== undefined) {
        progress?.(e.data.progress);
        return;
      }
      close();
      if (e.data.ok) resolve(e.data.output);
      else reject(Error(e.data.error || "실행 실패"));
    };
    worker.onmessageerror = worker.onerror = (event: Event) => {
      if (import.meta.env.DEV && event instanceof ErrorEvent)
        console.error(event.message, event.filename, event.lineno);
      close();
      reject(Error("격리 실행기를 시작할 수 없습니다."));
    };
    try {
      worker.postMessage(input);
    } catch (error) {
      close();
      reject(error);
    }
  });
}
export function execute(
  source: string,
  inputs: ScriptRequest["inputs"],
  signal?: AbortSignal,
) {
  return isolated<unknown[]>(
    new Worker(new URL("../script.worker.ts", import.meta.url), {
      type: "module",
    }),
    { source, inputs, width: 960, height: 540 },
    signal,
    SCRIPT_LIMITS.workerMs,
  );
}
export function compileEntry(
  source: string | { localModule: string },
  signal?: AbortSignal,
) {
  return isolated<{ js: string; version: string }>(
    new Worker(new URL("./compile.worker.ts", import.meta.url), {
      type: "module",
    }),
    source,
    signal,
  );
}
// Only JSON values cross the VM boundary. Neither the compiler's output nor the
// project source is imported by the host, even for projects opened from disk.
export async function buildEntry(
  source: string,
  inputs: ScriptRequest["inputs"] = {},
  signal?: AbortSignal,
) {
  const { js, version } = await compileEntry(source, signal);
  const values = await execute(
    "(inputs)=>{\n" + js + "\nreturn [main(inputs)]\n}",
    inputs,
    signal,
  );
  if (values.length !== 1)
    throw Error("main 함수는 결과 하나를 반환해야 합니다.");
  return {
    value: values[0],
    version,
    sourceHash: await sha256(source),
    artifactHash: await sha256(js),
  };
}

export function compileScene(
  files: Record<string, string>,
  signal?: AbortSignal,
) {
  return isolated<Record<string, string>>(
    new Worker(new URL("./compile.worker.ts", import.meta.url), {
      type: "module",
    }),
    { files },
    signal,
  );
}
