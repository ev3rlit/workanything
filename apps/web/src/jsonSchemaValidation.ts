export type SchemaResult = {
  valid: boolean;
  errors: { path: string; message: string }[];
};
/** Local, bounded validation. No schema or document is sent to a server. */
export function validateJsonSchema(
  schema: unknown,
  value: unknown,
  signal?: AbortSignal,
): Promise<SchemaResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("검증을 취소했습니다."));
      return;
    }
    if (
      JSON.stringify(schema).length > 1024 * 1024 ||
      JSON.stringify(value).length > 1024 * 1024
    ) {
      reject(new Error("스키마와 JSON은 각각 1MiB 이내로 검증하세요."));
      return;
    }
    const worker = new Worker(
      new URL("./jsonSchema.worker.ts", import.meta.url),
      { type: "module" },
    );
    const close = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      worker.terminate();
    };
    const cancel = () => {
      close();
      reject(new Error("검증을 취소했습니다."));
    };
    const timer = setTimeout(() => {
      close();
      reject(
        new Error(
          "검증 시간이 3초를 넘었습니다. 스키마를 단순하게 하거나 입력을 줄이세요.",
        ),
      );
    }, 3000);
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }) => {
      close();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = () => {
      close();
      reject(new Error("스키마 검증을 시작하지 못했습니다. 다시 시도하세요."));
    };
    worker.postMessage({ schema, value });
  });
}
