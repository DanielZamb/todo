import { expect, it } from "@effect/vitest";
import {
  fieldWords,
  matchTaskSearch,
  matchTaskSearchSteps,
  type PreparedField,
  parseTaskSearch,
  SearchTooBroad,
  type TaskSearchExecution,
  TaskSearchWork,
  taskSearchExecution,
} from "@todo/domain";
import { searchCases } from "./task-search-cases.ts";

function prepare(value: string): PreparedField {
  const steps = fieldWords(value);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function counts(work: TaskSearchWork) {
  return [work.preparedUnits, work.damerauCells, work.clauseVisits, work.units];
}

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
function boundaries(value: string) {
  return new Set([
    ...Array.from(graphemes.segment(value), (part) => part.index),
    value.length,
  ]);
}

for (const [index, entry] of searchCases.entries()) {
  it(`keeps candidate 15 search literal ${index + 1}`, () => {
    const title = entry.title;
    const description = "description" in entry ? entry.description : null;
    const clauses = parseTaskSearch(entry.text);
    const expected =
      entry.matches === null
        ? { accepted: false, matches: [] }
        : { accepted: true, matches: entry.matches };
    const cold = taskSearchExecution();
    const result = matchTaskSearch({ title, description }, clauses, cold);
    expect(result).toEqual(expected);
    const ends = {
      title: boundaries(title),
      description: boundaries(description ?? ""),
    };
    for (const { field, start, end } of result.matches) {
      expect(ends[field].has(start)).toBe(true);
      expect(ends[field].has(end)).toBe(true);
    }
    const preparedTitle = prepare(title);
    const preparedDescription =
      description === null ? null : prepare(description);
    for (const task of [
      { title: preparedTitle, description },
      { title, description: preparedDescription },
      { title: preparedTitle, description: preparedDescription },
    ]) {
      const warm = taskSearchExecution();
      expect(matchTaskSearch(task, clauses, warm)).toEqual(expected);
      expect(counts(warm.work)).toEqual(counts(cold.work));
    }
  });
}

it("folds before deduplicating and keeps signs, phrase kinds and word order", () => {
  expect(
    parseTaskSearch(
      'ﬃ FFI İı Straße ςΣ 𐐀 CAFÉ cafe -cafe -CAFÉ "pay pay" "PAY PAY" -"pay pay" -"PAY PAY" "pay rent" "rent pay" "pay re',
    ),
  ).toEqual([
    { kind: "word", word: "ffi" },
    { kind: "word", word: "iı" },
    { kind: "word", word: "strasse" },
    { kind: "word", word: "σσ" },
    { kind: "word", word: "𐐨" },
    { kind: "word", word: "cafe" },
    { kind: "exclude-word", word: "cafe" },
    { kind: "phrase", words: ["pay", "pay"] },
    {
      kind: "exclude-phrase",
      phrase: { kind: "phrase", words: ["pay", "pay"] },
    },
    { kind: "phrase", words: ["pay", "rent"] },
    { kind: "phrase", words: ["rent", "pay"] },
    { kind: "open-phrase", words: ["pay", "re"] },
  ]);
  expect(parseTaskSearch("\ufdfa".repeat(200))).toEqual([
    { kind: "word", word: "صلى" },
    { kind: "word", word: "الله" },
    { kind: "word", word: "عليه" },
    { kind: "word", word: "وسلمصلى" },
    { kind: "word", word: "وسلم" },
  ]);
});

it.each([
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
] as const)(
  "returns original Match ranges for %s in %s",
  (text, title, matches) => {
    expect(
      matchTaskSearch({ title, description: null }, parseTaskSearch(text)),
    ).toEqual({ accepted: true, matches });
  },
);

it("removes combining marks before they can fold into letters", () => {
  expect(
    matchTaskSearch(
      { title: "α\u0345", description: null },
      parseTaskSearch("αι"),
    ),
  ).toEqual({ accepted: false, matches: [] });
});

it("orders title Match ranges before description regardless of clause order", () => {
  expect(
    matchTaskSearch(
      { title: "Straße", description: "Cafe\u0301" },
      parseTaskSearch("cafe strasse"),
    ),
  ).toEqual({
    accepted: true,
    matches: [
      { field: "title", start: 0, end: 6 },
      { field: "description", start: 0, end: 5 },
    ],
  });
});

it("prepares whole graphemes and counts punctuation and whitespace", () => {
  const steps = fieldWords("ﷺ A!\n", 1);
  let step = steps.next();
  let checkpoints = 0;
  while (!step.done) {
    expect(step.value).toBeUndefined();
    checkpoints++;
    step = steps.next();
  }
  expect(checkpoints).toBe(16);
  expect(step.value).toEqual({
    preparedUnits: 22,
    words: [
      { text: "صلى", start: 0, end: 1 },
      { text: "الله", start: 0, end: 1 },
      { text: "عليه", start: 0, end: 1 },
      { text: "وسلم", start: 0, end: 1 },
      { text: "a", start: 2, end: 3 },
    ],
  });
});

it("accepts supplied blank text without touching either field", () => {
  const execution = taskSearchExecution();
  expect(
    matchTaskSearch(
      {
        get title(): string {
          throw new Error("title read");
        },
        get description(): null {
          throw new Error("description read");
        },
      },
      parseTaskSearch("  "),
      execution,
    ),
  ).toEqual({ accepted: true, matches: [] });
  expect(counts(execution.work)).toEqual([0, 0, 0, 0]);
});

it("charges identical counters for cold and mixed fields through the final check", () => {
  const title = "abcde";
  const description = "abxde abxde";
  const clauses = parseTaskSearch("abcde ABCDE");
  for (const task of [
    { title, description },
    { title: prepare(title), description },
    { title, description: prepare(description) },
    { title: prepare(title), description: prepare(description) },
  ]) {
    const work = new TaskSearchWork(17.6);
    expect(
      matchTaskSearch(task, clauses, { work, prepare: fieldWords }),
    ).toEqual({
      accepted: true,
      matches: [
        { field: "title", start: 0, end: 5 },
        { field: "description", start: 0, end: 5 },
        { field: "description", start: 6, end: 11 },
      ],
    });
    expect(counts(work)).toEqual([16, 13, 3, 17.6]);
    const refusing = new TaskSearchWork(17.5);
    expect(() =>
      matchTaskSearch(task, clauses, { work: refusing, prepare: fieldWords }),
    ).toThrow(
      expect.objectContaining({ code: "search_too_broad", work: 17.6 }),
    );
    expect(counts(refusing)).toEqual([16, 13, 3, 17.6]);
  }
});

it.each([
  ["-abxde", false],
  ["-absent", true],
  ['"abxde abxde"', true],
  ['"abxde abx', true],
  ['-"abxde abxde"', false],
  ['-"abxde abx', false],
] as const)("charges every candidate visit for %s", (text, accepted) => {
  const execution = taskSearchExecution();
  expect(
    matchTaskSearch(
      { title: "abcde", description: "abxde abxde" },
      parseTaskSearch(text),
      execution,
    ).accepted,
  ).toBe(accepted);
  expect(counts(execution.work)).toEqual([16, 0, 3, 16.3]);
});

it("charges each occurrence of the same prepared field across fields and Tasks", () => {
  const field = prepare("abxde");
  const clauses = parseTaskSearch("abcde");
  const execution = taskSearchExecution();
  for (let index = 0; index < 2; index++) {
    expect(
      matchTaskSearch({ title: field, description: field }, clauses, execution),
    ).toEqual({
      accepted: true,
      matches: [
        { field: "title", start: 0, end: 5 },
        { field: "description", start: 0, end: 5 },
      ],
    });
  }
  expect(counts(execution.work)).toEqual([20, 52, 4, 25.6]);
});

it("accepts exactly 5,000,000 units across Tasks and refuses the next charge", () => {
  const execution = taskSearchExecution();
  const clauses = parseTaskSearch("-z");
  const repeated = prepare("a".repeat(100_000));
  const last = prepare("a".repeat(99_995));
  for (let index = 0; index < 49; index++) {
    expect(
      matchTaskSearch(
        { title: repeated, description: null },
        clauses,
        execution,
      ),
    ).toEqual({ accepted: true, matches: [] });
  }
  expect(
    matchTaskSearch({ title: last, description: null }, clauses, execution),
  ).toEqual({ accepted: true, matches: [] });
  expect(counts(execution.work)).toEqual([4_999_995, 0, 50, 5_000_000]);
  expect(() =>
    matchTaskSearch({ title: "x", description: null }, clauses, execution),
  ).toThrow(
    expect.objectContaining({ code: "search_too_broad", work: 5_000_001 }),
  );
  expect(counts(execution.work)).toEqual([4_999_996, 0, 50, 5_000_001]);
});

it.each(["x", '"x"'])(
  "checks work at the first over-budget checkpoint for %s",
  (query) => {
    const work = new TaskSearchWork(1851.1);
    const steps = matchTaskSearchSteps(
      { title: prepare("x ".repeat(900)), description: null },
      parseTaskSearch(query),
      { work, prepare: fieldWords },
    );
    expect(() => steps.next()).toThrow(
      expect.objectContaining({ code: "search_too_broad", work: 1851.2 }),
    );
    expect(counts(work)).toEqual([1800, 0, 512, 1851.2]);
    expect(steps.next()).toEqual({ done: true, value: undefined });
  },
);

function trackedPreparation(work = new TaskSearchWork()) {
  const calls: string[] = [];
  const execution: TaskSearchExecution = {
    work,
    prepare: function* (value) {
      calls.push(`start:${value}`);
      try {
        yield;
        calls.push(`resume:${value}`);
        return yield* fieldWords(value);
      } finally {
        calls.push(`close:${value}`);
      }
    },
  };
  const steps = matchTaskSearchSteps(
    { title: "title", description: "description" },
    parseTaskSearch("tit"),
    execution,
  );
  return { calls, steps };
}

it("closes suspended preparation on return without resuming it", () => {
  const { calls, steps } = trackedPreparation();
  expect(steps.next()).toEqual({ done: false, value: undefined });
  expect(steps.return({ accepted: false, matches: [] })).toEqual({
    done: true,
    value: { accepted: false, matches: [] },
  });
  expect(steps.next()).toEqual({ done: true, value: undefined });
  expect(calls).toEqual(["start:title", "close:title"]);
});

it("closes suspended preparation when the meter refuses at a checkpoint", () => {
  const work = new TaskSearchWork(0);
  expect(() =>
    matchTaskSearch({ title: "x", description: null }, parseTaskSearch("x"), {
      work,
      prepare: fieldWords,
    }),
  ).toThrow(SearchTooBroad);
  const { calls, steps } = trackedPreparation(work);
  expect(() => steps.next()).toThrow(
    expect.objectContaining({ code: "search_too_broad", work: 1 }),
  );
  expect(steps.next()).toEqual({ done: true, value: undefined });
  expect(calls).toEqual(["start:title", "close:title"]);
});
