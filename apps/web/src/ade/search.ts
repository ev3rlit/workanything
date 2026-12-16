/** One ordering for the add menu and command palette. A label match should
 * beat a term that only occurs among another tool's descriptive tags. */
export const normalizeName = (s: string) =>
  s
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s·]+/g, " ")
    .trim();

export function matchName(value: string, query: string) {
  const terms = normalizeName(query).split(" ");
  const text = normalizeName(value);
  return terms.every((term) => text.includes(term));
}

type SearchEntry = { label: string; keywords: string; toolName?: string };
export function searchEntries<T extends SearchEntry>(
  entries: readonly T[],
  query: string,
): T[] {
  const term = normalizeName(query);
  if (!term) return [...entries];
  const terms = term.split(" ");
  return entries
    .flatMap((entry) => {
      const label = normalizeName(entry.label);
      const short = entry.toolName && normalizeName(entry.toolName);
      const keywords = normalizeName(entry.keywords);
      const haystack = label + " " + keywords;
      if (!terms.every((part) => haystack.includes(part))) return [];
      const rank =
        label === term || short === term
          ? 0
          : label.startsWith(term)
            ? 1
            : label.includes(term)
              ? 2
              : terms.every((part) => label.includes(part))
                ? 3
                : keywords.split(" ").includes(term)
                  ? 4
                  : 5;
      return [{ rank, entry }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map((row) => row.entry);
}
