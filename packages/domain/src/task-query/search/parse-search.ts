import { queryWords } from "./normalize.ts";

type Phrase =
  | { readonly kind: "phrase"; readonly words: readonly string[] }
  | { readonly kind: "open-phrase"; readonly words: readonly string[] };
export type SearchClause =
  | { readonly kind: "word"; readonly word: string }
  | { readonly kind: "exclude-word"; readonly word: string }
  | Phrase
  | { readonly kind: "exclude-phrase"; readonly phrase: Phrase };

export function parseTaskSearch(value: string): readonly SearchClause[] {
  const clauses: SearchClause[] = [];
  let index = 0;
  while (index < value.length) {
    if (/\s/u.test(value.charAt(index))) {
      index++;
      continue;
    }
    const exclude =
      value.charAt(index) === "-" &&
      (index === 0 || /\s/u.test(value.charAt(index - 1)));
    if (exclude) index++;
    while (index < value.length && !/\s/u.test(value.charAt(index))) {
      if (value.charAt(index) === '"') {
        const end = value.indexOf('"', index + 1);
        const content = queryWords(
          value.slice(index + 1, end === -1 ? value.length : end),
        );
        if (content.length) {
          const phrase: Phrase = {
            kind: end === -1 ? "open-phrase" : "phrase",
            words: content,
          };
          clauses.push(exclude ? { kind: "exclude-phrase", phrase } : phrase);
        }
        index = end === -1 ? value.length : end + 1;
      } else {
        const start = index;
        while (index < value.length && !/[\s"]/u.test(value.charAt(index)))
          index++;
        for (const word of queryWords(value.slice(start, index)))
          clauses.push({ kind: exclude ? "exclude-word" : "word", word });
      }
    }
  }
  const unique = new Map<string, SearchClause>();
  for (const clause of clauses) unique.set(JSON.stringify(clause), clause);
  return Array.from(unique.values());
}
