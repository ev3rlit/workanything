import initSqlJs from "sql.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm?url";
import { batch, type Command } from "./sql";
self.onmessage = async (event: MessageEvent<Command>) => {
  try {
    const SQL = await initSqlJs({ locateFile: () => wasm });
    const result = batch(SQL, event.data);
    self.postMessage({ result }, { transfer: [result.bytes.buffer] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
