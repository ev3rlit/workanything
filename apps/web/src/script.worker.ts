import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
} from "quickjs-emscripten-core";
import release from "@jitl/quickjs-wasmfile-release-sync";
import wasm from "@jitl/quickjs-wasmfile-release-sync/wasm?url";
import { runScript, type ScriptRequest } from "./scriptRuntime";

const module = newQuickJSWASMModuleFromVariant(
  newVariant(release, { wasmLocation: wasm }),
);
self.onmessage = async (event: MessageEvent<ScriptRequest>) => {
  try {
    self.postMessage({ ok: true, output: runScript(await module, event.data) });
  } catch (error) {
    self.postMessage({
      ok: false,
      error:
        error instanceof Error ? error.message : "Script 실행에 실패했습니다.",
    });
  }
};
