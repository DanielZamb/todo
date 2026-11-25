import { expect, it } from "@effect/vitest";
import {
  compareArms,
  expectedProjection,
} from "../scripts/electron/candidate/compare.ts";
import {
  compareProjections,
  ownSteps,
  projectTask,
  rejectedSteps,
} from "../scripts/electron/candidate/projection.ts";

const entry = (
  kind: string,
  id: string,
  from: number | null,
  to: number | null,
  outcome = "committed",
  shape = "after",
) => ({
  outcome,
  from_version: from,
  to_version: to,
  event:
    kind === "TaskCreated"
      ? { kind, task: { id } }
      : kind === "TaskAttemptRejected"
        ? { kind, task_id: id }
        : { kind, [shape]: { id }, before: { id } },
});

it("projects a Task by its own version field: row_version on candidate 15, version on the rewrite", () => {
  const task = {
    title: "T",
    status: "open",
    row_version: 2,
    version: 9,
    occurrence: { date: "2026-12-07" },
  };
  expect(projectTask(task, "row_version", "FREQ=DAILY")).toEqual({
    title: "T",
    status: "open",
    version: 2,
    occurrence: "2026-12-07",
    rrule: "FREQ=DAILY",
  });
  expect(projectTask(task, "version").version).toBe(9);
  expect(() => projectTask({ title: "T", status: "open" }, "version")).toThrow(
    /version/,
  );
});

it("keeps only the committed History steps about the Task, in order, and lists refusals apart", () => {
  const history = [
    entry("TaskCreated", "a", null, 1),
    entry("TaskCreated", "other", null, 1),
    entry("TaskEdited", "a", 1, 2),
    entry("TaskAttemptRejected", "a", 1, null, "rejected"),
    entry("TaskCancelled", "other", 2, 3),
  ];
  expect(ownSteps(history, "a")).toEqual([
    "TaskCreated none>1 committed",
    "TaskEdited 1>2 committed",
  ]);
  expect(rejectedSteps(history, "a")).toEqual([
    "TaskAttemptRejected 1>none rejected",
  ]);
});

it("names the difference between two arms by role, never by id", () => {
  const a = {
    tasks: {
      t: {
        title: "T",
        status: "open",
        version: 1,
        occurrence: null,
        rrule: null,
      },
    },
    history: { t: ["TaskCreated none>1 committed"] },
  } as never;
  const b = {
    tasks: {
      t: {
        title: "T",
        status: "done",
        version: 1,
        occurrence: null,
        rrule: null,
      },
    },
    history: { t: ["TaskCreated none>1 committed"] },
  } as never;
  expect(compareProjections(a, a)).toEqual([]);
  expect(compareProjections(a, b)).toEqual([
    expect.stringMatching(/^task t: /),
  ]);
});

it("holds both arms to the Skip literals: cancelled Task v3 and one open successor on Wed Dec 9", () => {
  const skip = expectedProjection("series-skip");
  expect(skip?.tasks.skipped).toMatchObject({
    status: "cancelled",
    version: 3,
    occurrence: "2026-12-07",
  });
  expect(skip?.tasks.successor).toMatchObject({
    status: "open",
    version: 1,
    occurrence: "2026-12-09",
  });
  expect(compareArms("series-skip", skip as never, skip as never)).toEqual([]);
  const wrong = {
    ...skip,
    tasks: {
      ...skip?.tasks,
      successor: { ...skip?.tasks.successor, occurrence: "2026-12-08" },
    },
  } as never;
  expect(compareArms("series-skip", skip as never, wrong)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("rewrite against the literal"),
    ]),
  );
});

it("has literals for Create, Save and Complete, and none for search", () => {
  expect(expectedProjection("series-create")?.tasks.created).toMatchObject({
    rrule: "FREQ=DAILY",
    version: 1,
  });
  expect(expectedProjection("series-save")?.history.saved).toHaveLength(3);
  expect(expectedProjection("complete")?.history.fixture).toEqual([
    "TaskCreated none>1 committed",
    "TaskCompleted 1>2 committed",
    "TaskReopened 2>3 committed",
  ]);
  expect(expectedProjection("search")).toBeUndefined();
});

it("expects the conflict journey to leave the person's title at Version 3 with the other client's edit, the resolution and the rejected stale Save in History", () => {
  const expected = expectedProjection("conflict");
  expect(expected?.tasks.conflict).toEqual({
    title: "Prepare launch notes for the pilot group",
    status: "open",
    version: 3,
    occurrence: null,
    rrule: null,
  });
  expect(expected?.history.conflict).toEqual([
    "TaskCreated none>1 committed",
    "TaskEdited 1>2 committed",
    "TaskEdited 2>3 committed",
    "TaskAttemptRejected 1>none rejected",
  ]);
  // An arm that kept the other writer's title, or filed no rejection, differs from the literal.
  const arm = JSON.parse(JSON.stringify(expected));
  expect(compareArms("conflict", arm, arm)).toEqual([]);
  const kept = JSON.parse(JSON.stringify(expected));
  kept.tasks.conflict.title = "Prepare release notes";
  expect(compareArms("conflict", kept, kept).length).toBe(2);
  const unrejected = JSON.parse(JSON.stringify(expected));
  unrejected.history.conflict.pop();
  expect(compareArms("conflict", unrejected, unrejected)).toEqual([
    expect.stringContaining("history conflict"),
    expect.stringContaining("history conflict"),
  ]);
});

it("expects the Series conflict journey to leave the person's rule at Version 4 with the other client's edit and the rejected stale Save in History (rewrite only)", () => {
  const expected = expectedProjection("conflict-series");
  expect(expected?.tasks.conflict).toEqual({
    title: "Review the release metrics",
    status: "open",
    version: 4,
    occurrence: "2026-12-07",
    rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR",
  });
  expect(expected?.history.conflict).toEqual([
    "TaskCreated none>1 committed",
    "TaskEdited 1>2 committed",
    "TaskEdited 2>3 committed",
    "TaskEdited 3>4 committed",
    "TaskAttemptRejected 2>none rejected",
  ]);
  // An arm that kept the other client's rule differs from the literal.
  const theirs = JSON.parse(JSON.stringify(expected));
  theirs.tasks.conflict.rrule = "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU";
  expect(compareProjections(expected as never, theirs)).toEqual([
    expect.stringContaining("task conflict"),
  ]);
});

it("expects the Dependency journey to leave one Dependency and Version 4 on the Task, and the loop's refusal on the other", () => {
  const expected = expectedProjection("dependency");
  expect(expected?.tasks.dependent).toEqual({
    title: "Prepare launch notes",
    status: "open",
    version: 4,
    occurrence: null,
    rrule: null,
    depends_on: ["Publish the launch post"],
  });
  expect(expected?.tasks.blocker?.depends_on).toEqual([]);
  expect(expected?.tasks.blocker?.version).toBe(1);
  expect(expected?.history.other).toEqual([
    "TaskCreated none>1 committed",
    "TaskAttemptRejected 1>none rejected",
  ]);
  // An arm that left the checklist linked, or at another Version, differs from the literal.
  const linked = JSON.parse(JSON.stringify(expected));
  linked.tasks.dependent.depends_on = [
    "Publish the launch post",
    "Write the release checklist",
  ];
  expect(compareProjections(expected as never, linked)).toEqual([
    expect.stringContaining("task dependent"),
  ]);
  const early = JSON.parse(JSON.stringify(expected));
  early.tasks.dependent.version = 3;
  expect(compareProjections(expected as never, early)).toEqual([
    expect.stringContaining("task dependent"),
  ]);
});

it("reads the titles a Task depends on, sorted, only when asked", () => {
  const shown = { title: "T", status: "open", version: 1, occurrence: null };
  expect(projectTask(shown, "version", null).depends_on).toBeUndefined();
  expect(projectTask(shown, "version", null, ["b", "a"]).depends_on).toEqual([
    "a",
    "b",
  ]);
  expect(Object.keys(projectTask(shown, "version"))).toEqual([
    "title",
    "status",
    "version",
    "occurrence",
    "rrule",
  ]);
});

it("defines exact Store and History literals for blocked-complete, reopen-cancelled, and extended Series journeys", () => {
  expect(expectedProjection("search-escape")).toBeUndefined();
  expect(expectedProjection("search-fence")).toBeUndefined();

  const blocked = expectedProjection("blocked-complete");
  expect(blocked?.tasks.blocker?.status).toBe("done");
  expect(blocked?.tasks.dependent?.depends_on).toEqual([
    "Finish prerequisite blocker",
  ]);
  expect(blocked?.history.dependent).toEqual([
    "TaskCreated none>1 committed",
    "TaskCompleted 1>2 committed",
    "TaskAttemptRejected 1>none rejected",
  ]);
  expect(
    compareArms("blocked-complete", blocked as never, blocked as never),
  ).toEqual([]);

  const cancelled = expectedProjection("reopen-cancelled");
  expect(cancelled?.tasks.cancelled).toMatchObject({
    status: "open",
    version: 3,
  });
  expect(cancelled?.history.cancelled).toEqual([
    "TaskCreated none>1 committed",
    "TaskCancelled 1>2 committed",
    "TaskReopened 2>3 committed",
  ]);

  expect(expectedProjection("series-monthly-date")?.tasks.saved?.rrule).toBe(
    "FREQ=MONTHLY;BYMONTHDAY=15",
  );
  expect(
    expectedProjection("series-monthly-position")?.tasks.saved?.rrule,
  ).toBe("FREQ=MONTHLY;BYDAY=2WE");
  expect(expectedProjection("series-start-date")?.tasks.saved?.occurrence).toBe(
    "2026-12-14",
  );
  expect(
    expectedProjection("series-initial-dependency")?.tasks.created,
  ).toMatchObject({
    rrule: "FREQ=DAILY",
    occurrence: "2026-12-07",
    depends_on: ["Finish prerequisite blocker"],
  });
});
