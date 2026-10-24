// Read-only presentation of the canonical string. No normalization, preferred
// EOL state, alternate source, or document metadata is created here.
export type IdeTextEol = "none" | "lf" | "crlf" | "cr" | "mixed";
export function ideTextEol(source: string): IdeTextEol {
  const crlf = /\r\n/.test(source),
    lf = /(^|[^\r])\n/.test(source),
    cr = /\r(?!\n)/.test(source);
  if (Number(crlf) + Number(lf) + Number(cr) > 1) return "mixed";
  return crlf ? "crlf" : lf ? "lf" : cr ? "cr" : "none";
}
export function ideTextEolLabel(value: IdeTextEol): string {
  return {
    none: "줄바꿈 없음 · 새 줄 LF",
    lf: "현재 LF · 새 줄 LF",
    crlf: "현재 CRLF · 새 줄 LF · 혼합 가능",
    cr: "현재 CR · 새 줄 LF · 혼합 가능",
    mixed: "현재 줄바꿈 혼합 · 새 줄 LF",
  }[value];
}
