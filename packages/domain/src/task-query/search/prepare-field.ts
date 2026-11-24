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

const maxTokenWordCacheSize = 4096;
const maxCachedTokenLength = 128;
const maxUnsafeSliceCacheSize = 4096;
const maxCachedUnsafeSliceLength = 16;

type CachedTokenWord = {
  readonly text: string;
  readonly offset: number;
  readonly length: number;
};
const tokenWordCache = new Map<string, readonly CachedTokenWord[]>();

type CachedUnsafeSegment = {
  readonly folded: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly hasLoneSurrogate: boolean;
};
const unsafeSliceCache = new Map<string, readonly CachedUnsafeSegment[]>();

/**
 * Code units guaranteed by UAX #29 to form standalone grapheme clusters when
 * adjacent to other standalone BMP code units and whose NFKD/case-fold produces
 * no combining/format/joiner code units.
 */
const safeStandaloneBmp = new Uint8Array(65536);
/**
 * Code units in normalized text where UAX #29 word breaks never merge across
 * ASCII whitespace tokens `[ \t\n\r]+`. Non-tag UTF-16 surrogates are included
 * because emoji/SMP letters never merge across whitespace.
 */
const safeNormalizedWordChar = new Uint8Array(65536);
/**
 * Fast BMP fold table:
 * - `>= 0`: single UTF-16 code unit result
 * - `-1`: not yet populated (only for `safeStandaloneBmp[c] === 1`)
 * - `-2`: multi-char or empty expansion stored in `multiBmpFold`
 */
const singleBmpFold = new Int32Array(65536).fill(-1);
const multiBmpFold = new Map<number, string>();

for (let c = 0; c < 65536; c++) {
  const isSafe =
    (c >= 0x20 && c <= 0x7e) ||
    c === 0x09 ||
    c === 0x0a ||
    (c >= 0x00c0 && c <= 0x024f) ||
    (c >= 0x0370 && c <= 0x03ff) ||
    (c >= 0x0400 && c <= 0x0481) ||
    (c >= 0x048a && c <= 0x052f) ||
    (c >= 0x2010 && c <= 0x2027) ||
    (c >= 0x4e00 && c <= 0x9fff);
  if (isSafe) safeStandaloneBmp[c] = 1;
  if (
    isSafe ||
    c === 0x0d ||
    (c >= 0x00a0 && c <= 0x02ff) ||
    (c >= 0xd800 && c <= 0xdfff && c !== 0xdb40)
  ) {
    safeNormalizedWordChar[c] = 1;
  }
  if (c < 0x80) {
    singleBmpFold[c] = c >= 65 && c <= 90 ? c + 32 : c;
  }
}

const utf16Decoder = new TextDecoder("utf-16le");
const scratchMaxLen = 131_072;
const scratchCodes = new Uint16Array(scratchMaxLen);
const scratchStarts = new Int32Array(scratchMaxLen);
const scratchEnds = new Int32Array(scratchMaxLen);

function isAsciiWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function isSimpleAsciiWordChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

function containsLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 >= value.length) return true;
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function populateBmpFold(code: number): number {
  const folded = normalizeTaskSearch(String.fromCharCode(code));
  if (folded.length === 1) {
    const fc = folded.charCodeAt(0);
    singleBmpFold[code] = fc;
    return fc;
  }
  multiBmpFold.set(code, folded);
  singleBmpFold[code] = -2;
  return -2;
}

function segmentUnsafeSlice(slice: string): readonly CachedUnsafeSegment[] {
  const cached =
    slice.length <= maxCachedUnsafeSliceLength
      ? unsafeSliceCache.get(slice)
      : undefined;
  if (cached !== undefined) return cached;
  const built: CachedUnsafeSegment[] = [];
  for (const part of graphemes.segment(slice)) {
    const folded = normalizeTaskSearch(part.segment);
    if (folded.length > 0) {
      built.push({
        folded,
        startOffset: part.index,
        endOffset: part.index + part.segment.length,
        hasLoneSurrogate: containsLoneSurrogate(folded),
      });
    }
  }
  if (slice.length <= maxCachedUnsafeSliceLength) {
    if (unsafeSliceCache.size >= maxUnsafeSliceCacheSize)
      unsafeSliceCache.clear();
    unsafeSliceCache.set(slice, built);
  }
  return built;
}

function segmentTokenWords(token: string): readonly CachedTokenWord[] {
  const cached =
    token.length <= maxCachedTokenLength
      ? tokenWordCache.get(token)
      : undefined;
  if (cached !== undefined) return cached;
  const parts: CachedTokenWord[] = [];
  for (const part of wordSegments.segment(token)) {
    if (part.isWordLike) {
      parts.push({
        text: part.segment,
        offset: part.index,
        length: part.segment.length,
      });
    }
  }
  if (token.length <= maxCachedTokenLength) {
    if (tokenWordCache.size >= maxTokenWordCacheSize) tokenWordCache.clear();
    tokenWordCache.set(token, parts);
  }
  return parts;
}

function scanSimpleAsciiWords(normalized: string): Word[] {
  const words: Word[] = [];
  let inWord = false;
  let start = 0;
  for (let i = 0; i < normalized.length; i++) {
    if (isSimpleAsciiWordChar(normalized.charCodeAt(i))) {
      if (!inWord) {
        inWord = true;
        start = i;
      }
    } else if (inWord) {
      words.push({ text: normalized.slice(start, i), start, end: i });
      inWord = false;
    }
  }
  if (inWord) {
    words.push({
      text: normalized.slice(start),
      start,
      end: normalized.length,
    });
  }
  return words;
}

function segmentMixedWords(
  normalized: string,
  outCodes: Uint16Array,
  originStarts: Int32Array,
  originEnds: Int32Array,
  normSimpleAscii: boolean,
  normSafeTokenSplit: boolean,
): Word[] {
  const words: Word[] = [];
  const nLen = normalized.length;
  if (nLen === 0) return words;

  if (normSimpleAscii) {
    let inWord = false;
    let start = 0;
    for (let k = 0; k < nLen; k++) {
      if (isSimpleAsciiWordChar(outCodes[k]!)) {
        if (!inWord) {
          inWord = true;
          start = k;
        }
      } else if (inWord) {
        words.push({
          text: normalized.slice(start, k),
          start: originStarts[start]!,
          end: originEnds[k - 1]!,
        });
        inWord = false;
      }
    }
    if (inWord) {
      words.push({
        text: normalized.slice(start),
        start: originStarts[start]!,
        end: originEnds[nLen - 1]!,
      });
    }
    return words;
  }

  if (normSafeTokenSplit) {
    let pos = 0;
    while (pos < nLen) {
      while (pos < nLen && isAsciiWhitespace(outCodes[pos]!)) pos++;
      if (pos >= nLen) break;
      const tokStart = pos;
      let tokenPureSimple = true;
      while (pos < nLen) {
        const tc = outCodes[pos]!;
        if (isAsciiWhitespace(tc)) break;
        if (!isSimpleAsciiWordChar(tc)) tokenPureSimple = false;
        pos++;
      }
      if (tokenPureSimple) {
        words.push({
          text: normalized.slice(tokStart, pos),
          start: originStarts[tokStart]!,
          end: originEnds[pos - 1]!,
        });
      } else {
        const token = normalized.slice(tokStart, pos);
        for (const sub of segmentTokenWords(token)) {
          words.push({
            text: sub.text,
            start: originStarts[tokStart + sub.offset]!,
            end: originEnds[tokStart + sub.offset + sub.length - 1]!,
          });
        }
      }
    }
    return words;
  }

  for (const part of wordSegments.segment(normalized)) {
    if (part.isWordLike) {
      const start = originStarts[part.index];
      const end = originEnds[part.index + part.segment.length - 1];
      if (start !== undefined && end !== undefined) {
        words.push({ text: part.segment, start, end });
      }
    }
  }
  return words;
}

/**
 * Synchronous, allocation-light preparation producing identical `PreparedField`
 * words and `preparedUnits` to `fieldWords`.
 */
export function prepareField(value: string): PreparedField {
  const len = value.length;
  if (len === 0) return { words: [], preparedUnits: 0 };

  let isPureAscii = true;
  let hasUpperAscii = false;
  let isSimpleAscii = true;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0x80) {
      isPureAscii = false;
      isSimpleAscii = false;
      break;
    }
    if (c >= 65 && c <= 90) {
      hasUpperAscii = true;
    } else if (
      !(c >= 97 && c <= 122) &&
      !(c >= 48 && c <= 57) &&
      !isAsciiWhitespace(c)
    ) {
      isSimpleAscii = false;
    }
  }

  if (isPureAscii) {
    const normalized = hasUpperAscii ? value.toLowerCase() : value;
    if (isSimpleAscii) {
      return {
        words: scanSimpleAsciiWords(normalized),
        preparedUnits: normalized.length,
      };
    }
    const words: Word[] = [];
    for (const part of wordSegments.segment(normalized)) {
      if (part.isWordLike) {
        words.push({
          text: part.segment,
          start: part.index,
          end: part.index + part.segment.length,
        });
      }
    }
    return { words, preparedUnits: normalized.length };
  }

  const useScratch = len <= scratchMaxLen / 2;
  let capacity = useScratch ? scratchMaxLen : len * 2 + 16;
  let outCodes = useScratch ? scratchCodes : new Uint16Array(capacity);
  let originStarts = useScratch ? scratchStarts : new Int32Array(capacity);
  let originEnds = useScratch ? scratchEnds : new Int32Array(capacity);

  const growCapacity = (needed: number) => {
    while (capacity < needed) capacity *= 2;
    const nextCodes = new Uint16Array(capacity);
    nextCodes.set(outCodes);
    outCodes = nextCodes;
    const nextStarts = new Int32Array(capacity);
    nextStarts.set(originStarts);
    originStarts = nextStarts;
    const nextEnds = new Int32Array(capacity);
    nextEnds.set(originEnds);
    originEnds = nextEnds;
  };

  let outLen = 0;
  let normSimpleAscii = true;
  let normSafeTokenSplit = true;
  let hasLoneSurrogate = false;

  let i = 0;
  while (i < len) {
    const c = value.charCodeAt(i);
    if (
      safeStandaloneBmp[c] === 1 &&
      (i + 1 === len || safeStandaloneBmp[value.charCodeAt(i + 1)] === 1)
    ) {
      let cached = singleBmpFold[c]!;
      if (cached === -1) cached = populateBmpFold(c);
      if (cached >= 0) {
        if (outLen + 1 > capacity) growCapacity(outLen + 1);
        outCodes[outLen] = cached;
        originStarts[outLen] = i;
        originEnds[outLen] = i + 1;
        if (
          normSimpleAscii &&
          !isSimpleAsciiWordChar(cached) &&
          !isAsciiWhitespace(cached)
        ) {
          normSimpleAscii = false;
        }
        if (normSafeTokenSplit && safeNormalizedWordChar[cached] !== 1) {
          normSafeTokenSplit = false;
        }
        outLen++;
      } else {
        const folded = multiBmpFold.get(c)!;
        if (folded.length > 0) {
          if (outLen + folded.length > capacity)
            growCapacity(outLen + folded.length);
          for (let k = 0; k < folded.length; k++) {
            const fc = folded.charCodeAt(k);
            if (
              normSimpleAscii &&
              !isSimpleAsciiWordChar(fc) &&
              !isAsciiWhitespace(fc)
            ) {
              normSimpleAscii = false;
            }
            if (normSafeTokenSplit && safeNormalizedWordChar[fc] !== 1) {
              normSafeTokenSplit = false;
            }
            outCodes[outLen] = fc;
            originStarts[outLen] = i;
            originEnds[outLen] = i + 1;
            outLen++;
          }
        }
      }
      i++;
      continue;
    }

    let j = i + 1;
    while (j < len) {
      if (
        safeStandaloneBmp[value.charCodeAt(j - 1)] === 1 &&
        safeStandaloneBmp[value.charCodeAt(j)] === 1
      ) {
        break;
      }
      j++;
    }
    const entries = segmentUnsafeSlice(value.slice(i, j));
    for (let e = 0; e < entries.length; e++) {
      const entry = entries[e]!;
      const folded = entry.folded;
      if (entry.hasLoneSurrogate) hasLoneSurrogate = true;
      if (outLen + folded.length > capacity)
        growCapacity(outLen + folded.length);
      const start = i + entry.startOffset;
      const end = i + entry.endOffset;
      for (let k = 0; k < folded.length; k++) {
        const fc = folded.charCodeAt(k);
        if (
          normSimpleAscii &&
          !isSimpleAsciiWordChar(fc) &&
          !isAsciiWhitespace(fc)
        ) {
          normSimpleAscii = false;
        }
        if (normSafeTokenSplit && safeNormalizedWordChar[fc] !== 1) {
          normSafeTokenSplit = false;
        }
        outCodes[outLen] = fc;
        originStarts[outLen] = start;
        originEnds[outLen] = end;
        outLen++;
      }
    }
    i = j;
  }

  if (outLen === 0) return { words: [], preparedUnits: 0 };

  let normalized: string;
  if (!hasLoneSurrogate) {
    normalized = utf16Decoder.decode(outCodes.subarray(0, outLen));
  } else {
    const parts: string[] = [];
    for (let offset = 0; offset < outLen; offset += 8192) {
      const chunk = outCodes.subarray(offset, Math.min(outLen, offset + 8192));
      parts.push(String.fromCharCode(...chunk));
    }
    normalized = parts.join("");
  }

  return {
    words: segmentMixedWords(
      normalized,
      outCodes,
      originStarts,
      originEnds,
      normSimpleAscii,
      normSafeTokenSplit,
    ),
    preparedUnits: normalized.length,
  };
}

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
