import type { IdeSnapshot } from "./canvasIde";

export type IdeDiagnostic = {
  message: string;
  path?: string;
  line?: number;
  column?: number;
};

/** A project's textual location can refer only to a file in this exact run. */
export function ideDiagnosticLocation(
  diagnostic: IdeDiagnostic,
  snapshot: Pick<IdeSnapshot, "files">,
): IdeDiagnostic {
  const known = (path: string | undefined) =>
    path !== undefined && snapshot.files.some((file) => file.path === path);
  if (known(diagnostic.path)) return diagnostic;
  const match = /^(.+?):(\d+):(\d+)(?:\s|$)/.exec(diagnostic.message);
  if (!match || !known(match[1])) return diagnostic;
  const line = Number(match[2]),
    column = Number(match[3]);
  if (
    ![line, column].every(
      (value) =>
        Number.isSafeInteger(value) && value >= 1 && value <= 1_000_000,
    )
  )
    return diagnostic;
  return { ...diagnostic, path: match[1], line, column };
}
