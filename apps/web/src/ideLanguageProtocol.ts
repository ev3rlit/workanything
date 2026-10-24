export const IDE_LANGUAGE_VERSION = "typescript-6.0.3";
export const IDE_LANGUAGE_LIMITS = {
  files: 128,
  bytes: 4 * 1024 * 1024,
  fileBytes: 1_000_000,
  timeoutMs: 8000,
  workers: 2,
} as const;
export type LanguageFile = { id: string; path: string; text: string };
export type LanguageSnapshot = {
  projectId: string;
  revision: string;
  files: LanguageFile[];
};
export type LanguageLocation = {
  fileId: string;
  path: string;
  start: number;
  length: number;
  line: number;
  column: number;
  source: string;
};
export type LanguageDiagnostic = LanguageLocation & {
  message: string;
  code: number;
  category: "error" | "warning" | "suggestion";
};
export type LanguageCompletion = {
  name: string;
  kind: string;
  detail: string;
  start?: number;
  length?: number;
};
export type LanguageEdit = {
  fileId: string;
  path: string;
  start: number;
  length: number;
  text: string;
};
export type LanguageRenamePlan = {
  kind: "rename";
  projectId: string;
  revision: string;
  displayName: string;
  newName: string;
  sources: LanguageFile[];
  edits: LanguageEdit[];
};
export type LanguageQuery = {
  action:
    "completions" | "definition" | "references" | "diagnostics" | "rename";
  fileId: string;
  position: number;
  newName?: string;
};
export type LanguageResult =
  | { kind: "completions"; entries: LanguageCompletion[] }
  | {
      kind: "definition" | "references";
      locations: LanguageLocation[];
      truncated?: boolean;
    }
  | {
      kind: "diagnostics";
      diagnostics: LanguageDiagnostic[];
      truncated?: boolean;
    }
  | LanguageRenamePlan;
export type LanguageRequest = {
  id: number;
  snapshot: LanguageSnapshot;
  query: LanguageQuery;
};
export type LanguageResponse = {
  id: number;
  revision: string;
  result?: LanguageResult;
  error?: string;
  elapsedMs: number;
};
/** Source strings already exist in the request snapshot; never clone them once per result span. */
export function languageResultForTransport(
  result: LanguageResult,
): LanguageResult {
  if (result.kind === "definition" || result.kind === "references")
    return {
      ...result,
      locations: result.locations.map((location) => ({
        ...location,
        source: "",
      })),
    };
  if (result.kind === "diagnostics")
    return {
      ...result,
      diagnostics: result.diagnostics.map((location) => ({
        ...location,
        source: "",
      })),
    };
  if (result.kind === "rename") return { ...result, sources: [] };
  return result;
}
export function languageResultWithSources(
  result: LanguageResult,
  snapshot: LanguageSnapshot,
): LanguageResult {
  const source = (fileId: string) =>
    snapshot.files.find((file) => file.id === fileId)?.text ?? "";
  if (result.kind === "definition" || result.kind === "references")
    return {
      ...result,
      locations: result.locations.map((location) => ({
        ...location,
        source: source(location.fileId),
      })),
    };
  if (result.kind === "diagnostics")
    return {
      ...result,
      diagnostics: result.diagnostics.map((location) => ({
        ...location,
        source: source(location.fileId),
      })),
    };
  if (result.kind === "rename") return { ...result, sources: snapshot.files };
  return result;
}
