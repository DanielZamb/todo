import { describe, expect, it } from "@effect/vitest";
import {
  fieldWords,
  matchTaskSearch,
  type PreparedField,
  parseTaskSearch,
  prepareField,
  SearchTooBroad,
  searchConformanceCorpus,
  TaskSearchWork,
  taskSearchExecution,
} from "@todo/domain";
import {
  normalizeTaskSearch,
  wordSegments,
} from "../../src/task-query/search/normalize.ts";

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

function referencePrepareField(value: string): PreparedField {
  let normalized = "";
  const origins: { start: number; end: number }[] = [];
  for (const part of graphemes.segment(value)) {
    const folded = normalizeTaskSearch(part.segment);
    normalized += folded;
    const origin = {
      start: part.index,
      end: part.index + part.segment.length,
    };
    for (let index = 0; index < folded.length; index++) origins.push(origin);
  }
  const words: { text: string; start: number; end: number }[] = [];
  for (const part of wordSegments.segment(normalized)) {
    if (part.isWordLike) {
      const first = origins[part.index];
      const last = origins[part.index + part.segment.length - 1];
      if (first && last) {
        words.push({ text: part.segment, start: first.start, end: last.end });
      }
    }
  }
  return { words, preparedUnits: normalized.length };
}

function drainFieldWords(value: string): PreparedField {
  const steps = fieldWords(value);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

describe("Track A search fast path parity", () => {
  it("matches reference fieldWords bit-for-bit across corpus, ASCII punctuation, and adversarial Unicode", () => {
    const inputs: string[] = [
      "",
      "   \t\n\r\n  ",
      "hello world 123",
      "Uppercase ASCII Title and DESCRIPTION 99",
      "don't v1.2.3 foo_bar a-b:c 1,000.50 test@example.com",
      "Cafe\u0301 na\u00efve re\u0301sume\u0301 \u0130stanbul Stra\u00dfe \u1E9E \uFB03",
      "a\u0301\u0308b foo\r\nbar\r\nbaz",
      "Caf\u00e9 Stra\u00dfe na\u00efve r\u00e9sum\u00e9 \u2014 \u65e5\u672c\u8a9e 12345",
      "\ud83d\ude00 Cafe\u0301 \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66 \ud83c\uddfa\ud83c\uddf8 1\ufe0f\u20e3",
      "\u060012 \u0600\u0601e\u0301 \ufdfa \ud800\ud83d\ude00 \ud801\udc28bc",
      "soft\u00adhyphen zero\u200bwidth join\u200ded \u03b1\u0345 \u041f\u0440\u0438\u0432\u0435\u0442 \u0391\u03b8\u03ae\u03bd\u03b1",
      "\u1100\u1161\u11a8 Hangul \ud55c\uae00 e\u0301xample end",
      ...searchConformanceCorpus.cases.flatMap((entry) =>
        "description" in entry && entry.description !== null
          ? [entry.title, entry.description]
          : [entry.title],
      ),
      ...searchConformanceCorpus.unicode.map(([, title]) => title),
    ];

    for (const input of inputs) {
      const ref = referencePrepareField(input);
      expect(prepareField(input)).toEqual(ref);
      expect(drainFieldWords(input)).toEqual(ref);
    }
  });

  it("matches reference matchTaskSearch and work counters across phrases, excludes, fuzzy, and too-broad limits", () => {
    const tasks = [
      {
        title: "\ud83d\ude00 Cafe\u0301 Stra\u00dfe pay\u2014rent",
        description:
          "Detailed note with don't v1.2 \u65e5\u672c\u8a9e \u041f\u0440\u0438\u0432\u0435\u0442 1,000.50 draft and re\u0301sume\u0301.",
      },
      {
        title: "abcqrstuvwx",
        description: "exactphrase openphrase match here notexcluded",
      },
    ];
    const queries = [
      "cafe",
      "strasse",
      '"pay rent"',
      '"cafe strasse"',
      '"openphrase mat',
      "caqrstuvw",
      "detailed -missing",
      '-"excluded phrase"',
      '-"exactphrase openphrase"',
      "re\u0301sume\u0301 \u65e5\u672c\u8a9e",
    ];

    for (const task of tasks) {
      for (const query of queries) {
        const clauses = parseTaskSearch(query);
        const fastExec = taskSearchExecution();
        const refExec = {
          work: new TaskSearchWork(),
          prepare: fieldWords,
        };
        const fastRes = matchTaskSearch(task, clauses, fastExec);
        const refRes = matchTaskSearch(task, clauses, refExec);
        expect(fastRes).toEqual(refRes);
        expect({
          preparedUnits: fastExec.work.preparedUnits,
          damerauCells: fastExec.work.damerauCells,
          clauseVisits: fastExec.work.clauseVisits,
          units: fastExec.work.units,
        }).toEqual({
          preparedUnits: refExec.work.preparedUnits,
          damerauCells: refExec.work.damerauCells,
          clauseVisits: refExec.work.clauseVisits,
          units: refExec.work.units,
        });
      }
    }

    // Verify SearchTooBroad triggers at exact work limit in sync path
    const longText = "x ".repeat(600);
    const overLimitWork = new TaskSearchWork(1200);
    expect(() =>
      matchTaskSearch(
        { title: longText, description: null },
        parseTaskSearch("x"),
        { work: overLimitWork, prepare: fieldWords, prepareSync: prepareField },
      ),
    ).toThrow(SearchTooBroad);
  });
});
