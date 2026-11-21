import { taskSearchCaseFold } from "./task-search-case-fold.ts";

export const wordSegments = new Intl.Segmenter("und", { granularity: "word" });

export function normalizeTaskSearch(value: string): string {
  return Array.from(
    value.normalize("NFKD").replace(/\p{M}/gu, ""),
    (character) => taskSearchCaseFold.get(character) ?? character,
  )
    .join("")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}
export const queryWords = (value: string) =>
  Array.from(wordSegments.segment(normalizeTaskSearch(value)))
    .filter((part) => part.isWordLike)
    .map((part) => part.segment);
