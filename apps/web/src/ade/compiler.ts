import ts from "typescript-language-service";
import { IdeLanguageEngine } from "../ideLanguageEngine";
import { SCRIPT_LIMITS } from "../scriptRuntime";

export async function compile(
  source: string,
  libraries: Record<string, string>,
  localModule = false,
) {
  if (new TextEncoder().encode(source).length > SCRIPT_LIMITS.sourceBytes)
    throw Error("TS 원문은 64 KiB 이내로 작성하세요.");
  const engine = new IdeLanguageEngine(libraries);
  try {
    const id = "entry",
      path = "src/main.ts";
    const projectId = "ade",
      files = [{ id, path, text: source }];
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify({ projectId, files })),
    );
    const revision = Array.from(new Uint8Array(bytes), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
    const result = engine.query(
      { projectId, revision, files },
      { action: "diagnostics", fileId: id, position: 0 },
    );
    if (result.kind !== "diagnostics") throw Error("빌드 진단에 실패했습니다.");
    const errors = result.diagnostics.filter((d) => d.category === "error");
    if (errors.length || result.truncated)
      throw Error(
        errors
          .slice(0, 5)
          .map(
            (d) =>
              path +
              " " +
              d.line +
              ":" +
              d.column +
              " TS" +
              d.code +
              " " +
              d.message,
          )
          .join("\n") || "진단이 너무 많습니다.",
      );
    const js = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: localModule ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
      },
    }).outputText;
    return { js, version: ts.version };
  } finally {
    engine.dispose();
  }
}
