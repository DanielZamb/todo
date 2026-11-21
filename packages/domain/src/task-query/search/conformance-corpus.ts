import { searchCases } from "./task-search-cases.ts";

const unicode = [
  ["صلى", "ﷺﷺ", [{ field: "title", start: 0, end: 1 }]],
  ["صلى وسلمصلى", "ﷺﷺ", [{ field: "title", start: 0, end: 2 }]],
  [
    "صلى",
    "ﷺ ﷺ",
    [
      { field: "title", start: 0, end: 1 },
      { field: "title", start: 2, end: 3 },
    ],
  ],
  ["𐐨", "\ud800😀 𐐀bc", [{ field: "title", start: 4, end: 8 }]],
  ["a", "𝐀", [{ field: "title", start: 0, end: 2 }]],
  [
    "cat 猫",
    "cat猫",
    [
      { field: "title", start: 0, end: 3 },
      { field: "title", start: 3, end: 4 },
    ],
  ],
  ["caqrstuvw", "abcqrstuvwx", [{ field: "title", start: 0, end: 11 }]],
] as const;

export const searchConformanceCorpus = {
  cases: searchCases,
  unicode,
  tooBroad: {
    text: "rent",
    first: { id: "a", title: "Rent" },
    repeated: {
      ids: ["b", "c", "d"],
      title: "Rent future",
      descriptionUnit: "\uFDFA",
      repeatCount: 100_000,
    },
    expected: { code: "search_too_broad", work: 5_460_037.7 },
  },
} as const;
