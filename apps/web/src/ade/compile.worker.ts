import { compileFiles } from "./levels/compile";
import libraries from "virtual:wa-ide-language-libs";
import { compile } from "./compiler";
self.onmessage = async (
  event: MessageEvent<
    string | { localModule: string } | { files: Record<string, string> }
  >,
) => {
  const request = event.data;
  try {
    self.postMessage({
      ok: true,
      output:
        typeof request === "string"
          ? await compile(request, libraries)
          : "files" in request
            ? compileFiles(request.files)
            : await compile(request.localModule, libraries, true),
    });
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
