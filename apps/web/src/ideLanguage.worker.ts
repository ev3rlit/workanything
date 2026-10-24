/// <reference lib="webworker" />
import libraries from "virtual:wa-ide-language-libs";
import { IdeLanguageEngine } from "./ideLanguageEngine";
import type { LanguageRequest, LanguageResponse } from "./ideLanguageProtocol";
import { languageResultForTransport } from "./ideLanguageProtocol";

const engine = new IdeLanguageEngine(libraries);
self.onmessage = (event: MessageEvent<LanguageRequest>) => {
  const { id, snapshot, query } = event.data;
  const started = performance.now();
  let response: LanguageResponse;
  try {
    response = {
      id,
      revision: snapshot.revision,
      result: languageResultForTransport(engine.query(snapshot, query)),
      elapsedMs: performance.now() - started,
    };
  } catch (error) {
    response = {
      id,
      revision: snapshot?.revision ?? "",
      error: error instanceof Error ? error.message : "언어 도구 요청 실패",
      elapsedMs: performance.now() - started,
    };
  }
  self.postMessage(response);
};
