import { expect, it } from "@effect/vitest";
import {
  matchTaskSearch,
  parseTaskSearch,
  type SearchMatch,
} from "@todo/domain";

it.each([
  ["ﬃx", "ffiy", null],
  ["ﬃxy", "ffizyTAIL", 9],
  ["ﬃabcde", "ffixycde", null],
  ["ﬃabcdef", "ffixycdef", 9],
  ["𐐨abc", "𐐀abx", null],
  ["𐐨abcd", "𐐀abxd", 6],
  ["abcde", "abxcdeTAIL", 10],
  ["abcde", "abde", 4],
] as const)(
  "uses the folded code-point budget for %s in %s",
  (text, title, end) => {
    const result = matchTaskSearch(
      { title, description: null },
      parseTaskSearch(text),
    );
    expect(result).toEqual(
      end === null
        ? { accepted: false, matches: [] }
        : { accepted: true, matches: [{ field: "title", start: 0, end }] },
    );
  },
);

it.each([
  ['"ffixy"', false, []],
  ['"ffiz', true, [{ field: "title", start: 0, end: 9 }]],
  ["ffixy -ffixy", true, [{ field: "title", start: 0, end: 9 }]],
  ["ffixy -ffiz", false, []],
  ['ffixy -"ffiz"', true, [{ field: "title", start: 0, end: 9 }]],
  ['ffixy -"ffiz', false, []],
] satisfies readonly [string, boolean, readonly SearchMatch[]][])(
  "applies the clause-specific rules to %s",
  (text, accepted, matches) => {
    expect(
      matchTaskSearch(
        { title: "ffizyTAIL", description: null },
        parseTaskSearch(text),
      ),
    ).toEqual({ accepted, matches });
  },
);

it("orders and merges original grapheme ranges when positive clauses overlap", () => {
  const task = { title: "👩🏾‍💻 Cafe\u0301 ﷺ", description: "𐐀bc Straße" };
  const result = matchTaskSearch(
    task,
    parseTaskSearch('strasse "صلى الله" cafe صلى 𐐨 -draft'),
  );
  expect(result).toEqual({
    accepted: true,
    matches: [
      { field: "title", start: 8, end: 13 },
      { field: "title", start: 14, end: 15 },
      { field: "description", start: 0, end: 4 },
      { field: "description", start: 5, end: 11 },
    ],
  });
  expect(
    result.matches.map(({ field, start, end }) =>
      task[field].slice(start, end),
    ),
  ).toEqual(["Cafe\u0301", "ﷺ", "𐐀bc", "Straße"]);
});
