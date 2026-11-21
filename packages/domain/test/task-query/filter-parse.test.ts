import { expect, it } from "@effect/vitest";
import {
  formatTaskFilter,
  formatTaskPredicate,
  parseMixedTaskQuery,
  parseTaskFilter,
} from "@todo/domain";

const and = (...predicates: unknown[]) => ({ kind: "And", predicates });

it("parses the typed words from the research table and formats them canonically", () => {
  const source = 'p1 @"Client Launch" #OPS due:fri e>=3 est<30';
  const expected = {
    ok: true,
    filter: and(
      { kind: "Priority", priority: "P1" },
      { kind: "ProjectName", name: "Client Launch" },
      { kind: "TagName", name: "OPS" },
      { kind: "Due", day: { kind: "weekday", weekday: "friday" } },
      {
        kind: "Energy",
        number: { kind: "comparison", operator: ">=", value: 3 },
      },
      {
        kind: "Estimate",
        number: { kind: "comparison", operator: "<", value: "30" },
      },
    ),
  };
  const parsed = parseTaskFilter(source);
  expect(parsed).toEqual(expected);
  if (!parsed.ok) throw new Error("Expected a Filter");
  expect(formatTaskFilter(parsed.filter)).toBe(source);

  const words = [
    "p1",
    "p2",
    "p3",
    "p4",
    "e1",
    "e2",
    "e3",
    "e4",
    "e5",
    "e>=3",
    "light",
    "heavy",
    "e:none",
    "ready",
    "blocked",
    "@launch",
    '@"Client Launch"',
    "#ops",
    '#"field work"',
    "project-id:ProjectA",
    "tag-id:TagA",
    "today",
    "tomorrow",
    "fri",
    "Friday",
    "due:fri",
    "sch:fri",
    "due:none",
    "sch:2030-11-01",
    "s:open",
    "s:closed",
    "s:done",
    "s:cancelled",
    "s:snoozed",
    "est<30",
    "est=45",
    "est:none",
    'attachment:"rate review"',
    "id:6AA2",
  ];
  const examples = parseTaskFilter(words.join(" "));
  if (!examples.ok) throw new Error(JSON.stringify(examples.errors));
  expect(examples.filter.predicates).toHaveLength(39);
  for (const predicate of examples.filter.predicates) {
    expect(parseTaskFilter(formatTaskPredicate(predicate))).toEqual({
      ok: true,
      filter: and(predicate),
    });
  }
});

it("round-trips literal quotes and backslashes in names and ids", () => {
  const labels = ['q"z', "a\\b", 'x\\"y'];
  const inputs = ['"q\\"z"', '"a\\\\b"', '"x\\\\\\"y"'];
  const prefixes = ["@", "#", "project-id:", "tag-id:", "attachment:"];
  const keys = ["name", "name", "id", "id", "substring"];
  const kinds = ["ProjectName", "TagName", "ProjectId", "TagId", "Attachment"];
  for (const [i, prefix] of prefixes.entries()) {
    for (const [j, input] of inputs.entries()) {
      const key = keys[i];
      if (!key) throw new Error("Missing fixture key");
      const source = prefix + input;
      const parsed = parseTaskFilter(source);
      expect(parsed).toEqual({
        ok: true,
        filter: and({ kind: kinds[i], [key]: labels[j] }),
      });
      if (!parsed.ok) throw new Error("Expected a quoted value");
      expect(formatTaskFilter(parsed.filter)).toBe(source);
      expect(parseTaskFilter(formatTaskFilter(parsed.filter))).toEqual(parsed);
    }
  }
});

it("extracts typed words and retains search phrases, exclusions and separators", () => {
  expect(parseMixedTaskQuery('rent p1 @"Client Launch"')).toEqual({
    ok: true,
    filter: and(
      { kind: "Priority", priority: "P1" },
      { kind: "ProjectName", name: "Client Launch" },
    ),
    typedWords: [
      { start: 5, end: 7, predicate: { kind: "Priority", priority: "P1" } },
      {
        start: 8,
        end: 24,
        predicate: { kind: "ProjectName", name: "Client Launch" },
      },
    ],
    text: "rent",
  });
  expect(
    parseMixedTaskQuery(
      'rent\t p1  "p1 today"\n-p1 -"today fri" a"p1 today" @launch p9 e9 free',
    ),
  ).toMatchObject({
    ok: true,
    text: 'rent\t "p1 today"\n-p1 -"today fri" a"p1 today" p9 e9 free',
  });
  for (const text of [
    ' "p1 today"  ',
    "-p1",
    '-"p1 today',
    '"today p1',
    "p9 e9 free due est",
    'a"p1 today"',
  ]) {
    expect(parseMixedTaskQuery(text)).toEqual({
      ok: true,
      filter: and(),
      typedWords: [],
      text,
    });
  }
});

it("returns no text for a chip-only or omitted mixed entry", () => {
  expect(parseMixedTaskQuery("  ")).toEqual({
    ok: true,
    filter: and(),
    typedWords: [],
  });
  expect(parseMixedTaskQuery("today")).toEqual({
    ok: true,
    filter: and({ kind: "Due", day: { kind: "today" } }),
    typedWords: [
      { start: 0, end: 5, predicate: { kind: "Due", day: { kind: "today" } } },
    ],
  });
  expect(parseTaskFilter("")).toEqual({ ok: true, filter: and() });
});

it("refuses a malformed batch with literal token ranges and no partial Filter", () => {
  expect(parseMixedTaskQuery('rent P1 @"Client Launch')).toEqual({
    ok: false,
    errors: [
      { kind: "invalid-quote", start: 8, end: 23, word: '@"Client Launch' },
    ],
  });
  expect(parseMixedTaskQuery("rent est<0 due: p1 e>6")).toEqual({
    ok: false,
    errors: [
      { kind: "invalid-value", start: 5, end: 10, word: "est<0" },
      { kind: "incomplete-word", start: 11, end: 15, word: "due:" },
      { kind: "invalid-value", start: 19, end: 22, word: "e>6" },
    ],
  });
  expect(parseTaskFilter("free p9 e9 du")).toEqual({
    ok: false,
    errors: [
      { kind: "unknown-word", start: 0, end: 4, word: "free" },
      { kind: "unknown-word", start: 5, end: 7, word: "p9" },
      { kind: "unknown-word", start: 8, end: 10, word: "e9" },
      { kind: "unknown-word", start: 11, end: 13, word: "du" },
    ],
  });
  for (const word of [
    '@"bad\\q"',
    '@"a"tail',
    's:"open"',
    '#"  "',
    "project-id:",
    "id:xyz!",
    `id:${"A".repeat(37)}`,
    "id:Ａ",
    "due:2030-02-29",
    "sch:00000-01-01",
    "due:noday",
    "e=01",
    "e>0",
    "est=030",
    "est=1.5",
    "est<",
    "est=-1",
    "s:unknown",
  ]) {
    expect(parseTaskFilter(word), word).toMatchObject({
      ok: false,
      errors: [{ word, start: 0, end: word.length }],
    });
    expect(parseMixedTaskQuery(word), word).toMatchObject({ ok: false });
  }
});

it("folds only operator words and retains the exact data spelling", () => {
  expect(
    parseTaskFilter(
      'P4 HEAVY E=1 EST>=9007199254740993 SCH:MONDAY S:CLOSED DUE:NoNe @"  " TAG-ID:Foo ID:A-a',
    ),
  ).toEqual({
    ok: true,
    filter: and(
      { kind: "Priority", priority: "P4" },
      { kind: "Energy", number: { kind: "equal", value: 5 } },
      { kind: "Energy", number: { kind: "equal", value: 1 } },
      {
        kind: "Estimate",
        number: {
          kind: "comparison",
          operator: ">=",
          value: "9007199254740993",
        },
      },
      { kind: "Scheduled", day: { kind: "weekday", weekday: "monday" } },
      { kind: "Status", status: "closed" },
      { kind: "Due", day: { kind: "missing" } },
      { kind: "ProjectName", name: "  " },
      { kind: "TagId", id: "Foo" },
      { kind: "IdPrefix", prefix: "A-a" },
    ),
  });
});
