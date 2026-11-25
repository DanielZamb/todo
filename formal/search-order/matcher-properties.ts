import assert from "node:assert/strict";
import {
  profileSnapshotFromBootstrap,
  type TaskQuery,
} from "../../packages/client-core/src/index.ts";
import { createPreparedFields } from "../../packages/client-core/src/query/prepared-fields.ts";
import { searchRows } from "../../packages/client-core/src/query/search-rows.ts";
import { createTaskQueries } from "../../packages/client-core/src/query/task-query.ts";
import {
  compareCatalogTasks,
  fieldWords,
  matchTaskSearch,
  matchTaskSearchSteps,
  type PreparedField,
  ProfileId,
  parseTaskSearch,
  prepareField,
  type SearchMatch,
  SearchTooBroad,
  searchConformanceCorpus,
  searchTaskRows,
  type Task,
  TaskId,
  TaskSearchWork,
  taskSearchExecution,
  Version,
} from "../../packages/domain/src/index.ts";
import { prefixMatcher } from "../../packages/domain/src/task-query/search/damerau-prefix.ts";
import { normalizeTaskSearch } from "../../packages/domain/src/task-query/search/normalize.ts";
import { taskSearchCaseFold } from "../../packages/domain/src/task-query/search/task-search-case-fold.ts";

export type PropertySuiteResult = {
  readonly passed: boolean;
  readonly seed: number;
  readonly properties: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly totalChecks: number;
  readonly durationMs: number;
};

const PROPERTIES = [
  "deterministic-order",
  "normalization-case-fold",
  "prepare-field-parity",
  "damerau-prefix-and-ties",
  "utf16-spans-and-algebra",
  "too-broad-budget",
] as const;

type PropertyName = (typeof PROPERTIES)[number];

const SEED = 0x5ea2c005;

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

function makeTask(
  id: string,
  overrides: Partial<Omit<Task, "id" | "profile_id" | "version">> = {},
): Task {
  const now = "2026-11-25T10:00:00Z" as Task["created_at"];
  return {
    id: TaskId.make(id),
    profile_id: ProfileId.make("formal"),
    version: Version.make(1),
    title: "Task",
    description: null,
    status: "open",
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "agent",
    tags: [],
    occurrence: null,
    created_at: now,
    updated_at: now,
    completed_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function makeBootstrapSnapshot(tasks: readonly Task[], profileId = "formal") {
  const pid = ProfileId.make(profileId);
  const at = "2026-11-25T10:00:00Z" as Task["created_at"];
  const byPlanning = [...tasks].sort(compareCatalogTasks).map((t) => t.id);
  const bootstrap = {
    kind: "bootstrap",
    profile_id: pid,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: {
      now: at,
      day: "2026-11-25",
      time_zone: "UTC",
    },
    tasks,
    dependencies: [],
    graph: tasks.map((t) => ({
      task_id: t.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    })),
    catalog: {
      profile: { id: pid, name: "Formal", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: {
        all: tasks.length,
        today: 0,
        overdue: 0,
        scheduled: 0,
        inbox: tasks.length,
      },
      views: {
        all: [
          {
            name: "P1",
            task_ids: byPlanning.filter(
              (id) => tasks.find((t) => t.id === id)?.priority === "P1",
            ),
          },
          {
            name: "P2",
            task_ids: byPlanning.filter(
              (id) => tasks.find((t) => t.id === id)?.priority === "P2",
            ),
          },
          {
            name: "P3",
            task_ids: byPlanning.filter(
              (id) => tasks.find((t) => t.id === id)?.priority === "P3",
            ),
          },
          {
            name: "P4",
            task_ids: byPlanning.filter(
              (id) => tasks.find((t) => t.id === id)?.priority === "P4",
            ),
          },
        ],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: byPlanning }],
      },
      dependency_order: byPlanning,
      lightest_first: byPlanning,
    },
  } as Parameters<typeof profileSnapshotFromBootstrap>[0];
  return profileSnapshotFromBootstrap(bootstrap);
}

function drainFieldWords(value: string): PreparedField {
  const steps = fieldWords(value);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function drainMatchSteps(
  task: {
    title: string | PreparedField;
    description: string | PreparedField | null;
  },
  query: string,
  execution = taskSearchExecution(),
) {
  const steps = matchTaskSearchSteps(task, parseTaskSearch(query), execution);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function unrestrictedDistance(
  source: readonly string[],
  target: readonly string[],
): number {
  const matrix = Array.from({ length: source.length + 1 }, (_, row) =>
    Array.from({ length: target.length + 1 }, (_, column) => row + column),
  );
  const distance = (row: number, column: number) =>
    matrix[row]?.[column] ?? Number.POSITIVE_INFINITY;

  for (const [i, from] of source.entries()) {
    const row = matrix[i + 1];
    assert.ok(row !== undefined);
    for (const [j, to] of target.entries()) {
      const previousSource = i === 0 ? -1 : source.lastIndexOf(to, i - 1);
      const previousTarget = j === 0 ? -1 : target.lastIndexOf(from, j - 1);
      const swap =
        previousSource < 0 || previousTarget < 0
          ? Number.POSITIVE_INFINITY
          : distance(previousSource, previousTarget) +
            (i - previousSource - 1) +
            1 +
            (j - previousTarget - 1);
      row[j + 1] = Math.min(
        distance(i, j) + Number(from !== to),
        distance(i + 1, j) + 1,
        distance(i, j + 1) + 1,
        swap,
      );
    }
  }
  return distance(source.length, target.length);
}

function prefixDistances(source: string, candidate: string): number[] {
  const query = Array.from(source);
  const target = Array.from(candidate);
  return target.map((_, index) =>
    unrestrictedDistance(query, target.slice(0, index + 1)),
  );
}

function wordsThrough(alphabet: readonly string[], length: number) {
  let layer = [""];
  const all = [...layer];
  for (let depth = 1; depth <= length; depth++) {
    layer = layer.flatMap((word) => alphabet.map((letter) => word + letter));
    all.push(...layer);
  }
  return all;
}

function compareUtf8(left: string, right: string): number {
  const enc = new TextEncoder();
  const lb = enc.encode(left);
  const rb = enc.encode(right);
  const len = Math.min(lb.length, rb.length);
  for (let i = 0; i < len; i++) {
    const diff = (lb[i] ?? 0) - (rb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return lb.length - rb.length;
}

export async function runMatcherProperties(
  requested?: PropertyName,
): Promise<PropertySuiteResult> {
  const started = performance.now();
  const next = createRng(SEED);
  const pick = <T>(values: readonly T[]): T => {
    const value = values[next() % values.length];
    assert.ok(value !== undefined, "Empty corpus");
    return value;
  };
  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = next() % (i + 1);
      const tmp = out[i];
      const swap = out[j];
      if (tmp !== undefined && swap !== undefined) {
        out[i] = swap;
        out[j] = tmp;
      }
    }
    return out;
  };

  const counts: Record<string, number> = {};
  const check = (prop: PropertyName, cond: boolean, detail?: unknown) => {
    counts[prop] = (counts[prop] ?? 0) + 1;
    assert.equal(cond, true, `${prop}: ${JSON.stringify(detail)}`);
  };

  const atoms = [
    "pay",
    "rent",
    "draft",
    "drift",
    "Renovar",
    "pasaporte",
    "Canción",
    "cancion",
    "Straße",
    "ﬃ",
    "İı",
    "ςΣ",
    "𐐀",
    "e\u0301",
    "👩🏽‍💻",
    "follow-up",
    "ＡＢＣ",
    "mañana",
    "日本語",
    "🧑‍🚀",
    "a\u0345",
    "ᾈ",
    "ß",
    "i\u0307",
  ];
  const terms = [
    "pay",
    "rent",
    "draft",
    "drift",
    "reno",
    "pasaprote",
    "cancion",
    "strasse",
    "ffi",
    "𐐨",
    "follow",
    "up",
  ];

  const targets = requested ? [requested] : [...PROPERTIES];

  for (const prop of targets) {
    switch (prop) {
      case "deterministic-order": {
        const orderTasks: Task[] = [
          makeTask("id-b", {
            priority: "P1",
            due_at: { kind: "date", date: "2026-11-20" as never },
            created_at: "2026-11-01T00:00:00Z" as Task["created_at"],
            title: "Rent alpha",
          }),
          makeTask("id-a", {
            priority: "P1",
            due_at: { kind: "date", date: "2026-11-20" as never },
            created_at: "2026-11-01T00:00:00Z" as Task["created_at"],
            title: "Rent beta",
          }),
          makeTask("id-c", {
            priority: "P1",
            due_at: { kind: "instant", utc: "2026-11-20T09:00:00Z" as never },
            created_at: "2026-11-01T00:00:00Z" as Task["created_at"],
            title: "Rent gamma",
          }),
          makeTask("id-d", {
            priority: "P1",
            due_at: null,
            created_at: "2026-10-01T00:00:00Z" as Task["created_at"],
            title: "Rent delta",
          }),
          makeTask("id-e", {
            priority: "P2",
            due_at: { kind: "date", date: "2026-11-10" as never },
            created_at: "2026-10-01T00:00:00Z" as Task["created_at"],
            title: "Rent epsilon",
          }),
          makeTask("id-\uE000", {
            priority: "P3",
            due_at: null,
            created_at: "2026-11-02T00:00:00Z" as Task["created_at"],
            title: "Rent BMP PUA",
          }),
          makeTask("id-\u{1F600}", {
            priority: "P3",
            due_at: null,
            created_at: "2026-11-02T00:00:00Z" as Task["created_at"],
            title: "Rent SMP emoji",
          }),
          makeTask("id-z", {
            priority: "P4",
            due_at: null,
            created_at: "2026-11-03T00:00:00Z" as Task["created_at"],
            title: "Unmatched",
          }),
        ];

        // Strict weak/total order axioms
        for (const a of orderTasks) {
          check(prop, compareCatalogTasks(a, a) === 0, { reflexive: a.id });
          for (const b of orderTasks) {
            const ab = Math.sign(compareCatalogTasks(a, b));
            const ba = Math.sign(compareCatalogTasks(b, a));
            check(prop, ab === -ba, { antisymmetric: [a.id, b.id, ab, ba] });
            for (const c of orderTasks) {
              const bc = Math.sign(compareCatalogTasks(b, c));
              const ac = Math.sign(compareCatalogTasks(a, c));
              if (ab < 0 && bc < 0) {
                check(prop, ac < 0, { transitive: [a.id, b.id, c.id] });
              }
            }
          }
        }

        const expectedPlanningIds = [...orderTasks]
          .sort(compareCatalogTasks)
          .map((t) => t.id);
        const expectedBinaryIds = [...orderTasks]
          .map((t) => t.id)
          .sort(compareUtf8);
        // UTF-8 places U+E000 (0xEE ...) BEFORE U+1F600 (0xF0 ...), opposite of UTF-16 code units!
        assert.ok(
          expectedBinaryIds.indexOf(TaskId.make("id-\uE000")) <
            expectedBinaryIds.indexOf(TaskId.make("id-\u{1F600}")),
        );

        for (let trial = 0; trial < 32; trial++) {
          const permuted = shuffle(orderTasks);
          const sortedIds = [...permuted]
            .sort(compareCatalogTasks)
            .map((t) => t.id);
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(sortedIds, expectedPlanningIds);

          const rows = searchTaskRows(permuted, "rent", taskSearchExecution());
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(
            rows.map((r) => r.id),
            permuted.filter((t) => t.title.startsWith("Rent")).map((t) => t.id),
          );
        }

        // Verify real createTaskQueries runtime ordering, supersession, invalid_filter, and stale_scope
        const snapshot = makeBootstrapSnapshot(shuffle(orderTasks));
        const queries = createTaskQueries(undefined);
        queries.setCut(snapshot);

        const listResult = await queries.queryTasks({
          view: { kind: "list" },
          order: "id",
          input: { kind: "text", text: "rent" },
        });
        check(prop, listResult.kind === "list", listResult.kind);
        if (listResult.kind === "list") {
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(
            listResult.tasks.map((t) => t.id),
            expectedBinaryIds.filter((id) => id !== "id-z"),
          );
        }

        const catalogResult = await queries.queryTasks({
          view: { kind: "catalog", name: "all" },
          order: "planning",
          input: { kind: "text", text: "rent" },
        });
        check(prop, catalogResult.kind === "catalog", catalogResult.kind);
        if (catalogResult.kind === "catalog") {
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(
            catalogResult.tasks.map((t) => t.id),
            expectedPlanningIds.filter((id) => id !== "id-z"),
          );
        }

        // Supersession: first query cancelled cleanly with zero publish
        const seenPublish: string[] = [];
        const q1: TaskQuery = {
          view: { kind: "catalog", name: "all" },
          input: { kind: "text", text: "rent" },
        };
        const q2: TaskQuery = {
          view: { kind: "catalog", name: "all" },
          input: { kind: "text", text: "alpha" },
        };
        const p1 = queries
          .queryTasks(q1, { publish: () => seenPublish.push("q1") })
          .then(
            () => "resolved",
            (err: { code?: string }) => err.code ?? "error",
          );
        const p2 = queries
          .queryTasks(q2, { publish: () => seenPublish.push("q2") })
          .then((res) => res.kind);
        const [r1, r2] = await Promise.all([p1, p2]);
        check(prop, r1 === "cancelled" && r2 === "catalog", { r1, r2 });
        counts[prop] = (counts[prop] ?? 0) + 1;
        assert.deepEqual(seenPublish, ["q2"]);

        // invalid_filter clean refusal
        const invalid = await queries.queryTasks({
          view: { kind: "catalog", name: "all" },
          input: { kind: "mixed", source: "due:not-a-date" },
        });
        check(prop, invalid.kind === "invalid_filter", invalid.kind);

        // suspend -> stale_scope
        queries.suspend();
        const staleOutcome = await queries.queryTasks(q2).then(
          () => "resolved",
          (err: { code?: string }) => err.code ?? "error",
        );
        check(prop, staleOutcome === "stale_scope", staleOutcome);
        break;
      }

      case "normalization-case-fold": {
        for (let cp = 0; cp <= 0x10ffff; cp++) {
          if (cp >= 0xd800 && cp <= 0xdfff) continue;
          const ch = String.fromCodePoint(cp);
          const once = normalizeTaskSearch(ch);
          const twice = normalizeTaskSearch(once);
          check(prop, once === twice, { cp, once, twice });
        }
        for (const [upper, folded] of taskSearchCaseFold.entries()) {
          const nu = normalizeTaskSearch(upper);
          const nf = normalizeTaskSearch(folded);
          check(
            prop,
            nu === normalizeTaskSearch(nu) &&
              nf === normalizeTaskSearch(nf) &&
              !/\p{M}/u.test(nu) &&
              !/\p{M}/u.test(nf),
            { upper, folded, nu, nf },
          );
          if (!/\p{M}/u.test(upper) && upper.normalize("NFKD") === upper) {
            check(prop, nu === nf, { upper, folded, nu, nf });
          }
        }
        for (let i = 0; i < 2048; i++) {
          const sample = Array.from({ length: 1 + (next() % 8) }, () =>
            pick(atoms),
          ).join("");
          const once = normalizeTaskSearch(sample);
          const twice = normalizeTaskSearch(once);
          check(prop, once === twice, { sample, once, twice });
        }
        for (const lone of ["\ud800", "\udfff", "\ud800a\udfff", "a\ud800😀"]) {
          const once = normalizeTaskSearch(lone);
          const twice = normalizeTaskSearch(once);
          check(prop, once === twice, { lone, once, twice });
        }
        break;
      }

      case "prepare-field-parity": {
        const inputs: string[] = [
          "",
          "   \t\r\n  ",
          "Simple ASCII 123",
          "don't v1.2.3 foo_bar a-b:c 1,000.50 test@example.com",
          "Cafe\u0301 na\u00efve re\u0301sume\u0301 \u0130stanbul Stra\u00dfe \u1E9E \uFB03",
          "\ud83d\ude00 Cafe\u0301 \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66 \ud83c\uddfa\ud83c\uddf8 1\ufe0f\u20e3",
          "\u060012 \u0600\u0601e\u0301 \ufdfa \ud800\ud83d\ude00 \ud801\udc28bc",
          "soft\u00adhyphen zero\u200bwidth join\u200ded \u03b1\u0345 \u041f\u0440\u0438\u0432\u0435\u0442",
          ...searchConformanceCorpus.cases.flatMap((c) =>
            "description" in c && c.description !== null
              ? [c.title, c.description]
              : [c.title],
          ),
          ...searchConformanceCorpus.unicode.map(([, title]) => title),
        ];
        for (let i = 0; i < 64; i++) {
          inputs.push(
            Array.from({ length: 2 + (next() % 10) }, () => pick(atoms)).join(
              pick([" ", "\n", ": ", "-", ""]),
            ),
          );
        }
        const graphemes = new Intl.Segmenter("und", {
          granularity: "grapheme",
        });
        for (const value of inputs) {
          const fast = prepareField(value);
          const ref = drainFieldWords(value);
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(fast, ref);
          const boundaries = new Set([0, value.length]);
          for (const g of graphemes.segment(value)) {
            boundaries.add(g.index);
            boundaries.add(g.index + g.segment.length);
          }
          let prevStart = 0;
          let prevEnd = 0;
          for (const w of fast.words) {
            check(
              prop,
              w.text.length > 0 &&
                w.text === normalizeTaskSearch(w.text) &&
                Number.isInteger(w.start) &&
                Number.isInteger(w.end) &&
                w.start >= prevStart &&
                w.end >= prevEnd &&
                w.end > w.start &&
                w.end <= value.length &&
                boundaries.has(w.start) &&
                boundaries.has(w.end),
              { value, w },
            );
            prevStart = w.start;
            prevEnd = w.end;
          }
        }
        break;
      }

      case "damerau-prefix-and-ties": {
        const alphabet = ["a", "b", "c"];
        const words = wordsThrough(alphabet, 4);
        for (const budget of [0, 1, 2] as const) {
          for (const query of words.slice(1)) {
            const matcher = prefixMatcher(query, budget, new TaskSearchWork());
            for (const candidate of words) {
              const expected = prefixDistances(query, candidate).some(
                (d) => d <= budget,
              );
              const actual = matcher(candidate);
              check(prop, actual === expected, {
                query,
                candidate,
                budget,
                actual,
                expected,
              });
            }
          }
        }

        const mixedAlphabet = Array.from("ac猫λσ𐐨𐐩é🙂");
        const letter = () => pick(mixedAlphabet);
        const mkWord = (len: number) => Array.from({ length: len }, letter);
        for (let sample = 0; sample < 320; sample++) {
          const source = mkWord(9 + (next() % 16));
          const edited = [...source];
          for (let e = 0; e < sample % 5; e++) {
            const op = next() % 4;
            const pos = next() % Math.max(1, edited.length - 1);
            if (op === 0) edited.splice(pos, 1, letter());
            if (op === 1) edited.splice(pos, 0, letter());
            if (op === 2 && edited.length > 1) edited.splice(pos, 1);
            if (op === 3 && pos + 1 < edited.length) {
              const a = edited[pos];
              const b = edited[pos + 1];
              if (a !== undefined && b !== undefined) {
                edited.splice(pos, 2, b, a);
              }
            }
          }
          const query = source.join("");
          const candidate = edited.concat(mkWord(next() % 6)).join("");
          const dists = prefixDistances(query, candidate);
          for (const budget of [0, 1, 2] as const) {
            const actual = prefixMatcher(
              query,
              budget,
              new TaskSearchWork(),
            )(candidate);
            const expected = dists.some((d) => d <= budget);
            check(prop, actual === expected, {
              sample,
              query,
              candidate,
              budget,
              actual,
              expected,
            });
          }
        }

        // Exact length thresholds for 0 / 1 / 2 edits & exclusion=0
        check(
          prop,
          !matchTaskSearch(
            { title: "abcd", description: null },
            parseTaskSearch("abxd"),
          ).accepted &&
            matchTaskSearch(
              { title: "abcde", description: null },
              parseTaskSearch("abxde"),
            ).accepted &&
            !matchTaskSearch(
              { title: "abcdefgh", description: null },
              parseTaskSearch("abxyefgh"),
            ).accepted &&
            matchTaskSearch(
              { title: "abcdefghi", description: null },
              parseTaskSearch("abxyefghi"),
            ).accepted &&
            matchTaskSearch(
              { title: "abcde", description: null },
              parseTaskSearch("alpha -abxde"),
            ).accepted === false &&
            matchTaskSearch(
              { title: "alpha abcde", description: null },
              parseTaskSearch("alpha -abxde"),
            ).accepted,
          "budget thresholds",
        );

        // Tie-breaking, adjacent non-merging vs overlapping merging, clause-order invariance
        const tieTask = {
          title: "alpha beta alphabet",
          description: "beta alpha",
        };
        const rAB = matchTaskSearch(tieTask, parseTaskSearch("alpha beta"));
        const rBA = matchTaskSearch(tieTask, parseTaskSearch("beta alpha"));
        counts[prop] = (counts[prop] ?? 0) + 1;
        assert.deepEqual(rAB, rBA);
        counts[prop] = (counts[prop] ?? 0) + 1;
        assert.deepEqual(rAB.matches, [
          { field: "title", start: 0, end: 5 },
          { field: "title", start: 6, end: 10 },
          { field: "title", start: 11, end: 19 },
          { field: "description", start: 0, end: 4 },
          { field: "description", start: 5, end: 10 },
        ]);
        const rOverlap = matchTaskSearch(
          { title: "cat猫", description: null },
          parseTaskSearch("cat 猫"),
        );
        counts[prop] = (counts[prop] ?? 0) + 1;
        // Adjacent non-overlapping UTF-16 ranges stay separate: [0,3) and [3,4)
        assert.deepEqual(rOverlap.matches, [
          { field: "title", start: 0, end: 3 },
          { field: "title", start: 3, end: 4 },
        ]);
        break;
      }

      case "utf16-spans-and-algebra": {
        // Full conformance corpus across sync, generator, searchTaskRows, and searchRows (cold + warm)
        const prepared = createPreparedFields();
        const signal = new AbortController().signal;
        const corpusTasks: Task[] = [];
        for (const [idx, entry] of searchConformanceCorpus.cases.entries()) {
          const title = entry.title;
          const description = "description" in entry ? entry.description : null;
          const expectedMatches: readonly SearchMatch[] | null = entry.matches;
          const syncRes = matchTaskSearch(
            { title, description },
            parseTaskSearch(entry.text),
          );
          const stepRes = drainMatchSteps({ title, description }, entry.text);
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(syncRes, stepRes);
          if (expectedMatches === null) {
            check(
              prop,
              !syncRes.accepted && syncRes.matches.length === 0,
              entry,
            );
          } else {
            check(prop, syncRes.accepted, entry);
            counts[prop] = (counts[prop] ?? 0) + 1;
            assert.deepEqual(syncRes.matches, expectedMatches);
          }
          const t = makeTask(`c-${idx}`, { title, description });
          corpusTasks.push(t);
          const rowRes = searchTaskRows([t], entry.text, taskSearchExecution());
          const asyncCold = await searchRows({
            tasks: [t],
            text: entry.text,
            prepared,
            execution: taskSearchExecution(),
            signal,
          });
          await prepared.prepare([t], signal);
          const asyncWarm = await searchRows({
            tasks: [t],
            text: entry.text,
            prepared,
            execution: taskSearchExecution(),
            signal,
          });
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(asyncCold, rowRes);
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(asyncWarm, rowRes);
        }

        for (const [
          text,
          title,
          expectedMatches,
        ] of searchConformanceCorpus.unicode) {
          const res = matchTaskSearch(
            { title, description: null },
            parseTaskSearch(text),
          );
          check(prop, res.accepted, { text, title });
          counts[prop] = (counts[prop] ?? 0) + 1;
          assert.deepEqual(res.matches, expectedMatches);
        }

        // Seeded corpus for positive-AND, phrase-subset, and UTF-16 grapheme bounds
        const generatedCorpus: { title: string; description: string | null }[] =
          [
            { title: "e\u0301", description: "𐐀 Straße ﬃ" },
            { title: "👩🏽‍💻 e\u0301 𐐀", description: "Pay rent today" },
            { title: "Rent: pay by Friday", description: null },
            { title: "Rent drift", description: "Canción de cuna" },
            { title: "follow-up", description: "Rent drafts" },
            { title: "ﬃ ﬃ 𐐀𐐀 e\u0301e\u0301", description: "" },
          ];
        for (const a of atoms.slice(0, 8)) {
          for (const b of atoms.slice(0, 8)) {
            generatedCorpus.push({
              title: `${a}: ${b}`,
              description: `${b} ${a}`,
            });
          }
        }
        for (let i = 0; i < 64; i++) {
          const mkText = () =>
            Array.from({ length: 2 + (next() % 4) }, () => pick(atoms)).join(
              pick([" ", ": ", " / ", "\n"]),
            );
          generatedCorpus.push({
            title: mkText(),
            description: i % 4 === 0 ? null : mkText(),
          });
        }

        const graphemes = new Intl.Segmenter("und", {
          granularity: "grapheme",
        });
        let positiveSpans = 0;
        let descriptionSpans = 0;
        for (const task of generatedCorpus) {
          for (const base of terms) {
            const before = matchTaskSearch(
              task,
              parseTaskSearch(base),
            ).accepted;
            for (const added of terms) {
              const after = matchTaskSearch(
                task,
                parseTaskSearch(`${base} ${added}`),
              ).accepted;
              check(prop, !after || before, { task, base, added });
              const phrase = `${base} ${added}`;
              const quoted = matchTaskSearch(
                task,
                parseTaskSearch(`"${phrase}"`),
              ).accepted;
              check(prop, !quoted || after, { task, phrase });
            }
          }
          for (const query of [
            "e",
            ...terms,
            ...atoms,
            '"pay rent"',
            '"pay re',
            "rent -draft",
            "-draft",
            " ",
            "pay pay",
            "𐐨",
          ]) {
            const result = matchTaskSearch(task, parseTaskSearch(query));
            check(prop, result.accepted || result.matches.length === 0, {
              task,
              query,
            });
            let previous: SearchMatch | undefined;
            for (const span of result.matches) {
              const value = task[span.field] ?? "";
              const boundaries = new Set([0, value.length]);
              for (const g of graphemes.segment(value)) {
                boundaries.add(g.index);
                boundaries.add(g.index + g.segment.length);
              }
              check(
                prop,
                Number.isInteger(span.start) &&
                  Number.isInteger(span.end) &&
                  span.start >= 0 &&
                  span.end > span.start &&
                  span.end <= value.length &&
                  boundaries.has(span.start) &&
                  boundaries.has(span.end) &&
                  (previous === undefined ||
                    (previous.field === span.field
                      ? previous.end <= span.start
                      : previous.field === "title" &&
                        span.field === "description")),
                { task, query, span, previous },
              );
              positiveSpans++;
              if (span.field === "description") descriptionSpans++;
              previous = span;
            }
          }
        }
        check(prop, positiveSpans > 100 && descriptionSpans > 100, {
          positiveSpans,
          descriptionSpans,
        });
        break;
      }

      case "too-broad-budget": {
        // Exact arithmetic & boundary check
        const work = new TaskSearchWork(100);
        work.preparedUnits = 90;
        work.damerauCells = 60;
        work.clauseVisits = 40;
        check(prop, work.units === 100, work.units);
        work.check();
        work.clauseVisits = 41;
        let boundaryError: unknown;
        try {
          work.check();
        } catch (err) {
          boundaryError = err;
        }
        check(
          prop,
          boundaryError instanceof SearchTooBroad &&
            boundaryError.code === "search_too_broad" &&
            boundaryError.work === 100.1,
          boundaryError,
        );

        // Conformance tooBroad corpus across searchTaskRows, searchRows, and createTaskQueries
        const tb = searchConformanceCorpus.tooBroad;
        const bigDesc = tb.repeated.descriptionUnit.repeat(
          tb.repeated.repeatCount,
        );
        const firstTask = makeTask(tb.first.id, { title: tb.first.title });
        const repeatedTasks = tb.repeated.ids.map((id) =>
          makeTask(id, { title: tb.repeated.title, description: bigDesc }),
        );
        const allTasks = [firstTask, ...repeatedTasks];

        let syncRefused: unknown;
        try {
          searchTaskRows(allTasks, tb.text, taskSearchExecution());
        } catch (err) {
          syncRefused = err;
        }
        check(
          prop,
          syncRefused instanceof SearchTooBroad &&
            syncRefused.code === tb.expected.code &&
            syncRefused.work === tb.expected.work,
          syncRefused,
        );

        const asyncRefused = await searchRows({
          tasks: allTasks,
          text: tb.text,
          prepared: createPreparedFields(),
          execution: taskSearchExecution(),
          signal: new AbortController().signal,
        }).catch((err: unknown) => err);
        check(
          prop,
          asyncRefused instanceof SearchTooBroad &&
            asyncRefused.code === tb.expected.code &&
            asyncRefused.work === tb.expected.work,
          asyncRefused,
        );

        const snapshot = makeBootstrapSnapshot(allTasks);
        const queries = createTaskQueries(undefined);
        queries.setCut(snapshot);
        let published: unknown;
        const queryResult = await queries.queryTasks(
          {
            view: { kind: "catalog", name: "all" },
            input: { kind: "text", text: tb.text },
          },
          { publish: (res) => (published = res) },
        );
        check(
          prop,
          queryResult.kind === "too_broad" &&
            !("tasks" in queryResult) &&
            queryResult.error instanceof SearchTooBroad &&
            queryResult.error.code === "search_too_broad" &&
            published === queryResult,
          queryResult,
        );

        // Custom small limit refuses cleanly across matchTaskSearch & matchTaskSearchSteps
        const tightLimit = {
          ...taskSearchExecution(),
          work: new TaskSearchWork(10),
        };
        let stepRefused: unknown;
        try {
          drainMatchSteps(
            { title: "alpha beta gamma delta", description: null },
            "alpha",
            tightLimit,
          );
        } catch (err) {
          stepRefused = err;
        }
        check(prop, stepRefused instanceof SearchTooBroad, stepRefused);
        break;
      }
    }
  }

  const totalChecks = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    passed: true,
    seed: SEED,
    properties: targets,
    counts,
    totalChecks,
    durationMs: Math.round(performance.now() - started),
  };
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (arg !== undefined && !PROPERTIES.includes(arg as PropertyName)) {
    console.error(
      JSON.stringify({
        passed: false,
        error: `Unknown property "${arg}". Expected one of: ${PROPERTIES.join(", ")}`,
      }),
    );
    process.exit(1);
  }
  runMatcherProperties(arg as PropertyName | undefined)
    .then((result) => {
      console.log(JSON.stringify(result));
    })
    .catch((error: unknown) => {
      console.error(
        JSON.stringify({
          passed: false,
          error:
            error instanceof Error
              ? (error.stack ?? error.message)
              : String(error),
        }),
      );
      process.exitCode = 1;
    });
}
