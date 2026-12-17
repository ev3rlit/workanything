import ts from "typescript-language-service";

// Only emit text here. All module evaluation takes place inside the sandbox.
export function compileFiles(files: Record<string, string>) {
  const output: Record<string, string> = {};
  for (const [name, text] of Object.entries(files)) {
    if (name.endsWith(".json")) {
      try {
        JSON.parse(text);
      } catch (error) {
        throw Error(name + " · " + String(error));
      }
      output[name] = "module.exports=JSON.parse(" + JSON.stringify(text) + ");";
      continue;
    }
    const result = ts.transpileModule(text, {
      fileName: name,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        ignoreDeprecations: "6.0",
      },
    });
    const error = result.diagnostics?.find(
      (d) => d.category === ts.DiagnosticCategory.Error,
    );
    if (error) {
      const pos = error.file?.getLineAndCharacterOfPosition(error.start ?? 0);
      throw Error(
        name +
          " " +
          ((pos?.line ?? 0) + 1) +
          ":" +
          ((pos?.character ?? 0) + 1) +
          " · " +
          ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      );
    }
    output[name] = result.outputText;
  }
  return output;
}
