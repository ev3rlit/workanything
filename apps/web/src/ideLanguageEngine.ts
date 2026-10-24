import ts from "typescript-language-service";
import {
  IDE_LANGUAGE_LIMITS,
  type LanguageSnapshot,
  type LanguageQuery,
  type LanguageResult,
  type LanguageLocation,
  type LanguageDiagnostic,
  type LanguageRenamePlan,
} from "./ideLanguageProtocol";

const encoder = new TextEncoder();
const isScript = (path: string) => /\.[cm]?[jt]s$/.test(path);
const safePath = (path: string) =>
  path.length > 0 &&
  encoder.encode(path).length <= 1024 &&
  !/[\\\u0000-\u001f\u007f-\u009f%?#:]/.test(path) &&
  path.split("/").every((part) => part && part !== "." && part !== "..");
const compilerOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowJs: true,
  checkJs: true,
  strict: true,
  noEmit: true,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  skipLibCheck: true,
  types: [],
  lib: ["lib.es2022.full.d.ts"],
};

/** A read-only in-memory compiler host. Project scripts and plugins are never executed. */
export class IdeLanguageEngine {
  private snapshot?: LanguageSnapshot;
  private files = new Map<string, { text: string; version: number }>();
  private readonly service: ts.LanguageService;
  private version = 0;
  private disposed = false;
  constructor(private readonly libraries: Record<string, string>) {
    const text = (name: string) =>
      this.files.get(name)?.text ?? libraries[name];
    const exists = (name: string) =>
      this.files.has(name) || Object.hasOwn(libraries, name);
    const host: ts.LanguageServiceHost = {
      getCompilationSettings: () => compilerOptions,
      getScriptFileNames: () => [...this.files.keys()].filter(isScript),
      getScriptVersion: (name) => String(this.files.get(name)?.version ?? 0),
      getScriptSnapshot: (name) => {
        const source = text(name);
        return source === undefined
          ? undefined
          : ts.ScriptSnapshot.fromString(source);
      },
      getCurrentDirectory: () => "/project",
      getDefaultLibFileName: () => "/lib/lib.es2022.full.d.ts",
      getProjectVersion: () => String(this.version),
      fileExists: exists,
      readFile: text,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
      directoryExists: (name) =>
        [...this.files.keys(), ...Object.keys(libraries)].some((path) =>
          path.startsWith(name.replace(/\/$/, "") + "/"),
        ),
      getDirectories: (name) => [
        ...new Set(
          [...this.files.keys(), ...Object.keys(libraries)]
            .filter((path) => path.startsWith(name.replace(/\/$/, "") + "/"))
            .map(
              (path) =>
                path.slice(name.replace(/\/$/, "").length + 1).split("/")[0],
            ),
        ),
      ],
    };
    this.service = ts.createLanguageService(
      host,
      ts.createDocumentRegistry(true, "/project"),
    );
  }
  private load(snapshot: LanguageSnapshot) {
    if (this.disposed) throw Error("언어 도구가 종료되었습니다.");
    if (
      !snapshot ||
      typeof snapshot.projectId !== "string" ||
      !/^[a-f0-9]{64}$/.test(snapshot.revision) ||
      !Array.isArray(snapshot.files) ||
      snapshot.files.length > IDE_LANGUAGE_LIMITS.files
    )
      throw Error("언어 도구 입력의 프로젝트·revision·파일 수를 확인하세요.");
    if (this.snapshot && this.snapshot.projectId !== snapshot.projectId)
      throw Error("다른 프로젝트의 언어 도구를 재사용할 수 없습니다.");
    let bytes = 0;
    const paths = new Set<string>(),
      ids = new Set<string>();
    for (const file of snapshot.files) {
      if (
        !file ||
        typeof file.id !== "string" ||
        typeof file.path !== "string" ||
        typeof file.text !== "string" ||
        !safePath(file.path) ||
        paths.has(file.path) ||
        ids.has(file.id)
      )
        throw Error("언어 도구 파일 경로·중복·원문을 확인하세요.");
      const size = encoder.encode(file.text).length;
      bytes += size;
      if (
        size > IDE_LANGUAGE_LIMITS.fileBytes ||
        bytes > IDE_LANGUAGE_LIMITS.bytes
      )
        throw Error(
          "언어 도구는 파일당 1,000,000바이트·합계 4MiB까지 지원합니다.",
        );
      paths.add(file.path);
      ids.add(file.id);
    }
    if (this.snapshot?.revision === snapshot.revision) return;
    const next = new Map<string, { text: string; version: number }>();
    for (const file of snapshot.files) {
      const name = `/project/${file.path}`,
        old = this.files.get(name);
      next.set(name, {
        text: file.text,
        version:
          old?.text === file.text ? old.version : (old?.version ?? 0) + 1,
      });
    }
    this.files = next;
    this.snapshot = snapshot;
    this.version++;
  }
  private locate(
    name: string,
    start: number,
    length: number,
  ): LanguageLocation | undefined {
    const file = this.snapshot?.files.find(
      (item) => `/project/${item.path}` === name,
    );
    if (!file) return;
    const source = this.service.getProgram()?.getSourceFile(name);
    if (!source || start < 0 || start > file.text.length) return;
    const position = source.getLineAndCharacterOfPosition(start);
    return {
      fileId: file.id,
      path: file.path,
      start,
      length,
      line: position.line + 1,
      column: position.character + 1,
      source: file.text,
    };
  }
  query(snapshot: LanguageSnapshot, query: LanguageQuery): LanguageResult {
    this.load(snapshot);
    const file = snapshot.files.find((item) => item.id === query.fileId);
    if (
      !file ||
      !isScript(file.path) ||
      !Number.isInteger(query.position) ||
      query.position < 0 ||
      query.position > file.text.length
    )
      throw Error("JS/TS 파일의 정확한 UTF-16 위치를 선택하세요.");
    const name = `/project/${file.path}`;
    if (query.action === "completions") {
      const value = this.service.getCompletionsAtPosition(
        name,
        query.position,
        {
          includeCompletionsForModuleExports: false,
          includeCompletionsWithInsertText: false,
        },
      );
      return {
        kind: "completions",
        entries: (value?.entries ?? [])
          .filter(
            (entry) =>
              !entry.hasAction &&
              !entry.source &&
              !entry.isSnippet &&
              entry.name.length <= 256,
          )
          .slice(0, 300)
          .map((entry) => ({
            name: entry.name,
            kind: entry.kind,
            detail: entry.kind,
            ...(entry.replacementSpan
              ? {
                  start: entry.replacementSpan.start,
                  length: entry.replacementSpan.length,
                }
              : {}),
          })),
      };
    }
    if (query.action === "definition" || query.action === "references") {
      const locations =
        query.action === "definition"
          ? (this.service.getDefinitionAtPosition(name, query.position) ?? [])
          : (this.service
              .findReferences(name, query.position)
              ?.flatMap((symbol) => symbol.references) ?? []);
      const seen = new Set<string>();
      const points: LanguageLocation[] = [];
      for (const location of locations) {
        const point = this.locate(
          location.fileName,
          location.textSpan.start,
          location.textSpan.length,
        );
        if (!point) continue;
        const key = `${point.fileId}:${point.start}:${point.length}`;
        if (seen.has(key)) continue;
        seen.add(key);
        points.push(point);
        if (points.length > 500) break;
      }
      return {
        kind: query.action,
        locations: points.slice(0, 500),
        truncated: points.length > 500,
      };
    }
    if (query.action === "diagnostics") {
      const diagnostics = [
        ...this.service.getSyntacticDiagnostics(name),
        ...this.service.getSemanticDiagnostics(name),
      ];
      return {
        kind: "diagnostics",
        truncated: diagnostics.length > 100,
        diagnostics: diagnostics
          .slice(0, 100)
          .flatMap((diagnostic): LanguageDiagnostic[] => {
            const point = this.locate(
              diagnostic.file?.fileName ?? name,
              diagnostic.start ?? 0,
              diagnostic.length ?? 0,
            );
            return point
              ? [
                  {
                    ...point,
                    message: ts
                      .flattenDiagnosticMessageText(
                        diagnostic.messageText,
                        "\n",
                      )
                      .slice(0, 2000),
                    code: diagnostic.code,
                    category:
                      diagnostic.category === ts.DiagnosticCategory.Error
                        ? "error"
                        : diagnostic.category === ts.DiagnosticCategory.Warning
                          ? "warning"
                          : "suggestion",
                  },
                ]
              : [];
          }),
      };
    }
    const scanner = ts.createScanner(
      ts.ScriptTarget.ES2022,
      false,
      ts.LanguageVariant.Standard,
      query.newName ?? "",
    );
    if (
      !query.newName ||
      query.newName.length > 128 ||
      scanner.scan() !== ts.SyntaxKind.Identifier ||
      scanner.getTokenText() !== query.newName ||
      scanner.scan() !== ts.SyntaxKind.EndOfFileToken
    )
      throw Error("키워드가 아닌 올바른 새 식별자를 입력하세요.");
    const info = this.service.getRenameInfo(name, query.position, {
      allowRenameOfImportPath: false,
    });
    if (!info.canRename) throw Error(info.localizedErrorMessage);
    const locations =
      this.service.findRenameLocations(
        name,
        query.position,
        false,
        false,
        true,
      ) ?? [];
    if (!locations.length || locations.length > 1000)
      throw Error("이름 변경 범위는 1~1000곳이어야 합니다.");
    const edits = locations.map((location) => {
      const point = this.locate(
        location.fileName,
        location.textSpan.start,
        location.textSpan.length,
      );
      if (!point)
        throw Error("프로젝트 밖의 정의는 이 작업에서 변경하지 않습니다.");
      const text =
        (location.prefixText ?? "") +
        query.newName! +
        (location.suffixText ?? "");
      if (text.length > 512)
        throw Error(
          "이름 변경 결과가 너무 깁니다. 원문은 변경하지 않았습니다.",
        );
      return {
        fileId: point.fileId,
        path: point.path,
        start: point.start,
        length: point.length,
        text,
      };
    });
    return {
      kind: "rename",
      projectId: snapshot.projectId,
      revision: snapshot.revision,
      displayName: info.displayName.slice(0, 256),
      newName: query.newName,
      sources: snapshot.files.map((file) => ({ ...file })),
      edits,
    } satisfies LanguageRenamePlan;
  }
  dispose() {
    if (!this.disposed) {
      this.disposed = true;
      this.service.dispose();
      this.files.clear();
      this.snapshot = undefined;
    }
  }
}
