import { expect, it } from "@effect/vitest";
import { Series, seriesIdForTask, TaskGraph } from "@todo/domain";
import { Schema } from "effect";
import { vi } from "vitest";
import {
  advanceProfile,
  buildPatch,
  deriveProfile,
  type ProfileCut,
} from "../src/index.ts";
import * as catalog from "../src/projection/catalog.ts";
import { at, cut, edge, project, tag, task } from "./fixtures.ts";
import { committed, cursor, historyTask, position } from "./replay-fixtures.ts";

const origin = (series_id: string) => ({
  id: "occurrence",
  series_id,
  date: "2026-11-13",
});
const rule = (id: string, count = 3, fields: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(Series)({
    id,
    profile_id: "work",
    entity_version: 1,
    row_version: 1,
    created_at: at,
    updated_at: at,
    deleted_at: null,
    task: task("template", { title: "PRIVATE-SERIES-TITLE" }),
    recurrence: {
      dtstart: { kind: "date", date: "2026-11-13" },
      rrule: `FREQ=DAILY;COUNT=${count}`,
      exdate: [],
    },
    ...fields,
  });
const publicRule = ({ id, recurrence }: Series) => ({ id, recurrence });

function advance(view: ProfileCut, event: Record<string, unknown>, seq = 2) {
  const step = advanceProfile({
    cut: view,
    position: position(seq - 1),
    generation: "generation-A",
    cursor: cursor(`cut-${seq}`),
    entry: committed(seq, event),
  });
  if (step.kind !== "patch") throw new Error("Expected operation Patch");
  return step;
}

it("uses explicit identity first and suppresses only detached legacy origins", () => {
  expect(seriesIdForTask(task("legacy"))).toBe("legacy-series:legacy");
  expect(
    seriesIdForTask(task("legacy", { legacy_series_detached: true })),
  ).toBeNull();
  expect(
    seriesIdForTask(
      task("legacy", {
        occurrence: origin("explicit"),
        legacy_series_detached: true,
      }),
    ),
  ).toBe("explicit");
});

it("projects one scoped live rule per linked id in Series id order", () => {
  const definitions = [
    "z",
    "legacy-series:origin",
    "legacy-series:explicit",
    "legacy-series:detached",
    "hidden",
    "foreign",
  ].map((id) => publicRule(rule(id)));
  const view = deriveProfile(
    cut({
      series: definitions,
      tasks: [
        task("one", { occurrence: origin("z") }),
        task("explicit", { occurrence: origin("z") }),
        task("origin"),
        task("detached", { legacy_series_detached: true }),
        task("deleted", { occurrence: origin("hidden"), deleted_at: at }),
        task("elsewhere", {
          occurrence: origin("foreign"),
          profile_id: "foreign",
        }),
      ],
    }),
  );
  expect(view.series).toEqual([
    publicRule(rule("legacy-series:origin")),
    publicRule(rule("z")),
  ]);
});

it("drops the last visible link and upserts the same definition on a later link", () => {
  const definition = publicRule(rule("one"));
  const a = task("A", { occurrence: origin("one") });
  const b = task("B", { occurrence: origin("one") });
  const start = cut({ tasks: [a, b], series: [definition] });
  const remove = (view: ProfileCut, row: typeof a, seq: number) =>
    advance(
      view,
      {
        kind: "TaskDeleted",
        before: historyTask(row),
        after: { ...historyTask(row), deleted_at: at, row_version: 2 },
      },
      seq,
    );
  const first = remove(start, a, 2);
  expect(first.patch.series).toBeUndefined();
  const last = remove({ ...start, ...first.facts }, b, 3);
  expect(last.patch.series).toEqual({ upserted: [], removed: ["one"] });
  expect(last.facts.series).toEqual([definition]);
  const relink = advance(
    { ...start, ...last.facts },
    {
      kind: "TaskCreated",
      task: historyTask(task("C", { occurrence: origin("one") })),
      series: null,
      project: null,
      tags: [],
    },
    4,
  );
  expect(relink.patch.series).toEqual({ upserted: [definition], removed: [] });
});

it("folds Revert and redacted Series facts without publishing before-images", () => {
  const count3 = rule("one");
  const count5 = rule("one", 5);
  const current = cut({
    tasks: [task("A", { occurrence: origin("one") })],
    series: [publicRule(count5)],
  });
  const reverted = advance(current, {
    kind: "TaskReverted",
    original_seq: 1,
    tasks: [],
    series: [{ before: count5, after: count3 }],
  });
  expect(reverted.patch.series).toEqual({
    upserted: [publicRule(count3)],
    removed: [],
  });
  const redacted = advance(
    { ...current, ...reverted.facts },
    {
      kind: "TaskHistoryRedacted",
      original_kind: "TaskEdited",
      attempted_kind: null,
      task_ids: ["erased"],
      replay: {
        tasks: [],
        series: [{ before: count3, after: count5 }],
        projects: [],
        tags: [],
        versions: [],
        series_versions: [],
      },
    },
    3,
  );
  expect(redacted.patch.series).toEqual({
    upserted: [publicRule(count5)],
    removed: [],
  });
  expect(JSON.stringify(redacted.patch)).not.toContain("PRIVATE-SERIES-TITLE");
  expect(() =>
    advance(current, {
      kind: "TaskReverted",
      original_seq: 1,
      tasks: [],
      series: [{ before: count5, after: { ...count3, profile_id: "foreign" } }],
    }),
  ).toThrow("Inconsistent Series history");
});

it("skips both graph and Catalog evaluations for a rule-only edit, and derives all values when inputs change", () => {
  const first = task("A", {
    occurrence: origin("one"),
    project_id: "p",
    tags: ["t"],
  });
  const sibling = task("B", { occurrence: origin("one"), energy: 3 });
  const count3 = rule("one");
  const count5 = rule("one", 5);
  const start = cut({
    tasks: [first, sibling],
    dependencies: [edge("B", "A")],
    projects: [project("p", "Prior")],
    tags: [tag("t", "Prior")],
    series: [publicRule(count3)],
  });
  const updated = { version: 2, updated_at: "2026-11-13T16:00:00Z" };
  const after = task("A", { ...first, ...updated });
  const edit = (changes: Record<string, unknown> = {}) => ({
    kind: "TaskEdited",
    before: historyTask(first),
    after: historyTask(after),
    series_before: count3,
    series_after: count5,
    project_before: start.projects[0],
    project_after: start.projects[0],
    tags_before: start.tags,
    tags_after: start.tags,
    ...changes,
  });
  const graphWork = vi.spyOn(TaskGraph, "from");
  const catalogWork = vi.spyOn(catalog, "deriveCatalog");
  try {
    const step = advance(start, edit());
    expect([
      graphWork.mock.calls.length,
      catalogWork.mock.calls.length,
    ]).toEqual([0, 0]);
    expect(step.facts.tasks.find(({ id }) => id === sibling.id)).toEqual(
      sibling,
    );
    expect(step.patch.tasks).toEqual({ upserted: [after], removed: [] });
    expect(step.patch.series).toEqual({
      upserted: [publicRule(count5)],
      removed: [],
    });
    const before = { ...deriveProfile(start), ...position(1) };
    const full = {
      ...deriveProfile({ ...start, ...step.facts }),
      ...position(2),
    };
    expect(step.patch).toEqual(buildPatch({ before, after: full }));
    graphWork.mockClear();
    catalogWork.mockClear();

    const title = task("A", { ...after, title: "Changed search text" });
    const taskEdit = advance(start, edit({ after: historyTask(title) }));
    expect(taskEdit.patch.tasks.upserted).toEqual([title]);
    expect([
      graphWork.mock.calls.length,
      catalogWork.mock.calls.length,
    ]).toEqual([2, 2]);
    graphWork.mockClear();
    catalogWork.mockClear();

    const metadata = advance(
      start,
      edit({
        project_after: project("p", "New Project name"),
        tags_after: [tag("t", "New Tag name")],
      }),
    );
    expect(metadata.patch.catalog?.projects[0]?.name).toBe("New Project name");
    expect(metadata.patch.catalog?.tags[0]?.name).toBe("New Tag name");
    expect([
      graphWork.mock.calls.length,
      catalogWork.mock.calls.length,
    ]).toEqual([2, 2]);
    graphWork.mockClear();
    catalogWork.mockClear();

    const compound = advance(start, {
      kind: "TaskReverted",
      entity_version: 2,
      original_seq: 1,
      tasks: [{ before: historyTask(first), after: historyTask(after) }],
      series: [{ before: count3, after: count5 }],
      dependencies: { added: [], removed: start.dependencies, versions: [] },
    });
    expect(compound.patch.dependencies.removed).toEqual(start.dependencies);
    expect(compound.patch.graph.upserted).toEqual([
      {
        task_id: "B",
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 3, unweighted: 0 },
      },
    ]);
    expect([
      graphWork.mock.calls.length,
      catalogWork.mock.calls.length,
    ]).toEqual([2, 2]);
  } finally {
    graphWork.mockRestore();
    catalogWork.mockRestore();
  }
});
