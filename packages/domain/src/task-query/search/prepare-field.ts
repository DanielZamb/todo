import { normalizeTaskSearch, wordSegments } from "./normalize.ts";

export type Word = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
};
export type PreparedField = {
  readonly words: readonly Word[];
  readonly preparedUnits: number;
};

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

export function* fieldWords(
  value: string,
  chunkSize = 512,
): Generator<void, PreparedField> {
  let normalized = "";
  const origins: { start: number; end: number }[] = [];
  let processed = 0;
  for (const part of graphemes.segment(value)) {
    const folded = normalizeTaskSearch(part.segment);
    normalized += folded;
    const origin = { start: part.index, end: part.index + part.segment.length };
    for (let index = 0; index < folded.length; index++) origins.push(origin);
    if (++processed % chunkSize === 0) yield;
  }
  const result: Word[] = [];
  for (const part of wordSegments.segment(normalized)) {
    if (part.isWordLike) {
      const first = origins[part.index];
      const last = origins[part.index + part.segment.length - 1];
      if (first && last)
        result.push({ text: part.segment, start: first.start, end: last.end });
    }
    if (++processed % chunkSize === 0) yield;
  }
  return { words: result, preparedUnits: normalized.length };
}
