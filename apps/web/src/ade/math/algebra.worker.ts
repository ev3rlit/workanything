import { algebra } from "./algebra";
import { calculatorSettings } from "./settings";
self.onmessage = (e) => {
  try {
    self.postMessage({
      ok: true,
      output: algebra(calculatorSettings.parse(e.data)),
    });
  } catch (e) {
    self.postMessage({
      ok: false,
      error: e instanceof Error ? e.message : "기호 계산 실패",
    });
  }
};
