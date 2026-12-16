import { trials, type Trial } from "./trials";
self.onmessage = (event: MessageEvent<Trial>) => {
  try {
    const output = trials(event.data, (progress) =>
      self.postMessage({ progress }),
    );
    self.postMessage({ ok: true, output });
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
