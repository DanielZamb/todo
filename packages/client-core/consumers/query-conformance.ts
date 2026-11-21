import {
  fieldWords,
  matchTaskSearch,
  type PreparedField,
  parseTaskSearch,
  type SearchMatch,
  SearchTooBroad,
  searchConformanceCorpus,
  taskSearchExecution,
} from "@todo/domain";
import { matching } from "../test/query-pipeline-cases.ts";
import {
  frame,
  full,
  openFeed,
  setup,
  snapshotAt,
  task,
  work,
} from "../test/sync-fixture.ts";

export function literal(actual: unknown, expected: unknown, label: string) {
  const observed = JSON.stringify(actual);
  const wanted = JSON.stringify(expected);
  if (observed !== wanted)
    throw new Error(`${label} expected ${wanted}; observed ${observed}`);
}

function prepare(text: string): PreparedField {
  const steps = fieldWords(text);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

async function sha256(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

type Literal = {
  readonly text: string;
  readonly title: string;
  readonly description?: string;
  readonly matches: readonly SearchMatch[] | null;
};

async function publicRows(entry: Literal) {
  const fields = { title: entry.title, description: entry.description ?? null };
  const cut = full({
    tasks: [task("z", work.id, fields), task("a", work.id, fields)],
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    return matching(
      await sync.queryTasks({
        view: { kind: "list" },
        input: { kind: "text", text: entry.text },
      }),
    );
  } finally {
    sync.stop();
    await sync.done;
  }
}

export async function verifySearchConformance() {
  const corpus_sha256 = await sha256(searchConformanceCorpus);
  const corpus_bytes = new TextEncoder().encode(
    JSON.stringify(searchConformanceCorpus),
  ).length;
  literal(corpus_bytes, 11_297, "Corpus bytes");
  literal(
    corpus_sha256,
    "468e7cfd396dedb3e991012d7f797027904de206fe05e6cb812a287951484bfb",
    "Corpus SHA-256",
  );
  const cases: readonly Literal[] = [
    ...searchConformanceCorpus.cases,
    ...searchConformanceCorpus.unicode.map(([text, title, matches]) => ({
      text,
      title,
      matches,
    })),
  ];
  const failures: string[] = [];
  const observations: unknown[] = [];
  for (const [index, entry] of cases.entries()) {
    const { title, text, matches } = entry;
    const description = entry.description ?? null;
    try {
      const clauses = parseTaskSearch(text);
      const preparedTitle = prepare(title);
      const preparedDescription =
        description === null ? null : prepare(description);
      let cold: readonly number[] | undefined;
      for (const fields of [
        { title, description },
        { title: preparedTitle, description },
        { title, description: preparedDescription },
        { title: preparedTitle, description: preparedDescription },
      ]) {
        const execution = taskSearchExecution();
        const result = matchTaskSearch(fields, clauses, execution);
        const { preparedUnits, damerauCells, clauseVisits, units } =
          execution.work;
        const counters = [preparedUnits, damerauCells, clauseVisits, units];
        cold ??= counters;
        literal(
          result,
          { accepted: matches !== null, matches: matches ?? [] },
          `matcher case ${index + 1} at ${units} units`,
        );
        literal(counters, cold, `matcher meter case ${index + 1}`);
      }
      const rows = await publicRows(entry);
      literal(
        rows,
        matches === null
          ? []
          : [
              ["a", matches],
              ["z", matches],
            ],
        `public rows case ${index + 1}`,
      );
      observations.push([rows, cold]);
    } catch (error) {
      failures.push(String(error));
    }
  }
  let too_broad: Awaited<ReturnType<typeof verifyTooBroad>> | undefined;
  try {
    too_broad = await verifyTooBroad();
    observations.push(too_broad);
  } catch (error) {
    failures.push(String(error));
  }
  return {
    corpus_bytes,
    corpus_sha256,
    result_sha256: await sha256(observations),
    cases: cases.length,
    too_broad,
    failures,
  };
}

async function verifyTooBroad() {
  const { text, first, repeated, expected } = searchConformanceCorpus.tooBroad;
  const long = repeated.descriptionUnit.repeat(repeated.repeatCount);
  const tasks = [
    { ...first, description: null },
    ...repeated.ids.map((id) => ({
      id,
      title: repeated.title,
      description: long,
    })),
  ];
  const clauses = parseTaskSearch(text);
  const tokens = new Map<string, PreparedField>();
  function prepared(text: string) {
    const cached = tokens.get(text);
    if (cached) return cached;
    const words = prepare(text);
    tokens.set(text, words);
    return words;
  }
  const outcomes = [];
  for (const path of ["cold", "partial", "warm"] as const) {
    const execution = taskSearchExecution();
    let refused: number | undefined;
    try {
      for (const row of tasks) {
        const description = row.description ?? null;
        matchTaskSearch(
          {
            title: path === "cold" ? row.title : prepared(row.title),
            description:
              path === "warm" && description !== null
                ? prepared(description)
                : description,
          },
          clauses,
          execution,
        );
      }
    } catch (error) {
      if (!(error instanceof SearchTooBroad)) throw error;
      refused = error.work;
    }
    const counters = [
      execution.work.preparedUnits,
      execution.work.damerauCells,
      execution.work.clauseVisits,
      execution.work.units,
    ];
    literal(
      refused,
      expected.work,
      `Too broad ${path} counters ${JSON.stringify(counters)}`,
    );
    outcomes.push(counters);
  }
  literal(outcomes[1], outcomes[0], "Too broad partial counters");
  literal(outcomes[2], outcomes[0], "Too broad warm counters");
  const cut = full({
    tasks: tasks.map(({ id, title, description }) =>
      task(id, work.id, { title, description }),
    ),
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    const result = await sync.queryTasks({
      view: { kind: "list" },
      input: { kind: "text", text },
    });
    literal(
      result.kind === "too_broad"
        ? [result.error.code, result.error.work]
        : matching(result),
      [expected.code, expected.work],
      "Public Too broad",
    );
  } finally {
    sync.stop();
    await sync.done;
  }
  return { too_broad: expected, work: outcomes[0] };
}
